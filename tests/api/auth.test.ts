import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/lib/env';
import { createLogger } from '../../src/lib/logger';
import { createTestPrisma, resetTables, TEST_DATABASE_URL } from './testDb';

const prisma = createTestPrisma();
const logger = createLogger('silent');

function appWith(overrides: Record<string, string> = {}) {
  const env = loadEnv({ DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: 'production', ...overrides });
  return createApp({ env, prisma, logger });
}

const SSO = 'X-Auth-Request-Email';

beforeEach(async () => {
  await resetTables(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('health (no identity required)', () => {
  it('GET /api/health reports DB ok and the version', async () => {
    const res = await request(appWith()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
    expect(typeof res.body.version).toBe('string');
  });

  it('GET /health keeps the template contract', async () => {
    const res = await request(appWith()).get('/health');
    expect(res.status).toBe(200);
    expect(res.text).toBe('ok');
  });
});

describe('production identity (platform SSO)', () => {
  it('rejects /api requests without the SSO header (401)', async () => {
    const res = await request(appWith()).get('/api/me');
    expect(res.status).toBe(401);
  });

  it('ignores the dev switcher header in production (401)', async () => {
    const res = await request(appWith()).get('/api/me').set('X-Dev-User', 'demo.admin@example.com');
    expect(res.status).toBe(401);
  });

  it('rejects non-Work emails (403) and creates no user', async () => {
    const res = await request(appWith()).get('/api/me').set(SSO, 'someone@gmail.com');
    expect(res.status).toBe(403);
    expect(await prisma.user.count()).toBe(0);
  });

  it('creates an employee on first sign-in with a derived name', async () => {
    const res = await request(appWith())
      .get('/api/me')
      .set(SSO, 'Jane.Doe@example.com')
      .set('X-Auth-Request-User', '1134');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      email: 'jane.doe@example.com',
      name: 'Jane Doe',
      role: 'employee',
      capabilities: ['board.view', 'vote.cast', 'request.submit', 'request.view_own'],
      devAuth: null,
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'jane.doe@example.com' } });
    expect(user.externalId).toBe('1134');
    expect(user.lastSeenAt).not.toBeNull();
  });

  it('does not duplicate the user on repeat or concurrent requests', async () => {
    const app = appWith();
    await Promise.all(
      Array.from({ length: 5 }, () => request(app).get('/api/me').set(SSO, 'jane.doe@example.com')),
    );
    expect(await prisma.user.count()).toBe(1);
  });

  it('makes BOOTSTRAP_ADMINS admins on sign-in and audits it', async () => {
    const app = appWith({ BOOTSTRAP_ADMINS: 'boss@example.com' });
    const res = await request(app).get('/api/me').set(SSO, 'Boss@example.com');
    expect(res.body.role).toBe('admin');
    const audit = await prisma.auditLog.findMany({ where: { action: 'role.bootstrap' } });
    expect(audit).toHaveLength(1);
  });

  it('promotes an existing employee listed in BOOTSTRAP_ADMINS', async () => {
    await request(appWith()).get('/api/me').set(SSO, 'boss@example.com');
    const res = await request(appWith({ BOOTSTRAP_ADMINS: 'boss@example.com' }))
      .get('/api/me')
      .set(SSO, 'boss@example.com');
    expect(res.body.role).toBe('admin');
  });

  it('makes EXTRA_ADMINS admins too, audited under its own name, including an existing employee', async () => {
    await request(appWith()).get('/api/me').set(SSO, 'dan@example.com'); // already signed in as an employee
    const app = appWith({ EXTRA_ADMINS: 'dan@example.com' });
    const res = await request(app).get('/api/me').set(SSO, 'Dan@example.com');
    expect(res.body.role).toBe('admin');
    const audit = await prisma.auditLog.findMany({ where: { action: 'role.bootstrap' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.diff).toMatchObject({ reason: 'EXTRA_ADMINS', role: { from: 'employee', to: 'admin' } });
    // Someone not listed stays an employee, and the list still needs a company-domain address.
    expect((await request(app).get('/api/me').set(SSO, 'other@example.com')).body.role).toBe('employee');
    const outsider = appWith({ EXTRA_ADMINS: 'dan@gmail.com' });
    expect((await request(outsider).get('/api/me').set(SSO, 'dan@gmail.com')).status).toBe(403);
  });

  it('does not re-promote an EXTRA_ADMINS user whose role an admin changed', async () => {
    const user = await prisma.user.create({ data: { email: 'dan@example.com', role: 'pm' } });
    await prisma.auditLog.create({
      data: {
        action: 'role.change',
        entity: 'user',
        entityId: user.id,
        diff: { role: { from: 'admin', to: 'pm' } },
      },
    });
    const res = await request(appWith({ EXTRA_ADMINS: 'dan@example.com' }))
      .get('/api/me')
      .set(SSO, 'dan@example.com');
    expect(res.body.role).toBe('pm');
  });

  it('does not re-promote a bootstrap admin whose role an admin changed', async () => {
    const user = await prisma.user.create({ data: { email: 'boss@example.com', role: 'pm' } });
    await prisma.auditLog.create({
      data: {
        action: 'role.change',
        entity: 'user',
        entityId: user.id,
        diff: { role: { from: 'admin', to: 'pm' } },
      },
    });
    const res = await request(appWith({ BOOTSTRAP_ADMINS: 'boss@example.com' }))
      .get('/api/me')
      .set(SSO, 'boss@example.com');
    expect(res.body.role).toBe('pm');
  });

  it('blocks deactivated users (403)', async () => {
    await prisma.user.create({ data: { email: 'gone@example.com', isActive: false } });
    const res = await request(appWith()).get('/api/me').set(SSO, 'gone@example.com');
    expect(res.status).toBe(403);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await request(appWith()).get('/api/nope').set(SSO, 'jane.doe@example.com');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});

describe('development identity', () => {
  const dev = { NODE_ENV: 'development', DEV_USER_EMAIL: 'demo.admin@example.com' };

  it('uses DEV_USER_EMAIL with its demo role and lists the demo users', async () => {
    const res = await request(appWith(dev)).get('/api/me');
    expect(res.status).toBe(200);
    expect(res.body.email).toBe('demo.admin@example.com');
    expect(res.body.role).toBe('admin');
    expect(res.body.devAuth.users.map((u: { email: string }) => u.email)).toContain('demo.pm@example.com');
  });

  it('switches user with X-Dev-User', async () => {
    const res = await request(appWith(dev)).get('/api/me').set('X-Dev-User', 'demo.pm@example.com');
    expect(res.body).toMatchObject({ email: 'demo.pm@example.com', role: 'pm' });
  });

  it('prefers a real SSO header over X-Dev-User', async () => {
    const res = await request(appWith(dev))
      .get('/api/me')
      .set(SSO, 'real.person@example.com')
      .set('X-Dev-User', 'demo.admin@example.com');
    expect(res.body).toMatchObject({
      email: 'real.person@example.com',
      role: 'employee',
      devAuth: null,
    });
  });
});

describe('review fixes', () => {
  it('never grants demo roles to real SSO identities', async () => {
    const res = await request(appWith()).get('/api/me').set(SSO, 'demo.admin@example.com');
    expect(res.body.role).toBe('employee');
  });

  it('writes exactly one bootstrap audit row under concurrent first requests', async () => {
    const app = appWith({ BOOTSTRAP_ADMINS: 'boss@example.com' });
    const results = await Promise.all(
      Array.from({ length: 8 }, () => request(app).get('/api/me').set(SSO, 'boss@example.com')),
    );
    expect(results.every((r) => r.status === 200 && r.body.role === 'admin')).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: 'role.bootstrap' } })).toBe(1);
  });

  it('refreshes externalId when the SSO user id changes', async () => {
    const app = appWith();
    await request(app).get('/api/me').set(SSO, 'jane.doe@example.com').set('X-Auth-Request-User', '1');
    await request(app).get('/api/me').set(SSO, 'jane.doe@example.com').set('X-Auth-Request-User', '2');
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'jane.doe@example.com' } });
    expect(user.externalId).toBe('2');
  });

  it('rejects unauthenticated requests before parsing the body (401, not 500)', async () => {
    const res = await request(appWith()).post('/api/me').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(401);
  });

  it('returns 400 for malformed JSON from a signed-in user', async () => {
    const res = await request(appWith())
      .post('/api/me')
      .set(SSO, 'jane.doe@example.com')
      .set('Content-Type', 'application/json')
      .send('{"problem": "secret", bad');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'The request body is not valid JSON' });
  });

  it('returns 413 for oversized bodies', async () => {
    const res = await request(appWith())
      .post('/api/me')
      .set(SSO, 'jane.doe@example.com')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ text: 'x'.repeat(150_000) }));
    expect(res.status).toBe(413);
  });

  it('reports 503 when the database is unreachable', async () => {
    const { PrismaClient } = await import('@prisma/client');
    const dead = new PrismaClient({
      datasourceUrl: 'postgresql://user:password@localhost:1/none?connect_timeout=1',
    });
    const env = loadEnv({ DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: 'production' });
    const res = await request(createApp({ env, prisma: dead, logger })).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'error', db: 'unreachable' });
    await dead.$disconnect();
  });
});
