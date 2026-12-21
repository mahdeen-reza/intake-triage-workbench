/**
 * Admin › Planning cycles: quarters with a cutoff date. Admin only, audited, never deleted, never overlapping, and the
 * changes reach the places that use them: the Timing dropdown, the cutoff banner and the PM's planned quarter.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, prodApp, seedReference, SSO } from './helpers';
import type { AdminCycle } from '../../src/lib/schema/admin';
import { loadDashboard } from '../../src/server/dashboard/service';

const prisma = createTestPrisma();
const app = prodApp(prisma, {}, 10_000);
const ADA = 'ada.cycles@example.com';
const PAT = 'pat.cycles@example.com';
const EVE = 'eve.cycles@example.com';

const as = (email: string) => ({
  get: (p: string) => request(app).get(p).set(SSO, email),
  post: (p: string, body?: object) => request(app).post(p).set(SSO, email).send(body),
  patch: (p: string, body?: object) => request(app).patch(p).set(SSO, email).send(body),
  del: (p: string) => request(app).delete(p).set(SSO, email),
});
const ada = as(ADA);

let eveId: string;
const q2 = {
  label: 'FY28 Q2',
  cutoffDate: '2027-06-11',
  quarterStart: '2027-07-01',
  quarterEnd: '2027-09-30',
};

const cycles = async () => ((await ada.get('/api/admin/cycles')).body as { cycles: AdminCycle[] }).cycles;
const byLabel = async (label: string) => (await cycles()).find((c) => c.label === label)!;
const formCycles = async () =>
  ((await as(EVE).get('/api/form-options')).body.cycles as Array<{ label: string }>).map((c) => c.label);
const banner = async () => (await as(EVE).get('/api/planning/cutoff')).body.cutoff?.label ?? null;

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  await makeUser(prisma, ADA, 'admin');
  await makeUser(prisma, PAT, 'pm');
  eveId = (await makeUser(prisma, EVE)).id;
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "requests", "audit_log" CASCADE');
  // Back to the two seeded quarters, exactly as seeded, whatever the previous test did to them.
  await prisma.planningCycle.deleteMany();
  await prisma.planningCycle.createMany({
    data: [
      {
        label: 'FY27 Q4',
        cutoffDate: new Date('2026-12-04T00:00:00Z'),
        quarterStart: new Date('2027-01-01T00:00:00Z'),
        quarterEnd: new Date('2027-03-31T00:00:00Z'),
        isOpen: false,
      },
      {
        label: 'FY28 Q1',
        cutoffDate: new Date('2027-03-12T00:00:00Z'),
        quarterStart: new Date('2027-04-01T00:00:00Z'),
        quarterEnd: new Date('2027-06-30T00:00:00Z'),
        isOpen: true,
      },
    ],
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('access', () => {
  it('is for admins only', async () => {
    for (const who of [EVE, PAT]) {
      expect((await as(who).get('/api/admin/cycles')).status).toBe(403);
      expect((await as(who).post('/api/admin/cycles', q2)).status).toBe(403);
    }
    expect((await request(app).get('/api/admin/cycles')).status).toBe(401);
    expect(await prisma.planningCycle.count()).toBe(2);
  });
});

describe('list', () => {
  it('shows every quarter newest first, with how many requests use it', async () => {
    const cycle = await prisma.planningCycle.findUniqueOrThrow({ where: { label: 'FY28 Q1' } });
    const base = {
      type: 'new' as const,
      timingKind: 'quarter' as const,
      requesterId: eveId,
      status: 'submitted' as const,
      submittedAt: new Date(),
    };
    await prisma.request.create({ data: { ...base, title: 'Targets Q1', targetCycleId: cycle.id } });
    await prisma.request.create({ data: { ...base, title: 'Planned in Q1', plannedCycleId: cycle.id } });

    const all = await cycles();
    expect(all.map((c) => c.label)).toEqual(['FY28 Q1', 'FY27 Q4']);
    expect(all[0]).toMatchObject({
      cutoffDate: '2027-03-12',
      quarterStart: '2027-04-01',
      quarterEnd: '2027-06-30',
      isOpen: true,
      targetedBy: 1,
      plannedIn: 1,
    });
  });
});

describe('create', () => {
  it('adds a quarter, audits it, and it reaches the Timing dropdown while the banner keeps the earlier cutoff', async () => {
    expect(await formCycles()).toEqual(['FY28 Q1']);
    const res = await ada.post('/api/admin/cycles', q2);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ...q2, isOpen: true, targetedBy: 0, plannedIn: 0 });

    expect(await formCycles()).toEqual(['FY28 Q1', 'FY28 Q2']);
    expect(await banner()).toBe('FY28 Q1'); // its cutoff (12 Mar) comes first

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'cycle.create' } });
    expect(audit.actorId).not.toBeNull();
    expect(audit.diff).toMatchObject({ label: 'FY28 Q2', cutoffDate: '2027-06-11', isOpen: true });
  });

  it('can add a quarter that starts closed', async () => {
    await ada.post('/api/admin/cycles', { ...q2, isOpen: false });
    expect(await formCycles()).toEqual(['FY28 Q1']);
  });

  it('rejects impossible dates, overlapping quarters, a repeated name and bad input', async () => {
    const post = (over: object) => ada.post('/api/admin/cycles', { ...q2, ...over });
    expect((await post({ quarterEnd: '2027-06-30' })).status).toBe(400); // ends before it starts
    expect((await post({ cutoffDate: '2027-10-15' })).status).toBe(400); // cutoff after the quarter ends
    const overlap = await post({ quarterStart: '2027-06-15', quarterEnd: '2027-08-31' });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error).toMatch(/FY28 Q1/);
    expect((await post({ label: 'FY28 Q1' })).status).toBe(409);
    expect((await post({ label: '   ' })).status).toBe(400);
    expect((await post({ label: 'x'.repeat(41) })).status).toBe(400);
    expect((await post({ quarterStart: 'July' })).status).toBe(400);
    expect(await prisma.planningCycle.count()).toBe(2);
  });
});

describe('update', () => {
  it('closing a quarter takes it out of the Timing dropdown and the banner, but old requests keep it', async () => {
    await ada.post('/api/admin/cycles', q2);
    const q1 = await byLabel('FY28 Q1');
    const request1 = await prisma.request.create({
      data: {
        title: 'Planned in Q1',
        type: 'new',
        timingKind: 'quarter',
        requesterId: eveId,
        status: 'approved',
        submittedAt: new Date(),
        plannedCycleId: q1.id,
      },
      select: { refCode: true },
    });

    const closed = await ada.patch(`/api/admin/cycles/${q1.id}`, { isOpen: false });
    expect(closed.status).toBe(200);
    expect(await formCycles()).toEqual(['FY28 Q2']);
    expect(await banner()).toBe('FY28 Q2');

    const detail = await as(PAT).get(`/api/triage/requests/${request1.refCode}`);
    expect(detail.body.pm.plannedQuarter).toBe('FY28 Q1');

    await ada.patch(`/api/admin/cycles/${q1.id}`, { isOpen: true });
    expect(await formCycles()).toEqual(['FY28 Q1', 'FY28 Q2']);
  });

  it('renames and moves dates, recording only what changed, and a no-op writes nothing', async () => {
    const q1 = await byLabel('FY28 Q1');
    const res = await ada.patch(`/api/admin/cycles/${q1.id}`, {
      label: 'FY28 Q1 (final)',
      cutoffDate: '2027-03-19',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      label: 'FY28 Q1 (final)',
      cutoffDate: '2027-03-19',
      quarterStart: '2027-04-01',
    });
    expect(await banner()).toBe('FY28 Q1 (final)');

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'cycle.update' } });
    expect(audit.diff).toEqual({
      label: { from: 'FY28 Q1', to: 'FY28 Q1 (final)' },
      cutoffDate: { from: '2027-03-12', to: '2027-03-19' },
    });

    const before = await prisma.auditLog.count();
    expect((await ada.patch(`/api/admin/cycles/${q1.id}`, { isOpen: true })).status).toBe(200);
    expect(await prisma.auditLog.count()).toBe(before);
  });

  it('refuses a change that would overlap another quarter or clash with another name', async () => {
    await ada.post('/api/admin/cycles', q2);
    const q2row = await byLabel('FY28 Q2');
    const early = await ada.patch(`/api/admin/cycles/${q2row.id}`, { quarterStart: '2027-06-01' });
    expect(early.status).toBe(409);
    expect(early.body.error).toMatch(/FY28 Q1/);
    expect((await ada.patch(`/api/admin/cycles/${q2row.id}`, { label: 'FY28 Q1' })).status).toBe(409);
    expect((await byLabel('FY28 Q2')).quarterStart).toBe('2027-07-01');
  });

  it('answers 404 for an unknown quarter, 400 for nothing to change, and has no way to delete', async () => {
    const q1 = await byLabel('FY28 Q1');
    expect(
      (await ada.patch('/api/admin/cycles/00000000-0000-4000-8000-000000000000', { isOpen: false })).status,
    ).toBe(404);
    expect((await ada.patch('/api/admin/cycles/nope', { isOpen: false })).status).toBe(404);
    expect((await ada.patch(`/api/admin/cycles/${q1.id}`, {})).status).toBe(400);
    expect((await ada.del(`/api/admin/cycles/${q1.id}`)).status).toBe(404);
    expect(await prisma.planningCycle.count()).toBe(2);
  });
});

describe('the dashboard follows the quarters', () => {
  it('"this quarter" is the quarter that contains today', async () => {
    const mid = new Date(Date.UTC(2027, 4, 15)); // inside FY28 Q1
    expect((await loadDashboard(prisma, {}, mid)).duplicates.quarterLabel).toBe('FY28 Q1');
  });
});
