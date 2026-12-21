import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, prodApp, seedReference, SSO } from './helpers';

const prisma = createTestPrisma();
const app = prodApp(prisma);
const ADMIN = 'ada.admin@example.com';
const PM = 'pat.pm@example.com';
const fixture = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'tests/fixtures/legacy_fixture.json'), 'utf8'),
) as Array<Record<string, unknown>>;

const post = (mode: string, body: unknown) =>
  request(app)
    .post(`/api/admin/import/legacy/${mode}`)
    .set(SSO, ADMIN)
    .send(body as object);

beforeEach(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  await makeUser(prisma, ADMIN, 'admin');
  await makeUser(prisma, PM, 'pm');
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('legacy import: dry run', () => {
  it('reports what a commit would do and writes nothing', async () => {
    const res = await post('dry-run', fixture);
    expect(res.status).toBe(200);
    expect(res.body.report).toEqual({
      total: 6,
      toCreate: 6,
      toUpdate: 0,
      keptPmEdited: [],
      byStatus: { approved: 2, archived: 1, needs_info: 1, in_triage: 1, submitted: 1 },
      needsReview: 3,
      untitled: 4,
      newInactivePicklistItems: expect.arrayContaining([
        { list: 'business_unit', label: 'Brand/Marketing', rows: 1 },
        { list: 'region', label: 'ROW', rows: 1 },
        { list: 'system', label: 'Acme Ledger', rows: 1 },
      ]),
      newRequesters: 6,
      unknownRequesterRows: ['LEG-0006'],
      suggestedRelations: 1,
    });
    expect(await prisma.request.count()).toBe(0);
    expect(await prisma.user.count()).toBe(2);
  });

  it('rejects a file that is not the cleaned legacy format, without echoing row content', async () => {
    const bad = [{ ...fixture[0], status: 'shipped', objective: 'SECRET-ROW-TEXT' }];
    const res = await post('dry-run', bad);
    expect(res.status).toBe(400);
    expect(res.body.issues[0].path).toBe('0.status');
    expect(JSON.stringify(res.body)).not.toContain('SECRET-ROW-TEXT');

    const dup = await post('dry-run', [fixture[0], fixture[0]]);
    expect(dup.status).toBe(400);
    expect((await post('dry-run', { not: 'an array' })).status).toBe(400);
    expect((await post('dry-run', [])).status).toBe(400);
  });

  it('only accepts dry-run and commit', async () => {
    expect((await post('delete', fixture)).status).toBe(404);
  });
});

describe('legacy import: commit', () => {
  it('imports every record unpublished with the agreed mapping', async () => {
    const res = await post('commit', fixture);
    expect(res.status).toBe(200);
    expect(await prisma.request.count({ where: { source: 'legacy' } })).toBe(6);
    expect(await prisma.request.count({ where: { isPublished: true } })).toBe(0);

    const r1 = await prisma.request.findUniqueOrThrow({
      where: { legacyId: 'LEG-0001' },
      include: { details: true },
    });
    expect(r1).toMatchObject({
      title: 'Sync invented order data to the CRM',
      status: 'approved',
      assignedPmId: null, // approved legacy rows are unassigned until a PM claims them
      ticketKeys: ['FAKE-101'],
      timingKind: 'unknown',
      problem: expect.stringContaining('Invented objective 1'),
      desiredOutcome: 'Data flows between the tools automatically.',
      expectedBenefit: 'Saves invented hours each week.',
    });
    expect(r1.refCode).toMatch(/^IS-REQ-\d{4}$/);
    expect(r1.details?.currentState).toBe('Manual copy and paste.');
    expect(r1.legacyPayload).toMatchObject({ legacy_id: 'LEG-0001', scope: 'Invented scope text' });

    const r4 = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0004' } });
    expect(r4).toMatchObject({
      type: 'scope_change',
      existingWorkUnknown: true,
      timingKind: 'date',
      title: null,
    });
    expect(r4.targetDate?.toISOString().slice(0, 10)).toBe('2026-03-01');

    const r3 = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0003' } });
    expect(r3.status).toBe('archived');

    // D11: labels outside the picklists become inactive items, attached to the old request.
    const brand = await prisma.picklistItem.findUniqueOrThrow({
      where: { list_label: { list: 'business_unit', label: 'Brand/Marketing' } },
    });
    expect(brand.isActive).toBe(false);
    const r5 = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0005' } });
    expect(r5.businessUnitIds).toEqual([brand.id]);

    // D16: a non-email requester value imports under an inactive placeholder user.
    const r6 = await prisma.request.findUniqueOrThrow({
      where: { legacyId: 'LEG-0006' },
      include: { requester: true },
    });
    expect(r6.requester).toMatchObject({ email: 'unknown-requester@legacy.invalid', isActive: false });

    // Requesters are employees; nobody gains a role from an import.
    const requester = await prisma.user.findUniqueOrThrow({
      where: { email: 'invented.person1@example.com' },
    });
    expect(requester.role).toBe('employee');

    const relation = await prisma.requestRelation.findFirstOrThrow();
    expect(relation).toMatchObject({ method: 'ticket_link', status: 'suggested' });

    expect(await prisma.statusEvent.count({ where: { reason: 'Legacy import' } })).toBe(6);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'legacy.import' } });
    expect(JSON.stringify(audit.diff)).not.toContain('invented.person');
  });

  it('assigns IS-REQ numbers in legacy id order', async () => {
    await post('commit', [...fixture].reverse());
    const rows = await prisma.request.findMany({ orderBy: { refCode: 'asc' }, select: { legacyId: true } });
    expect(rows.map((r) => r.legacyId)).toEqual([
      'LEG-0001',
      'LEG-0002',
      'LEG-0003',
      'LEG-0004',
      'LEG-0005',
      'LEG-0006',
    ]);
  });

  it('reruns update by legacy id instead of duplicating', async () => {
    await post('commit', fixture);
    const before = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0005' } });
    const changed = fixture.map((r) =>
      r.legacy_id === 'LEG-0005' ? { ...r, status: 'approved', ticket_keys: ['FAKE-200'] } : r,
    );

    const dry = await post('dry-run', changed);
    expect(dry.body.report).toMatchObject({
      toCreate: 0,
      toUpdate: 6,
      newRequesters: 0,
      newInactivePicklistItems: [],
    });

    await post('commit', changed);
    expect(await prisma.request.count()).toBe(6);
    expect(await prisma.requestRelation.count()).toBe(1);
    const after = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0005' } });
    expect(after.refCode).toBe(before.refCode);
    expect(after).toMatchObject({ status: 'approved', ticketKeys: ['FAKE-200'] });
    expect(await prisma.statusEvent.count({ where: { requestId: after.id } })).toBe(2);
  });

  it("keeps a PM's work on rerun and never overwrites a relation decision", async () => {
    await post('commit', fixture);
    const pm = await prisma.user.findUniqueOrThrow({ where: { email: PM } });
    const r2 = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0002' } });
    await prisma.request.update({
      where: { id: r2.id },
      data: { title: 'PM rewrote this title', assignedPmId: pm.id },
    });
    await prisma.fieldChange.create({
      data: {
        requestId: r2.id,
        field: 'title',
        oldValue: r2.title ?? undefined,
        newValue: 'PM rewrote this title',
        actorId: pm.id,
      },
    });
    await prisma.requestRelation.updateMany({ data: { status: 'dismissed', decidedById: pm.id } });

    const dry = await post('dry-run', fixture);
    expect(dry.body.report.keptPmEdited).toEqual(['LEG-0002']);
    await post('commit', fixture);

    const after = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0002' } });
    expect(after).toMatchObject({ title: 'PM rewrote this title', assignedPmId: pm.id });
    expect((await prisma.requestRelation.findFirstOrThrow()).status).toBe('dismissed');
  });
});

