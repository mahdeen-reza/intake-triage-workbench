/**
 * Phase 7 exit gate: an admin grants PM access and that user sees the workbench. Plus the guards around it: admin only,
 * no changing your own access, never losing the last admin (even when two admins act at once), pre-assigned roles,
 * deactivation, and an audit row for every change.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, prodApp, SSO } from './helpers';
import type { AdminUser, AdminUserList } from '../../src/lib/schema/admin';

const prisma = createTestPrisma();
const app = prodApp(prisma, {}, 10_000);
const ADA = 'ada.admin@example.com';
const BEN = 'ben.admin@example.com';
const PAT = 'pat.pm@example.com';
const EVE = 'eve.employee@example.com';

let ids: { ada: string; ben: string; pat: string; eve: string };

const as = (email: string, a = app) => ({
  get: (p: string, query: Record<string, string> = {}) => request(a).get(p).query(query).set(SSO, email),
  post: (p: string, body?: object) => request(a).post(p).set(SSO, email).send(body),
  patch: (p: string, body?: object) => request(a).patch(p).set(SSO, email).send(body),
});
const ada = as(ADA);

beforeAll(async () => {
  await resetTables(prisma);
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "audit_log", "users" CASCADE');
  ids = {
    ada: (await makeUser(prisma, ADA, 'admin')).id,
    ben: (await makeUser(prisma, BEN, 'admin')).id,
    pat: (await makeUser(prisma, PAT, 'pm')).id,
    eve: (await makeUser(prisma, EVE)).id,
  };
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('access', () => {
  it('is for admins only, decided on the server, even for PMs', async () => {
    for (const who of [EVE, PAT]) {
      expect((await as(who).get('/api/admin/users')).status).toBe(403);
      expect((await as(who).post('/api/admin/users', { email: 'x@example.com', role: 'pm' })).status).toBe(
        403,
      );
      expect((await as(who).patch(`/api/admin/users/${ids.eve}`, { role: 'admin' })).status).toBe(403);
    }
    expect((await request(app).get('/api/admin/users')).status).toBe(401);
    expect((await ada.get('/api/admin/users')).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.eve } })).role).toBe('employee');
  });
});

describe('exit gate: grant PM access', () => {
  it('an admin grants PM access and that user then sees the workbench; revoking takes it away again', async () => {
    const eve = as(EVE);
    expect((await eve.get('/api/triage/requests')).status).toBe(403);
    expect((await eve.get('/api/me')).body.capabilities).not.toContain('triage.view');

    const granted = await ada.patch(`/api/admin/users/${ids.eve}`, { role: 'pm' });
    expect(granted.status).toBe(200);
    expect((granted.body as AdminUser).role).toBe('pm');

    expect((await eve.get('/api/triage/requests')).status).toBe(200);
    expect((await eve.get('/api/me')).body.capabilities).toEqual(
      expect.arrayContaining(['triage.view', 'triage.decide', 'dashboard.view']),
    );
    expect((await eve.get('/api/admin/users')).status).toBe(403); // PM is not admin

    await ada.patch(`/api/admin/users/${ids.eve}`, { role: 'employee' });
    expect((await eve.get('/api/triage/requests')).status).toBe(403);

    const audit = await prisma.auditLog.findMany({
      where: { action: 'role.change', entityId: ids.eve },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.diff)).toEqual([
      { email: EVE, role: { from: 'employee', to: 'pm' } },
      { email: EVE, role: { from: 'pm', to: 'employee' } },
    ]);
    expect(audit.every((a) => a.actorId === ids.ada)).toBe(true);
  });
});

describe('list and search', () => {
  it('searches by email or name, filters by role and state, and pages', async () => {
    await prisma.user.update({ where: { id: ids.pat }, data: { name: 'Patricia Quill', isActive: false } });
    const list = async (query: Record<string, string>) =>
      (await ada.get('/api/admin/users', query)).body as AdminUserList;

    expect((await list({})).total).toBe(4);
    expect((await list({ q: 'QUILL' })).users.map((u) => u.email)).toEqual([PAT]);
    expect((await list({ q: 'eve.emp' })).users.map((u) => u.email)).toEqual([EVE]);
    expect((await list({ role: 'admin' })).users.map((u) => u.email)).toEqual([ADA, BEN]);
    expect((await list({ status: 'inactive' })).users.map((u) => u.email)).toEqual([PAT]);
    const page = await list({ page: '2' });
    expect(page).toMatchObject({ users: [], total: 4, page: 2, pageSize: 50 });
  });

  it('shows who you are, who never signed in, and who is also listed in an environment variable', async () => {
    const env = prodApp(prisma, { EXTRA_ADMINS: BEN }, 10_000);
    await prisma.user.update({ where: { id: ids.ada }, data: { lastSeenAt: new Date() } });
    const rows = ((await as(ADA, env).get('/api/admin/users')).body as AdminUserList).users;
    const byEmail = Object.fromEntries(rows.map((u) => [u.email, u]));
    expect(byEmail[ADA]).toMatchObject({ isYou: true, neverSignedIn: false, listedInEnv: false });
    expect(byEmail[BEN]).toMatchObject({ isYou: false, neverSignedIn: true, listedInEnv: true });
  });

  it('rejects a malformed query', async () => {
    expect((await ada.get('/api/admin/users', { role: 'owner' })).status).toBe(400);
    expect((await ada.get('/api/admin/users', { page: '0' })).status).toBe(400);
  });
});

describe('guards', () => {
  it("an admin can't change their own access", async () => {
    for (const body of [{ role: 'pm' }, { isActive: false }]) {
      const res = await ada.patch(`/api/admin/users/${ids.ada}`, body);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/own access/);
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.ada } })).role).toBe('admin');
  });

  it('two admins removing each other at the same moment cannot leave the app without an admin', async () => {
    const results = await Promise.all([
      ada.patch(`/api/admin/users/${ids.ben}`, { role: 'employee' }),
      as(BEN).patch(`/api/admin/users/${ids.ada}`, { role: 'employee' }),
    ]);
    // Exactly one change wins. The other is refused: 409 (the lock saw it was the last admin) or 403 (the winner had
    // already demoted it before its own permission check). Either way an admin remains.
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    expect(await prisma.user.count({ where: { role: 'admin', isActive: true } })).toBe(1);
  });

  it('answers 404 for an unknown or malformed id, and 400 for an empty or invalid change', async () => {
    expect(
      (await ada.patch('/api/admin/users/00000000-0000-4000-8000-000000000000', { role: 'pm' })).status,
    ).toBe(404);
    expect((await ada.patch('/api/admin/users/not-an-id', { role: 'pm' })).status).toBe(404);
    expect((await ada.patch(`/api/admin/users/${ids.eve}`, {})).status).toBe(400);
    expect((await ada.patch(`/api/admin/users/${ids.eve}`, { role: 'owner' })).status).toBe(400);
  });

  it('changing nothing writes nothing', async () => {
    const before = await prisma.auditLog.count();
    const res = await ada.patch(`/api/admin/users/${ids.pat}`, { role: 'pm', isActive: true });
    expect(res.status).toBe(200);
    expect(await prisma.auditLog.count()).toBe(before);
  });
});

describe('deactivate', () => {
  it('blocks the user at once, can be undone, and is audited both ways', async () => {
    const pat = as(PAT);
    expect((await pat.get('/api/me')).status).toBe(200);

    expect((await ada.patch(`/api/admin/users/${ids.pat}`, { isActive: false })).status).toBe(200);
    expect((await pat.get('/api/me')).status).toBe(403);

    expect((await ada.patch(`/api/admin/users/${ids.pat}`, { isActive: true })).status).toBe(200);
    expect((await pat.get('/api/me')).status).toBe(200);

    const audit = await prisma.auditLog.findMany({
      where: { entityId: ids.pat },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual(['user.deactivate', 'user.reactivate']);
  });
});

describe('pre-assign a role', () => {
  it('creates the account with that role, so it applies at first sign-in', async () => {
    const res = await ada.post('/api/admin/users', { email: ' New.Person@example.com ', role: 'pm' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      email: 'new.person@example.com',
      role: 'pm',
      neverSignedIn: true,
      name: 'New Person',
    });

    const first = await as('new.person@example.com').get('/api/me');
    expect(first.body.role).toBe('pm');
    expect((await as('new.person@example.com').get('/api/triage/requests')).status).toBe(200);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.preassign' } });
    expect(audit).toMatchObject({
      actorId: ids.ada,
      diff: { email: 'new.person@example.com', role: 'pm' },
    });
  });

  it('only accepts addresses in the allowed domain, and only once', async () => {
    expect((await ada.post('/api/admin/users', { email: 'someone@gmail.com', role: 'pm' })).status).toBe(400);
    expect((await ada.post('/api/admin/users', { email: 'not-an-email', role: 'pm' })).status).toBe(400);
    expect((await ada.post('/api/admin/users', { email: 'x@example.com', role: 'owner' })).status).toBe(400);
    const dup = await ada.post('/api/admin/users', { email: EVE, role: 'pm' });
    expect(dup.status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.eve } })).role).toBe('employee');
  });
});

describe('environment lists', () => {
  it('a listed admin an admin demoted stays demoted at the next sign-in', async () => {
    const env = prodApp(prisma, { EXTRA_ADMINS: EVE }, 10_000);
    expect((await as(EVE, env).get('/api/me')).body.role).toBe('admin'); // promoted by the list

    expect((await ada.patch(`/api/admin/users/${ids.eve}`, { role: 'employee' })).status).toBe(200);
    expect((await as(EVE, env).get('/api/me')).body.role).toBe('employee'); // the console decision sticks
  });
});
