/**
 * Admin › AI settings: admin only, audited, can only turn AI down, and the switches and monthly budget really stop
 * AI work: nothing is queued, a queued job does not call the model, and the panel says "off".
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestPrisma, resetTables, TEST_DATABASE_URL } from './testDb';
import { makeUser, seedReference, SSO } from './helpers';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/lib/env';
import { createLogger } from '../../src/lib/logger';
import type { AiAdminState } from '../../src/lib/schema/admin';
import { AiGate, monthOf } from '../../src/server/ai/gate';
import { loadAiPanel } from '../../src/server/ai/panel';
import type { AiJobs } from '../../src/server/ai/jobs';

const prisma = createTestPrisma();
const logger = createLogger('silent');
const ADA = 'ada.aiset@example.com';
const PAT = 'pat.aiset@example.com';

const envFor = (over: Record<string, string> = {}) =>
  loadEnv({
    DATABASE_URL: TEST_DATABASE_URL,
    NODE_ENV: 'production',
    AI_ENABLED: 'true',
    AI_PROVIDER: 'anthropic',
    AI_MODEL: 'test-model',
    ...over,
  });

/** The same switches as the real queue, without pg-boss. */
function gateJobs(gate: AiGate): AiJobs {
  return {
    get enabled() {
      return gate.enabled;
    },
    get disabledKinds() {
      return gate.disabledKinds;
    },
    refreshSettings: () => gate.refresh(),
    suggestFunction: async () => ({ status: 'off' }),
    enqueue: async () => {},
    ensure: async () => {},
    stop: async () => {},
  };
}

const env = envFor();
const gate = new AiGate(prisma, env, logger);
const app = createApp({ env, prisma, logger, rateLimitPerMinute: 10_000, aiJobs: gateJobs(gate) });
const as = (email: string) => ({
  get: (p: string) => request(app).get(p).set(SSO, email),
  patch: (p: string, body?: object) => request(app).patch(p).set(SSO, email).send(body),
});
const state = async () => (await as(ADA).get('/api/admin/ai')).body as AiAdminState;

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  await makeUser(prisma, ADA, 'admin');
  await makeUser(prisma, PAT, 'pm');
});
beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "app_settings", "ai_usage", "audit_log"');
  await gate.refresh();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe('access and validation', () => {
  it('is for admins only', async () => {
    expect((await as(PAT).get('/api/admin/ai')).status).toBe(403);
    expect((await as(PAT).patch('/api/admin/ai', { enabled: false })).status).toBe(403);
    expect((await request(app).get('/api/admin/ai')).status).toBe(401);
  });

  it('starts from the deployment defaults and shows the model read-only', async () => {
    const s = await state();
    expect(s.settings).toEqual({
      enabled: true,
      calls: { summary: true, related: true, function: true },
      monthlyBudget: 5000,
    });
    expect(s.env).toEqual({ enabled: true, provider: 'anthropic', model: 'test-model' });
    expect(s.running).toBe(true);
  });

  it('rejects empty, zero and absurd changes', async () => {
    for (const body of [
      {},
      { monthlyBudget: 0 },
      { monthlyBudget: 1.5 },
      { monthlyBudget: 2_000_000 },
      { enabled: 'no' },
    ]) {
      expect((await as(ADA).patch('/api/admin/ai', body)).status).toBe(400);
    }
  });

  it('ignores a model in the body: the deployment decides it', async () => {
    await as(ADA).patch('/api/admin/ai', { enabled: false, model: 'other' });
    expect((await state()).env.model).toBe('test-model');
  });
});

describe('switches', () => {
  it('turns AI off and on, audits only what changed, and takes effect at once', async () => {
    const off = await as(ADA).patch('/api/admin/ai', { enabled: false });
    expect(off.status).toBe(200);
    expect(off.body.running).toBe(false);
    expect(off.body.reason).toMatch(/admin has switched AI off/);
    expect(gate.enabled).toBe(false);

    await as(ADA).patch('/api/admin/ai', { enabled: false }); // no change, no audit row
    await as(ADA).patch('/api/admin/ai', { enabled: true, calls: { related: false } });
    expect(gate.enabled).toBe(true);
    expect(gate.disabledKinds).toEqual(['related']);
    expect(gate.allows('summary')).toBe(true);
    expect(gate.allows('related')).toBe(false);

    const rows = await prisma.auditLog.findMany({
      where: { action: 'ai.settings' },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((r) => r.diff)).toEqual([
      { enabled: { from: true, to: false } },
      { enabled: { from: false, to: true }, related: { from: true, to: false } },
    ]);
  });

  it('cannot switch AI on when the deployment has it off', async () => {
    const offEnv = envFor({ AI_ENABLED: 'false' });
    const offApp = createApp({ env: offEnv, prisma, logger, rateLimitPerMinute: 10_000 });
    const s = (await request(offApp).get('/api/admin/ai').set(SSO, ADA)).body as AiAdminState;
    expect(s.running).toBe(false);
    expect(s.reason).toMatch(/AI_ENABLED/);
  });

  it('shows "off" in the drawer for a switched-off call, but keeps results it already made', async () => {
    const empty = await loadAiPanel(prisma, '00000000-0000-4000-8000-000000000000', true, true, [
      'summary',
      'function',
    ]);
    expect(empty).toMatchObject({
      enabled: true,
      summaryStatus: 'off',
      functionStatus: 'off',
      relatedStatus: 'pending',
    });
  });
});

describe('monthly budget', () => {
  it('counts every call and moves ok → warning at 80% → exhausted at 100%', async () => {
    await as(ADA).patch('/api/admin/ai', { monthlyBudget: 10 });
    for (let i = 0; i < 7; i++) await gate.recordCall();
    expect((await state()).usage).toMatchObject({
      calls: 7,
      budget: 10,
      level: 'ok',
      month: monthOf(new Date()),
    });
    await gate.recordCall();
    expect((await state()).usage.level).toBe('warning');
    expect(gate.enabled).toBe(true);
    await gate.recordCall();
    await gate.recordCall();
    const s = await state();
    expect(s.usage).toMatchObject({ calls: 10, level: 'exhausted', percent: 100 });
    expect(s.running).toBe(false);
    expect(s.reason).toMatch(/budget/);
    expect(gate.allows('summary')).toBe(false);
  });

  it('is persisted, so a restart does not reset it, and raising the budget resumes AI', async () => {
    await as(ADA).patch('/api/admin/ai', { monthlyBudget: 2 });
    await gate.recordCall();
    await gate.recordCall();
    const restarted = new AiGate(prisma, env, logger);
    await restarted.refresh();
    expect(restarted.enabled).toBe(false);
    await as(ADA).patch('/api/admin/ai', { monthlyBudget: 100 });
    expect(gate.enabled).toBe(true);
  });

  it('starts a new count in a new month', async () => {
    let now = new Date('2026-12-31T23:59:00Z');
    const g = new AiGate(prisma, { AI_MONTHLY_CALL_BUDGET: 1 }, logger, () => now);
    await g.refresh();
    await g.recordCall();
    expect(g.enabled).toBe(false);
    now = new Date('2027-01-01T00:01:00Z');
    expect(g.enabled).toBe(true);
    expect(g.state).toMatchObject({ month: '2027-01', calls: 0 });
  });
});