describe('legacy import: PM match decisions stored in either direction', () => {
  it('does not add a second suggestion when a PM decided the pair the other way round', async () => {
    await post('commit', fixture);
    const pm = await prisma.user.findUniqueOrThrow({ where: { email: PM } });
    const r1 = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0001' } });
    const r2 = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0002' } });
    // The workbench stored the decision from LEG-0002's side (reverse of the import's direction).
    await prisma.requestRelation.deleteMany();
    await prisma.requestRelation.create({
      data: { requestId: r2.id, relatedId: r1.id, method: 'search', status: 'dismissed', decidedById: pm.id },
    });
    await post('commit', fixture);
    const rows = await prisma.requestRelation.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ requestId: r2.id, status: 'dismissed' });
  });
});

describe('legacy import: PM status changes survive reruns', () => {
  it('keeps a status change that has no reason, and reports the row as stored', async () => {
    await post('commit', fixture);
    const pm = await prisma.user.findUniqueOrThrow({ where: { email: PM } });
    const r6 = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0006' } });
    // A PM moves submitted -> in_triage (no reason: most transitions carry none).
    await prisma.request.update({ where: { id: r6.id }, data: { status: 'in_triage' } });
    await prisma.statusEvent.create({
      data: { requestId: r6.id, fromStatus: 'submitted', toStatus: 'in_triage', actorId: pm.id },
    });

    const dry = await post('dry-run', fixture);
    expect(dry.body.report.keptPmEdited).toEqual(['LEG-0006']);
    // Reported as stored (in_triage), not as the file says (submitted).
    expect(dry.body.report.byStatus).toMatchObject({ in_triage: 2 });
    expect(dry.body.report.byStatus.submitted).toBeUndefined();

    await post('commit', fixture);
    const after = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0006' } });
    expect(after.status).toBe('in_triage');
  });

  it('reports a row a PM took out of the review queue as reviewed', async () => {
    await post('commit', fixture);
    const pm = await prisma.user.findUniqueOrThrow({ where: { email: PM } });
    const support = await prisma.picklistItem.findUniqueOrThrow({
      where: { list_label: { list: 'function', label: 'Support' } },
    });
    // LEG-0003 is archived with no business unit or region; give it both so it leaves the queue.
    const midMarket = await prisma.picklistItem.findUniqueOrThrow({
      where: { list_label: { list: 'business_unit', label: 'Mid-Market' } },
    });
    const emea = await prisma.picklistItem.findUniqueOrThrow({
      where: { list_label: { list: 'region', label: 'EMEA' } },
    });
    const r3 = await prisma.request.findUniqueOrThrow({ where: { legacyId: 'LEG-0003' } });
    await prisma.request.update({
      where: { id: r3.id },
      data: { businessUnitIds: [midMarket.id], regionIds: [emea.id], confirmedFunctionId: support.id },
    });
    await prisma.fieldChange.create({
      data: { requestId: r3.id, field: 'business_units', newValue: ['Mid-Market'], actorId: pm.id },
    });
    const dry = await post('dry-run', fixture);
    expect(dry.body.report.needsReview).toBe(2);
    const queue = await request(app).get('/api/triage/requests?view=needs_review').set(SSO, PM);
    expect(queue.body.total).toBe(2);
  });
});

