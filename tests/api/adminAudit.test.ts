/**
 * Admin › Audit log: one list over the audit table and status changes, filterable by category, action, actor and date,
 * with a CSV export that cannot be turned into a spreadsheet formula. Admin only, and the export is itself recorded.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, prodApp, seedReference, SSO } from './helpers';
import type { AuditList } from '../../src/lib/schema/admin';
import { csvCell } from '../../src/server/admin/audit';

const prisma = createTestPrisma();
const app = prodApp(prisma, {}, 10_000);
const ADA = 'ada.audit@example.com';
const BEN = 'ben.audit@example.com';
const PAT = 'pat.audit@example.com';
const EVE = 'eve.audit@example.com';

const as = (email: string) => ({
  get: (p: string, query: Record<string, string> = {}) => request(app).get(p).query(query).set(SSO, email),
  post: (p: string, body?: object) => request(app).post(p).set(SSO, email).send(body),
  patch: (p: string, body?: object) => request(app).patch(p).set(SSO, email).send(body),
});
const ada = as(ADA);

let ids: { ada: string; ben: string; pat: string; eve: string };
const log = async (query: Record<string, string> = {}) => {
  const res = await ada.get('/api/admin/audit', query);
  expect(res.status).toBe(200);
  return res.body as AuditList;
};

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "requests", "audit_log", "users" CASCADE');
  ids = {
    ada: (await makeUser(prisma, ADA, 'admin')).id,
    ben: (await makeUser(prisma, BEN, 'admin')).id,
    pat: (await makeUser(prisma, PAT, 'pm')).id,
    eve: (await makeUser(prisma, EVE)).id,
  };
  await prisma.user.update({ where: { id: ids.ada }, data: { name: 'Ada Admin' } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('access', () => {
  it('is for admins only, for the list and the export', async () => {
    for (const who of [EVE, PAT]) {
      expect((await as(who).get('/api/admin/audit')).status).toBe(403);
      expect((await as(who).get('/api/admin/audit/export.csv')).status).toBe(403);
    }
    expect((await request(app).get('/api/admin/audit')).status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: 'audit.export' } })).toBe(0);
  });
});

describe('what shows up', () => {
  it('lists real admin actions newest first, with who did it, what it was done to, and a sentence', async () => {
    await ada.patch(`/api/admin/users/${ids.eve}`, { role: 'pm' });
    await ada.post('/api/admin/picklists/system', { label: 'Zephyr' });
    await ada.post('/api/admin/cycles', {
      label: 'FY29 Q9',
      cutoffDate: '2031-06-11',
      quarterStart: '2031-07-01',
      quarterEnd: '2031-09-30',
    });
    await ada.patch(`/api/admin/users/${ids.pat}`, { isActive: false });

    const { entries, total } = await log();
    expect(total).toBe(4);
    expect(entries.map((e) => e.action)).toEqual([
      'user.deactivate',
      'cycle.create',
      'picklist.create',
      'role.change',
    ]);
    expect(entries[0]).toMatchObject({
      actor: { name: 'Ada Admin', email: ADA },
      target: PAT,
      summary: `Deactivated ${PAT}`,
    });
    expect(entries[1]).toMatchObject({ target: 'FY29 Q9', summary: 'Added the quarter FY29 Q9' });
    expect(entries[2]).toMatchObject({ target: 'Zephyr', summary: 'Added "Zephyr" to system' });
    expect(entries[3]).toMatchObject({
      target: EVE,
      summary: `Changed access for ${EVE}: Employee to PM`,
      details: { email: EVE, role: { from: 'employee', to: 'pm' } },
    });
  });

  it('includes status changes with their reason, and vote removals, from their own tables', async () => {
    const req = await prisma.request.create({
      data: {
        title: 'Status trail',
        type: 'new',
        timingKind: 'none',
        status: 'rejected',
        submittedAt: new Date(),
        requesterId: ids.eve,
      },
      select: { id: true, refCode: true },
    });
    await prisma.statusEvent.create({
      data: {
        requestId: req.id,
        fromStatus: 'in_triage',
        toStatus: 'rejected',
        actorId: ids.pat,
        reason: 'Out of scope',
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: ids.eve,
        action: 'vote.remove',
        entity: 'request',
        entityId: req.id,
        diff: { refCode: req.refCode },
      },
    });

    const { entries } = await log();
    const status = entries.find((e) => e.action === 'status.change')!;
    expect(status).toMatchObject({
      actor: { email: PAT },
      target: req.refCode,
      summary: `${req.refCode}: Under review to Rejected (Out of scope)`,
    });
    expect(entries.find((e) => e.action === 'vote.remove')).toMatchObject({
      actor: { email: EVE },
      summary: `Removed their vote on ${req.refCode}`,
    });
  });

  it('shows an action it has no sentence for under its own name, and entries with no actor', async () => {
    await prisma.auditLog.create({ data: { action: 'something.new', entity: 'thing' } });
    const { entries } = await log();
    expect(entries[0]).toMatchObject({ action: 'something.new', summary: 'something.new', actor: null });
  });

  it('lists the actions it knows about for the filter', async () => {
    await ada.patch(`/api/admin/users/${ids.eve}`, { role: 'pm' });
    await prisma.auditLog.create({ data: { action: 'vote.remove', entity: 'request' } });
    const { actions } = await log();
    expect(actions).toEqual(['role.change', 'vote.remove']); // only what has happened, sorted
  });
});

describe('filters and paging', () => {
  async function seed() {
    const at = (d: string) => new Date(`${d}T12:00:00Z`);
    await prisma.auditLog.createMany({
      data: [
        {
          actorId: ids.ada,
          action: 'role.change',
          entity: 'user',
          entityId: ids.eve,
          createdAt: at('2026-11-01'),
          diff: { email: EVE, role: { from: 'employee', to: 'pm' } },
        },
        {
          actorId: ids.ben,
          action: 'picklist.create',
          entity: 'picklist_item',
          createdAt: at('2026-11-10'),
          diff: { list: 'system', label: 'A' },
        },
        {
          actorId: ids.ada,
          action: 'cycle.create',
          entity: 'planning_cycle',
          createdAt: at('2026-11-20'),
          diff: { label: 'Q' },
        },
        {
          actorId: ids.eve,
          action: 'vote.remove',
          entity: 'request',
          createdAt: at('2026-12-01'),
          diff: { refCode: 'IS-REQ-0001' },
        },
      ],
    });
  }
  const actionsOf = async (q: Record<string, string>) => (await log(q)).entries.map((e) => e.action);

  it('filters by category, by exact action, by actor (email or name, not wildcards) and by date range', async () => {
    await seed();
    expect(await actionsOf({ category: 'access' })).toEqual(['role.change']);
    expect(await actionsOf({ category: 'picklists' })).toEqual(['picklist.create']);
    expect(await actionsOf({ category: 'votes' })).toEqual(['vote.remove']);
    expect(await actionsOf({ action: 'cycle.create' })).toEqual(['cycle.create']);

    expect(await actionsOf({ actor: 'ben.audit' })).toEqual(['picklist.create']);
    expect(await actionsOf({ actor: 'ADA ADMIN' })).toEqual(['cycle.create', 'role.change']);
    expect(await actionsOf({ actor: '%' })).toEqual([]); // a wildcard character is just a character

    expect(await actionsOf({ from: '2026-11-10', to: '2026-11-20' })).toEqual([
      'cycle.create',
      'picklist.create',
    ]);
    expect(await actionsOf({ from: '2026-12-01' })).toEqual(['vote.remove']);
    expect(await actionsOf({ to: '2026-11-01' })).toEqual(['role.change']);
    expect(await actionsOf({ category: 'access', actor: 'ben' })).toEqual([]);
  });

  it('pages 50 at a time with the total, newest first', async () => {
    await prisma.auditLog.createMany({
      data: Array.from({ length: 60 }, (_, i) => ({
        actorId: ids.ada,
        action: 'cycle.update',
        entity: 'planning_cycle',
        createdAt: new Date(Date.UTC(2026, 10, 1, 0, i)),
        diff: { n: i },
      })),
    });
    const one = await log();
    const two = await log({ page: '2' });
    expect([one.total, one.entries.length, two.entries.length, two.page, two.pageSize]).toEqual([
      60, 50, 10, 2, 50,
    ]);
    expect(new Set([...one.entries, ...two.entries].map((e) => e.id)).size).toBe(60);
    expect(one.entries[0]!.details).toEqual({ n: 59 });
    expect(two.entries.at(-1)!.details).toEqual({ n: 0 });
  });

  it('rejects a malformed filter instead of ignoring it', async () => {
    const bad: Array<Record<string, string>> = [
      { from: 'yesterday' },
      { category: 'everything' },
      { action: 'DROP TABLE' },
      { page: '0' },
    ];
    for (const q of bad) {
      expect((await ada.get('/api/admin/audit', q)).status, JSON.stringify(q)).toBe(400);
    }
  });
});

describe('CSV export', () => {
  it('exports the filtered rows as a spreadsheet-safe file and records the export', async () => {
    await ada.patch(`/api/admin/users/${ids.eve}`, { role: 'pm' });
    await ada.post('/api/admin/picklists/system', { label: '=HYPERLINK("http://evil.example","click")' });

    const res = await ada.get('/api/admin/audit/export.csv', { category: 'picklists' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="audit-log-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const body = res.text;
    expect(body.startsWith('\uFEFFTime (UTC),Who,Action,Target,What happened,Recorded change\r\n')).toBe(
      true,
    );
    expect(body).toContain(`${ADA},picklist.create`);
    expect(body).not.toContain('role.change'); // the filter applies to the export
    // The label starts with "=": the cell gets an apostrophe so a spreadsheet shows it instead of running it.
    expect(body).toContain(`'=HYPERLINK(""http://evil.example"",""click"")`);
    expect(body).not.toMatch(/(^|,)=HYPERLINK/m);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'audit.export' } });
    expect(audit).toMatchObject({
      actorId: ids.ada,
      diff: { rows: 1, filters: { category: 'picklists', page: 1 } },
    });
    const after = await log();
    expect(after.entries[0]).toMatchObject({
      action: 'audit.export',
      summary: 'Exported the audit log (1 rows)',
    });
  });

  it('refuses a malformed filter and does not record an export that did not happen', async () => {
    expect((await ada.get('/api/admin/audit/export.csv', { from: 'soon' })).status).toBe(400);
    expect(await prisma.auditLog.count({ where: { action: 'audit.export' } })).toBe(0);
  });
});

describe('csvCell', () => {
  it('quotes what needs it and defuses anything a spreadsheet would run as a formula', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)', '\tcmd', '\rcmd']) {
      expect(csvCell(bad).replace(/^"/, '').startsWith("'")).toBe(true);
    }
    expect(csvCell('1-1')).toBe('1-1'); // only a leading character matters
  });
});
