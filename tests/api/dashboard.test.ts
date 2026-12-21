/**
 * PM dashboard (phase 7): three tiles counted from request fields, the shared gap rules and PM decisions. The key
 * invariant is that every count equals the number of cards its click-through lists in the workbench.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, pick, prodApp, seedReference, SSO } from './helpers';
import type { DashboardData } from '../../src/lib/schema/dashboard';
import { GAP_KINDS } from '../../src/lib/schema/request';
import type { TriageList } from '../../src/lib/schema/triage';
import { loadDashboard } from '../../src/server/dashboard/service';

const prisma = createTestPrisma();
const app = prodApp(prisma, {}, 10_000);
const EMP = 'emp.dash@example.com';
const PM = 'pat.dash@example.com';
const ADMIN = 'ada.dash@example.com';

let users: { emp: string; pm: string };
let ids: Record<'midMarket' | 'enterprise' | 'emea' | 'apac' | 'support' | 'billing', string>;
let seq = 0;

const get = (email: string, path: string, query: Record<string, string> = {}) =>
  request(app).get(path).query(query).set(SSO, email);
const dashboard = async (query: Record<string, string> = {}) => {
  const res = await get(PM, '/api/dashboard', query);
  expect(res.status).toBe(200);
  return res.body as DashboardData;
};
const list = async (query: Record<string, string>) => {
  const res = await get(PM, '/api/triage/requests', query);
  expect(res.status).toBe(200);
  return res.body as TriageList;
};

async function req(data: Partial<Prisma.RequestUncheckedCreateInput> = {}) {
  seq += 1;
  return prisma.request.create({
    data: {
      title: `Dashboard request ${seq}`,
      type: 'new',
      businessUnitIds: [ids.midMarket],
      regionIds: [ids.emea],
      problem: `Problem ${seq}.`,
      desiredOutcome: `Outcome ${seq}.`,
      functionId: ids.support,
      timingKind: 'none',
      requesterId: users.emp,
      submittedAt: new Date(Date.UTC(2026, 10, 15)),
      status: 'in_triage',
      ...data,
    },
    select: { id: true, refCode: true },
  });
}

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  users = {
    emp: (await makeUser(prisma, EMP)).id,
    pm: (await makeUser(prisma, PM, 'pm')).id,
  };
  await makeUser(prisma, ADMIN, 'admin');
  ids = {
    midMarket: await pick(prisma, 'business_unit', 'Mid-Market'),
    enterprise: await pick(prisma, 'business_unit', 'Enterprise'),
    emea: await pick(prisma, 'region', 'EMEA'),
    apac: await pick(prisma, 'region', 'APAC'),
    support: await pick(prisma, 'function', 'Support'),
    billing: await pick(prisma, 'function', 'Billing'),
  };
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "requests" CASCADE');
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('access', () => {
  it('is for PMs and admins only, decided on the server', async () => {
    expect((await get(EMP, '/api/dashboard')).status).toBe(403);
    expect((await get(PM, '/api/dashboard')).status).toBe(200);
    expect((await get(ADMIN, '/api/dashboard')).status).toBe(200);
    expect((await request(app).get('/api/dashboard')).status).toBe(401);
  });

  it('rejects a malformed filter instead of ignoring it', async () => {
    expect((await get(PM, '/api/dashboard', { from: 'yesterday' })).status).toBe(400);
    expect((await get(PM, '/api/dashboard', { businessUnitId: 'nope' })).status).toBe(400);
  });
});

describe('requests by status and Function', () => {
  it('counts each status by the Function on the card, with "Not sure" its own last row', async () => {
    await req({ status: 'submitted', functionId: ids.support });
    await req({ status: 'submitted', functionId: ids.support });
    await req({ status: 'in_triage', functionId: ids.billing });
    await req({ status: 'approved', functionId: null, confirmedFunctionId: ids.billing }); // a PM-confirmed Function wins
    await req({ status: 'submitted', functionId: null }); // Not sure
    await req({ status: 'draft', functionId: ids.support, submittedAt: null, timingKind: null, type: null }); // never counted
    await req({ status: 'submitted', functionId: ids.support, deletedAt: new Date() }); // never counted

    const d = await dashboard();
    const byLabel = Object.fromEntries(d.statusByFunction.rows.map((r) => [r.label, r]));
    expect(byLabel.Support?.byStatus).toEqual({ submitted: 2 });
    expect(byLabel.Billing?.byStatus).toEqual({ in_triage: 1, approved: 1 });
    expect(byLabel['Not sure']?.byStatus).toEqual({ submitted: 1 });
    expect(d.statusByFunction.rows.at(-1)?.label).toBe('Not sure');
    expect(d.statusByFunction.total).toBe(5);
    expect(d.statuses).not.toContain('rejected');
  });

  it('leaves out closed requests unless asked, like the workbench', async () => {
    await req({ status: 'rejected' });
    await req({ status: 'archived', source: 'legacy', legacyId: 'L-1' });
    await req({ status: 'submitted' });
    expect((await dashboard()).statusByFunction.total).toBe(1);
    const all = await dashboard({ closed: 'true' });
    expect(all.statusByFunction.total).toBe(3);
    expect(all.statuses).toContain('rejected');
  });
});

describe('missing key information', () => {
  async function seedGaps() {
    await req({ functionId: null }); // Function not sure
    await req({ timingKind: 'unknown' }); // timing unknown
    await req({ timingKind: 'unknown', functionId: null }); // two gaps, still one request
    await req({ type: 'scope_change', existingWorkUnknown: true }); // existing work unknown
    await req({ type: 'new', existingWorkUnknown: true }); // does not count for a new request
    await req({ status: 'needs_info' }); // open question
    await req({ status: 'delivered', functionId: null }); // no longer waiting
    await req({ status: 'rejected', timingKind: 'unknown' }); // closed
    await req(); // no gaps
  }

  it('counts requests that still wait on someone, once each, split by gap type', async () => {
    await seedGaps();
    const m = (await dashboard()).missingInfo;
    expect(m.open).toBe(7);
    expect(m.withGaps).toBe(5);
    expect(m.byGap).toEqual({
      function_not_sure: 2,
      timing_unknown: 2,
      existing_work_unknown: 1,
      open_question: 1,
    });
  });

  it('equals what each click-through lists in the workbench, for every gap type', async () => {
    await seedGaps();
    const m = (await dashboard()).missingInfo;
    for (const gap of GAP_KINDS) {
      const cards = (await list({ gap })).cards;
      expect(cards, gap).toHaveLength(m.byGap[gap]);
      // The database filter and the card badge use the same rule.
      expect(cards.every((c) => c.gaps.includes(gap))).toBe(true);
      expect(cards.every((c) => !['delivered', 'rejected', 'archived', 'duplicate'].includes(c.status))).toBe(
        true,
      );
    }
  });

  it('keeps the dashboard filters in the click-through', async () => {
    await req({ timingKind: 'unknown', businessUnitIds: [ids.midMarket] });
    await req({ timingKind: 'unknown', businessUnitIds: [ids.enterprise] });
    const filters = { businessUnitId: ids.enterprise };
    expect((await dashboard(filters)).missingInfo.byGap.timing_unknown).toBe(1);
    expect((await list({ gap: 'timing_unknown', ...filters })).cards).toHaveLength(1);
  });
});

describe('confirmed duplicates', () => {
  it('counts relations PMs confirmed, this planning quarter and all time, and ignores suggestions', async () => {
    const [a, b, c, d] = await Promise.all([req(), req(), req(), req()]);
    const now = new Date(Date.UTC(2026, 11, 9));
    await prisma.planningCycle.create({
      data: {
        label: 'Test Q',
        cutoffDate: new Date(Date.UTC(2026, 9, 1)),
        quarterStart: new Date(Date.UTC(2026, 9, 1)),
        quarterEnd: new Date(Date.UTC(2026, 11, 31)),
      },
    });
    const confirmed = { status: 'confirmed_duplicate' as const, method: 'search' as const };
    await prisma.requestRelation.createMany({
      data: [
        { requestId: a.id, relatedId: b.id, ...confirmed, decidedAt: new Date(Date.UTC(2026, 10, 20)) }, // this quarter
        { requestId: c.id, relatedId: a.id, ...confirmed, decidedAt: new Date(Date.UTC(2026, 5, 1)) }, // earlier
        { requestId: d.id, relatedId: b.id, status: 'suggested', method: 'ai' }, // only a suggestion
      ],
    });

    const data = await loadDashboard(prisma, {}, now);
    expect(data.duplicates).toEqual({ allTime: 2, thisQuarter: 1, quarterLabel: 'Test Q' });
    // The same count through the API (all time).
    expect((await dashboard()).duplicates.allTime).toBe(2);
  });

  it('falls back to the calendar quarter when no planning cycle covers today', async () => {
    await prisma.planningCycle.deleteMany();
    const [a, b] = await Promise.all([req(), req()]);
    await prisma.requestRelation.create({
      data: {
        requestId: a.id,
        relatedId: b.id,
        status: 'confirmed_duplicate',
        method: 'search',
        decidedAt: new Date(Date.UTC(2026, 11, 2)),
      },
    });
    const data = await loadDashboard(prisma, {}, new Date(Date.UTC(2026, 11, 9)));
    expect(data.duplicates).toEqual({ allTime: 1, thisQuarter: 1, quarterLabel: null });
    const earlier = await loadDashboard(prisma, {}, new Date(Date.UTC(2027, 3, 9)));
    expect(earlier.duplicates.thisQuarter).toBe(0);
  });
});

describe('filters', () => {
  it('apply to every tile: type, region, timing and the submitted date range', async () => {
    await req({
      type: 'scope_change',
      existingWorkUnknown: true,
      regionIds: [ids.apac],
      timingKind: 'unknown',
    });
    await req({ regionIds: [ids.emea], submittedAt: new Date(Date.UTC(2026, 0, 10)) });
    await req({ regionIds: [ids.emea] });

    expect((await dashboard({ type: 'scope_change' })).statusByFunction.total).toBe(1);
    expect((await dashboard({ regionId: ids.apac })).statusByFunction.total).toBe(1);
    expect((await dashboard({ timing: 'unknown' })).missingInfo.withGaps).toBe(1);
    expect((await dashboard({ from: '2026-11-01' })).statusByFunction.total).toBe(2);
    expect((await dashboard({ to: '2026-06-30' })).statusByFunction.total).toBe(1);
    expect((await dashboard({ from: '2026-11-01', to: '2026-11-15' })).statusByFunction.total).toBe(2);
    // The workbench understands the same date range, so a click-through lands on the same requests.
    expect((await list({ from: '2026-11-01' })).cards).toHaveLength(2);
    expect((await list({ to: '2026-06-30' })).cards).toHaveLength(1);
  });
});