describe('legacy cards on the workbench', () => {
  it('shows legacy cards to PMs with the Needs review and Untitled views', async () => {
    await post('commit', fixture);
    // The default view hides closed columns (the archived row); "Show closed" brings it back.
    const open = await request(app).get('/api/triage/requests').set(SSO, PM);
    expect(open.status).toBe(200);
    expect(open.body.total).toBe(5);
    const all = await request(app).get('/api/triage/requests?closed=true').set(SSO, PM);
    expect(all.body.total).toBe(6);
    const card = all.body.cards.find((c: { legacyId: string }) => c.legacyId === 'LEG-0006');
    expect(card).toMatchObject({
      source: 'legacy',
      untitled: true,
      functionLabel: 'Not sure',
      timing: { kind: 'unknown' },
      timingRaw: 'ASAP',
      gaps: ['function_not_sure', 'timing_unknown'],
      needsReview: true,
      reviewReasons: ['No Function', 'Submitter is not a Director'],
    });

    const review = await request(app).get('/api/triage/requests?view=needs_review').set(SSO, PM);
    expect(review.body.cards.map((c: { legacyId: string }) => c.legacyId).sort()).toEqual([
      'LEG-0003',
      'LEG-0005',
      'LEG-0006',
    ]);
    const untitled = await request(app).get('/api/triage/requests?view=untitled').set(SSO, PM);
    expect(untitled.body.total).toBe(4);
    expect((await request(app).get('/api/triage/requests?view=bogus').set(SSO, PM)).status).toBe(400);
  });
});

// The committed mock dataset the prototype runs on (DECISIONS D32). RUNBOOK quotes these numbers.
describe('mock legacy dataset import', () => {
  const MOCK = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'seed/mock/mock_requests.json'), 'utf8'),
  ) as unknown[];

  it('dry-runs, imports and re-runs with the documented counts', async () => {
    const dry = await post('dry-run', MOCK);
    expect(dry.status).toBe(200);
    expect(dry.body.report).toEqual({
      total: 40,
      toCreate: 40,
      toUpdate: 0,
      keptPmEdited: [],
      byStatus: {
        archived: 15,
        approved: 11,
        submitted: 7,
        in_triage: 3,
        needs_info: 2,
        delivered: 1,
        rejected: 1,
      },
      needsReview: 14,
      untitled: 29,
      newInactivePicklistItems: [],
      newRequesters: 18,
      unknownRequesterRows: [],
      suggestedRelations: 3,
    });

    expect((await post('commit', MOCK)).status).toBe(200);
    const requesters = await prisma.user.findMany({
      where: { email: { notIn: [ADMIN, PM] } },
      select: { email: true },
    });
    expect(requesters).toHaveLength(18);
    for (const u of requesters) expect(u.email).toMatch(/@intake-mock\.invalid$/);

    const methods = (await prisma.requestRelation.findMany()).map((r) => r.method).sort();
    expect(methods).toEqual(['legacy', 'ticket_link', 'ticket_link']);

    const review = await request(app).get('/api/triage/requests?view=needs_review').set(SSO, PM);
    expect(review.body.total).toBe(14);
    const untitled = await request(app).get('/api/triage/requests?view=untitled').set(SSO, PM);
    expect(untitled.body.total).toBe(29);
    const all = await request(app).get('/api/triage/requests?closed=true').set(SSO, PM);
    expect(all.body.total).toBe(40);

    const rerun = await post('dry-run', MOCK);
    expect(rerun.body.report).toMatchObject({ toCreate: 0, toUpdate: 40, newRequesters: 0 });
  }, 30_000);
});
