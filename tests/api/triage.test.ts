/**
 * Phase 5 exit gate: a PM approves a request and it appears in their queue; a PM publishes a request and it
 * appears on the idea board; a PM confirms a duplicate. Plus the rules around them: PM-only access, required
 * inputs, field_changes and status_events, the stale-version 409, the requester's answer, and filters.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, pick, prodApp, seedReference, SSO } from './helpers';
import type { TriageDetail, TriageList } from '../../src/lib/schema/triage';
import { STALE_VERSION_MESSAGE } from '../../src/lib/schema/triage';

const prisma = createTestPrisma();
const app = prodApp(prisma);
const ALEX = 'alex.triage@example.com';
const BLAIR = 'blair.triage@example.com';
const PM = 'pat.triage@example.com';
const PM2 = 'quinn.triage@example.com';

let users: Record<'alex' | 'blair' | 'pm' | 'pm2', string>;
let ids: Record<
  'midMarket' | 'enterprise' | 'emea' | 'support' | 'billing' | 'outOfScope' | 'other' | 'outage',
  string
>;
let cycleId: string;
let seq = 0;

const as = (email: string) => ({
  get: (p: string, query: Record<string, string> = {}) => request(app).get(p).query(query).set(SSO, email),
  post: (p: string, body?: object) => request(app).post(p).set(SSO, email).send(body),
  patch: (p: string, body?: object) => request(app).patch(p).set(SSO, email).send(body),
});
const pm = as(PM);

async function req(data: Partial<Prisma.RequestUncheckedCreateInput> = {}) {
  seq += 1;
  return prisma.request.create({
    data: {
      title: `Request number ${seq} about merchant payouts`,
      type: 'new',
      businessUnitIds: [ids.midMarket],
      regionIds: [ids.emea],
      problem: `Merchants wait too long for payouts (${seq}).`,
      desiredOutcome: 'Merchants see the payout status themselves.',
      functionId: null,
      timingKind: 'none',
      requesterId: users.alex,
      submittedAt: new Date(Date.UTC(2026, 11, 1, 0, seq)),
      status: 'in_triage',
      ...data,
    },
    select: { id: true, refCode: true },
  });
}

const detail = async (ref: string) => {
  const res = await pm.get(`/api/triage/requests/${ref}`);
  expect(res.status).toBe(200);
  return res.body as TriageDetail;
};
const move = async (ref: string, body: Record<string, unknown>, who = pm) => {
  const { version } = await detail(ref);
  return who.post(`/api/triage/requests/${ref}/transition`, { version, ...body });
};

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  users = {
    alex: (await makeUser(prisma, ALEX)).id,
    blair: (await makeUser(prisma, BLAIR)).id,
    pm: (await makeUser(prisma, PM, 'pm')).id,
    pm2: (await makeUser(prisma, PM2, 'pm')).id,
  };
  ids = {
    midMarket: await pick(prisma, 'business_unit', 'Mid-Market'),
    enterprise: await pick(prisma, 'business_unit', 'Enterprise'),
    emea: await pick(prisma, 'region', 'EMEA'),
    support: await pick(prisma, 'function', 'Support'),
    billing: await pick(prisma, 'function', 'Billing'),
    outOfScope: await pick(prisma, 'reject_reason', 'Out of IS scope'),
    other: await pick(prisma, 'reject_reason', 'Other'),
    outage: await pick(prisma, 'showstopper_category', 'Outage'),
  };
  cycleId = (await prisma.planningCycle.findFirstOrThrow({ select: { id: true } })).id;
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "requests", "votes", "audit_log" CASCADE');
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('exit gate', () => {
  it('a PM approves a request and it appears in their queue (and not in another PM’s)', async () => {
    const r = await req();
    const noFunction = await move(r.refCode, { to: 'approved' });
    expect(noFunction.status).toBe(400);
    expect(noFunction.body.error).toMatch(/Function/);

    const res = await move(r.refCode, {
      to: 'approved',
      confirmedFunctionId: ids.support,
      ticketKey: 'abc-456',
    });
    expect(res.status).toBe(200);
    const d = res.body as TriageDetail;
    expect(d.card.status).toBe('approved');
    expect(d.card.assignedToMe).toBe(true);
    expect(d.pm.assignedPm).toBe('pat.triage');
    expect(d.pm.confirmedFunction).toBe('Support');
    expect(d.pm.ticketKeys).toEqual(['ABC-456']);
    expect(d.edits.function?.[0]).toMatchObject({ from: null, to: 'Support', actor: 'pat.triage' });
    expect(d.edits.ticket_keys?.[0]?.to).toBe('ABC-456');

    const mine = (await pm.get('/api/triage/requests', { queue: 'mine' })).body as TriageList;
    expect(mine.cards.map((c) => c.refCode)).toEqual([r.refCode]);
    const theirs = (await as(PM2).get('/api/triage/requests', { queue: 'mine' })).body as TriageList;
    expect(theirs.cards).toEqual([]);

    const events = await prisma.statusEvent.findMany({ where: { requestId: r.id } });
    expect(events).toMatchObject([{ fromStatus: 'in_triage', toStatus: 'approved', actorId: users.pm }]);
  });

  it('a PM publishes a request and it appears on the idea board; unpublishing hides it and keeps votes', async () => {
    const r = await req({ status: 'submitted' });
    const { version } = await detail(r.refCode);
    const noSummary = await pm.post(`/api/triage/requests/${r.refCode}/publish`, { version });
    expect(noSummary.status).toBe(400);
    const tooLong = await pm.post(`/api/triage/requests/${r.refCode}/publish`, {
      version,
      publicSummary: 'x'.repeat(281),
    });
    expect(tooLong.status).toBe(400);

    const res = await pm.post(`/api/triage/requests/${r.refCode}/publish`, {
      version,
      publicSummary: 'Merchants can see payout status.',
    });
    expect(res.status).toBe(200);
    expect(res.body.pm.isPublished).toBe(true);
    expect(Object.keys(res.body.edits).sort()).toEqual(['is_published', 'public_summary']);

    const board = await as(BLAIR).get('/api/board');
    expect(board.body.ideas.map((i: { refCode: string }) => i.refCode)).toEqual([r.refCode]);
    expect(board.body.ideas[0].publicSummary).toBe('Merchants can see payout status.');
    expect(board.body.ideas[0].status).toBe('submitted');
    await prisma.vote.create({ data: { requestId: r.id, userId: users.blair } });

    const off = await pm.post(`/api/triage/requests/${r.refCode}/unpublish`, { version: res.body.version });
    expect(off.status).toBe(200);
    expect((await as(BLAIR).get('/api/board')).body.ideas).toEqual([]);
    expect(await prisma.vote.count({ where: { requestId: r.id } })).toBe(1);
  });

  it('a PM confirms a duplicate from the Related tab: status, link and relation; a published request stays published', async () => {
    const original = await req();
    const dupe = await req({ isPublished: true, publicSummary: 'Same idea.', publishedAt: new Date() });
    await prisma.requestRelation.create({
      data: { requestId: original.id, relatedId: dupe.id, method: 'legacy', reason: 'Same ticket key' },
    });

    const before = await detail(dupe.refCode);
    expect(before.related).toMatchObject([
      { refCode: original.refCode, relation: 'suggested', reason: 'Same ticket key' },
    ]);
    expect(before.card.relatedCount).toBe(1);

    const res = await pm.post(`/api/triage/requests/${dupe.refCode}/relations`, {
      version: before.version,
      relatedRef: original.refCode,
      action: 'confirm_duplicate',
    });
    expect(res.status).toBe(200);
    const d = res.body as TriageDetail;
    expect(d.card.status).toBe('duplicate');
    expect(d.pm.duplicateOf).toEqual({ refCode: original.refCode, title: expect.any(String) });
    expect(d.pm.isPublished).toBe(true);
    expect(d.related).toMatchObject([
      { refCode: original.refCode, relation: 'confirmed_duplicate', decidedBy: 'pat.triage' },
    ]);
    expect(d.edits.is_published).toBeUndefined();
    expect(d.activity.find((a) => a.kind === 'status')).toMatchObject({
      reason: `Duplicate of ${original.refCode}`,
    });

    // The original shows the confirmed link too.
    expect((await detail(original.refCode)).related).toMatchObject([
      { refCode: dupe.refCode, relation: 'confirmed_duplicate' },
    ]);
  });
});

describe('sidebar badge', () => {
  it('counts new requests nobody has picked up, for PMs only', async () => {
    const before = (await as(PM).get('/api/triage/badge')).body.awaitingReview as number;
    const r = await req({ status: 'submitted' });
    expect((await as(PM).get('/api/triage/badge')).body.awaitingReview).toBe(before + 1);
    await prisma.request.update({ where: { id: r.id }, data: { status: 'in_triage' } });
    expect((await as(PM).get('/api/triage/badge')).body.awaitingReview).toBe(before);
    expect((await as(ALEX).get('/api/triage/badge')).status).toBe(403);
  });
});

describe('access', () => {
  it('employees cannot read or act on the workbench', async () => {
    const r = await req();
    const alex = as(ALEX);
    expect((await alex.get('/api/triage/requests')).status).toBe(403);
    expect((await alex.get(`/api/triage/requests/${r.refCode}`)).status).toBe(403);
    expect((await alex.get('/api/triage/options')).status).toBe(403);
    expect((await alex.get('/api/triage/search', { q: 'payouts' })).status).toBe(403);
    const { version } = await detail(r.refCode);
    for (const [path, body] of [
      ['transition', { version, to: 'needs_info', question: 'Which merchants?' }],
      ['publish', { version, publicSummary: 'x' }],
      ['unpublish', { version }],
      ['notes', { body: 'note' }],
      ['review', { version }],
      ['relations', { version, relatedRef: r.refCode, action: 'dismiss' }],
    ] as const) {
      expect((await alex.post(`/api/triage/requests/${r.refCode}/${path}`, body)).status).toBe(403);
    }
    expect(
      (await alex.patch(`/api/triage/requests/${r.refCode}`, { version, title: 'A new title here' })).status,
    ).toBe(403);
    expect((await prisma.request.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('in_triage');
  });

  it('drafts never reach the workbench', async () => {
    const draft = await req({ status: 'draft', submittedAt: null });
    expect((await pm.get(`/api/triage/requests/${draft.refCode}`)).status).toBe(404);
    const list = (await pm.get('/api/triage/requests')).body as TriageList;
    expect(list.cards).toEqual([]);
  });
});

describe('rules', () => {
  it('a stale version gets 409 and writes nothing', async () => {
    const r = await req();
    const { version } = await detail(r.refCode);
    const first = await pm.patch(`/api/triage/requests/${r.refCode}`, {
      version,
      title: 'Payout status for merchants',
    });
    expect(first.status).toBe(200);
    const second = await as(PM2).post(`/api/triage/requests/${r.refCode}/transition`, {
      version,
      to: 'rejected',
      reasonId: ids.outOfScope,
    });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe(STALE_VERSION_MESSAGE);
    expect((await detail(r.refCode)).card.status).toBe('in_triage');
  });

  it('only allowed moves: Submitted cannot jump to Approved; the detail lists the allowed moves', async () => {
    const r = await req({ status: 'submitted' });
    expect((await detail(r.refCode)).moves.sort()).toEqual(['duplicate', 'in_triage', 'rejected']);
    const res = await move(r.refCode, { to: 'approved', confirmedFunctionId: ids.support });
    expect(res.status).toBe(400);
    expect((await move(r.refCode, { to: 'in_triage' })).status).toBe(200);
  });

  it('reject needs a reason (Other needs text); descoping needs an explanation; closed requests stay published', async () => {
    const r = await req();
    expect((await move(r.refCode, { to: 'rejected' })).status).toBe(400);
    expect((await move(r.refCode, { to: 'rejected', reasonId: ids.other })).status).toBe(400);
    const res = await move(r.refCode, {
      to: 'rejected',
      reasonId: ids.other,
      reasonText: 'Covered by the Q1 payouts work.',
    });
    expect(res.status).toBe(200);
    expect(res.body.pm.decisionReason).toBe('Other: Covered by the Q1 payouts work.');
    expect(res.body.moves).toEqual([]);

    const planned = await req({
      status: 'planned',
      confirmedFunctionId: ids.support,
      plannedCycleId: cycleId,
    });
    expect((await move(planned.refCode, { to: 'rejected', reasonId: ids.outOfScope })).status).toBe(400);
    const descoped = await move(planned.refCode, {
      to: 'cancelled',
      reasonText: 'Capacity moved to the outage fix.',
    });
    expect(descoped.status).toBe(200);
    expect(descoped.body.card.status).toBe('cancelled');
    expect(descoped.body.pm.decisionReason).toBe('Capacity moved to the outage fix.');
  });

  it('reject stores `<Label>: <text>`, keeps a published request published, stores the public reason', async () => {
    const r = await req({ isPublished: true, publicSummary: 'Shown on the board.', publishedAt: new Date() });
    const body = { to: 'rejected', reasonId: ids.outOfScope, reasonText: 'Belongs to Payments.' };
    expect((await move(r.refCode, body)).status).toBe(400);
    const res = await move(r.refCode, { ...body, publicReason: 'Handled by the Payments team.' });
    expect(res.status).toBe(200);
    expect(res.body.pm.decisionReason).toBe('Out of IS scope: Belongs to Payments.');
    expect(res.body.pm.publicReason).toBe('Handled by the Payments team.');
    expect(res.body.pm.isPublished).toBe(true);
    expect(await prisma.fieldChange.count({ where: { requestId: r.id, field: 'is_published' } })).toBe(0);
    const d = await detail(r.refCode);
    expect(d.edits.public_reason?.[0]).toMatchObject({ to: 'Handled by the Payments team.' });
  });

  it('unpublished reject stores no public reason', async () => {
    const r = await req();
    const res = await move(r.refCode, {
      to: 'rejected',
      reasonId: ids.outOfScope,
      publicReason: 'Should be ignored.',
    });
    expect(res.status).toBe(200);
    expect(res.body.pm.publicReason).toBeNull();
    const row = await prisma.request.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.publicReason).toBeNull();
  });

  it('cancel from Accepted stores `<Label>. <text>` or `<text>`, with text required', async () => {
    const mk = () => req({ status: 'approved', confirmedFunctionId: ids.support, assignedPmId: users.pm });
    const a = await mk();
    const none = await move(a.refCode, { to: 'cancelled', reasonId: ids.outOfScope });
    expect(none.status).toBe(400);
    expect(none.body.error).toBe('Explain why it is cancelled; the requester sees this.');
    const withLabel = await move(a.refCode, {
      to: 'cancelled',
      reasonId: ids.outOfScope,
      reasonText: 'Moved elsewhere',
    });
    expect(withLabel.status).toBe(200);
    expect(withLabel.body.pm.decisionReason).toBe('Out of IS scope. Moved elsewhere');
    const b = await mk();
    const plain = await move(b.refCode, { to: 'cancelled', reasonText: 'Capacity moved.' });
    expect(plain.body.pm.decisionReason).toBe('Capacity moved.');
    const ev = await prisma.statusEvent.findFirstOrThrow({
      where: { requestId: b.id, toStatus: 'cancelled' },
    });
    expect(ev.reason).toBe('Capacity moved.');
    // A published cancel also needs a public reason.
    const c = await req({
      status: 'approved',
      confirmedFunctionId: ids.support,
      assignedPmId: users.pm,
      isPublished: true,
      publicSummary: 'Shown.',
      publishedAt: new Date(),
    });
    expect((await move(c.refCode, { to: 'cancelled', reasonText: 'Capacity moved.' })).status).toBe(400);
    const pub = await move(c.refCode, {
      to: 'cancelled',
      reasonText: 'Capacity moved.',
      publicReason: 'We moved capacity elsewhere.',
    });
    expect(pub.status).toBe(200);
    expect(pub.body.pm.publicReason).toBe('We moved capacity elsewhere.');
    expect(pub.body.pm.isPublished).toBe(true);
  });

  it('deliver requires a release date; the edit endpoint changes it and logs `released_on`', async () => {
    const r = await req({ status: 'in_progress', confirmedFunctionId: ids.support, assignedPmId: users.pm });
    expect((await move(r.refCode, { to: 'delivered' })).status).toBe(400);
    for (const bad of ['2026-13-01', '2026-02-31']) {
      expect((await move(r.refCode, { to: 'delivered', releasedOn: bad })).status, bad).toBe(400);
    }
    const res = await move(r.refCode, { to: 'delivered', releasedOn: '2026-11-30' });
    expect(res.status).toBe(200);
    expect(res.body.pm.releasedOn).toBe('2026-11-30');
    const edit = await pm.patch(`/api/triage/requests/${r.refCode}`, {
      version: res.body.version,
      releasedOn: '2026-12-02',
    });
    expect(edit.status).toBe(200);
    expect(edit.body.pm.releasedOn).toBe('2026-12-02');
    expect(edit.body.edits.released_on.at(-1)).toMatchObject({ to: '2026-12-02' });
    // Not delivered -> refused.
    const other = await req({ status: 'in_triage' });
    const { version } = await detail(other.refCode);
    const bad = await pm.patch(`/api/triage/requests/${other.refCode}`, {
      version,
      releasedOn: '2026-12-02',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Move the request to Delivered to set its release date.');
  });

  it('public reason can be edited only on a published rejected/cancelled request and cannot be cleared while published', async () => {
    const open = await req({ isPublished: true, publicSummary: 'Shown.', publishedAt: new Date() });
    const v0 = (await detail(open.refCode)).version;
    const no = await pm.patch(`/api/triage/requests/${open.refCode}`, { version: v0, publicReason: 'Why.' });
    expect(no.status).toBe(400);
    expect(no.body.error).toBe('Only a published rejected or cancelled request has a public reason.');

    const r = await req({ isPublished: true, publicSummary: 'Shown.', publishedAt: new Date() });
    const closed = await move(r.refCode, {
      to: 'rejected',
      reasonId: ids.outOfScope,
      publicReason: 'First wording.',
    });
    const edit = await pm.patch(`/api/triage/requests/${r.refCode}`, {
      version: closed.body.version,
      publicReason: 'Better wording.',
    });
    expect(edit.status).toBe(200);
    expect(edit.body.pm.publicReason).toBe('Better wording.');
    expect(edit.body.edits.public_reason.at(-1)).toMatchObject({
      from: 'First wording.',
      to: 'Better wording.',
    });
    for (const publicReason of [null, '  ']) {
      const clear = await pm.patch(`/api/triage/requests/${r.refCode}`, {
        version: edit.body.version,
        publicReason,
      });
      expect(clear.status).toBe(400);
      expect(clear.body.error).toBe('A published request needs a public reason.');
    }
  });

  it('mark duplicate refuses itself, a duplicate as original, and chains', async () => {
    const a = await req();
    const b = await req();
    const c = await req();
    expect((await move(a.refCode, { to: 'duplicate' })).status).toBe(400);
    expect((await move(a.refCode, { to: 'duplicate', duplicateOfRef: a.refCode })).status).toBe(400);
    expect((await move(a.refCode, { to: 'duplicate', duplicateOfRef: b.refCode })).status).toBe(200);
    const ontoDuplicate = await move(c.refCode, { to: 'duplicate', duplicateOfRef: a.refCode });
    expect(ontoDuplicate.status).toBe(400);
    expect(ontoDuplicate.body.error).toMatch(/itself a duplicate/);
    // b has a duplicate pointing at it, so b cannot become a duplicate of c.
    expect((await move(b.refCode, { to: 'duplicate', duplicateOfRef: c.refCode })).status).toBe(400);
  });

  it('planned needs a quarter; in progress and delivered follow', async () => {
    const r = await req({ status: 'approved', confirmedFunctionId: ids.support, assignedPmId: users.pm });
    expect((await move(r.refCode, { to: 'planned' })).status).toBe(400);
    const planned = await move(r.refCode, { to: 'planned', plannedCycleId: cycleId });
    expect(planned.status).toBe(200);
    expect(planned.body.pm.plannedQuarter).toEqual(expect.any(String));
    expect((await move(r.refCode, { to: 'in_progress' })).status).toBe(200);
    expect((await move(r.refCode, { to: 'delivered' })).status).toBe(400);
    expect((await move(r.refCode, { to: 'delivered', releasedOn: '2026-11-30' })).status).toBe(200);
    const events = await prisma.statusEvent.count({ where: { requestId: r.id } });
    expect(events).toBe(3);
  });

  it('PM edits write field_changes and never touch the original answers', async () => {
    const r = await req();
    await prisma.requestOriginal.create({
      data: { requestId: r.id, submittedAt: new Date(), answers: { title: 'Original title as submitted' } },
    });
    const { version } = await detail(r.refCode);
    const res = await pm.patch(`/api/triage/requests/${r.refCode}`, {
      version,
      title: 'Payout status for merchants',
      businessUnitIds: [ids.midMarket, ids.enterprise],
      confirmedFunctionId: ids.billing,
      ticketKeys: ['PAY-1', 'pay-1'],
    });
    expect(res.status).toBe(200);
    const d = res.body as TriageDetail;
    expect(d.answers.title).toBe('Payout status for merchants');
    expect(d.answers.businessUnits).toEqual(['Mid-Market', 'Enterprise']);
    expect(d.card.functionLabel).toBe('Billing');
    expect(d.pm.ticketKeys).toEqual(['PAY-1']);
    expect(Object.keys(d.edits).sort()).toEqual(['business_units', 'function', 'ticket_keys', 'title']);
    expect(d.edits.title?.[0]).toMatchObject({
      from: expect.stringMatching(/^Request number/),
      to: 'Payout status for merchants',
    });
    expect(d.original?.answers).toEqual({ title: 'Original title as submitted' });

    // A wrong-list id is refused.
    const wrong = await pm.patch(`/api/triage/requests/${r.refCode}`, {
      version: d.version,
      regionIds: [ids.midMarket],
    });
    expect(wrong.status).toBe(400);
    // Nothing to change -> 400; same values -> no new field_changes.
    expect((await pm.patch(`/api/triage/requests/${r.refCode}`, { version: d.version })).status).toBe(400);
    const same = await pm.patch(`/api/triage/requests/${r.refCode}`, {
      version: d.version,
      title: 'Payout status for merchants',
    });
    expect(same.status).toBe(200);
    expect(await prisma.fieldChange.count({ where: { requestId: r.id } })).toBe(4);
  });

  it('archived requests are read-only', async () => {
    const r = await req({ status: 'archived', source: 'legacy', legacyId: 'LEG-0001' });
    const { version, moves } = await detail(r.refCode);
    expect(moves).toEqual([]);
    expect(
      (await pm.patch(`/api/triage/requests/${r.refCode}`, { version, title: 'Something new here' })).status,
    ).toBe(400);
    expect(
      (await pm.post(`/api/triage/requests/${r.refCode}/publish`, { version, publicSummary: 'x' })).status,
    ).toBe(400);
  });
});

describe('needs info thread', () => {
  it('a PM asks, the requester answers in My requests, and the request goes back to triage', async () => {
    const r = await req();
    expect((await move(r.refCode, { to: 'needs_info' })).status).toBe(400);
    const asked = await move(r.refCode, { to: 'needs_info', question: 'Which merchants are affected?' });
    expect(asked.status).toBe(200);
    expect(asked.body.pm.openQuestion).toBe('Which merchants are affected?');
    expect(asked.body.card.gaps).toContain('open_question');

    const mine = await as(ALEX).get('/api/requests/mine');
    expect(mine.body.requests[0].openQuestion).toBe('Which merchants are affected?');

    // Only the requester can answer; an empty answer is refused.
    expect(
      (await as(BLAIR).post(`/api/requests/${r.refCode}/answer`, { answer: 'All of them.' })).status,
    ).toBe(404);
    expect((await as(ALEX).post(`/api/requests/${r.refCode}/answer`, { answer: '  ' })).status).toBe(400);
    const answered = await as(ALEX).post(`/api/requests/${r.refCode}/answer`, {
      answer: 'Mid-Market merchants in EMEA.',
    });
    expect(answered.status).toBe(200);
    expect(answered.body.request.status).toBe('in_triage');
    expect(answered.body.request.openQuestion).toBeNull();
    expect((await as(ALEX).post(`/api/requests/${r.refCode}/answer`, { answer: 'Again.' })).status).toBe(409);

    const d = await detail(r.refCode);
    const thread = d.activity.filter((a) => a.kind === 'comment');
    expect(thread).toMatchObject([
      { body: 'Which merchants are affected?', visibility: 'requester', byRequester: false },
      { body: 'Mid-Market merchants in EMEA.', visibility: 'requester', byRequester: true },
    ]);
  });

  it('internal notes stay internal', async () => {
    const r = await req();
    const res = await pm.post(`/api/triage/requests/${r.refCode}/notes`, {
      body: 'MARKER-INTERNAL check with finance',
    });
    expect(res.status).toBe(200);
    expect(res.body.activity.at(-1)).toMatchObject({ kind: 'comment', visibility: 'internal' });
    const mine = await as(ALEX).get('/api/requests/mine');
    expect(JSON.stringify(mine.body)).not.toContain('MARKER-INTERNAL');
  });
});

describe('list', () => {
  it('filters, search over private answers, closed toggle, sort and showstopper pinning', async () => {
    const plain = await req({ functionId: ids.support });
    const secret = await req({ problem: 'MARKER zebrafinch reconciliation', privateFields: ['problem'] });
    const urgent = await req({ submittedAt: new Date(Date.UTC(2026, 0, 1)) });
    await prisma.requestDetails.create({ data: { requestId: urgent.id, showstopperCategoryId: ids.outage } });
    const rejected = await req({ status: 'rejected', decisionReason: 'Out of IS scope' });
    await prisma.request.update({ where: { id: plain.id }, data: { voteCount: 5 } });

    const all = (await pm.get('/api/triage/requests')).body as TriageList;
    expect(all.cards[0]?.refCode).toBe(urgent.refCode);
    expect(all.cards[0]?.showstopper).toBe('Outage');
    expect(all.cards.map((c) => c.refCode)).not.toContain(rejected.refCode);

    const closed = (await pm.get('/api/triage/requests', { closed: 'true' })).body as TriageList;
    expect(closed.cards.map((c) => c.refCode)).toContain(rejected.refCode);

    const found = (await pm.get('/api/triage/requests', { q: 'zebrafinch' })).body as TriageList;
    expect(found.cards.map((c) => c.refCode)).toEqual([secret.refCode]);
    const byRef = (await pm.get('/api/triage/requests', { q: plain.refCode.toLowerCase() }))
      .body as TriageList;
    expect(byRef.cards.map((c) => c.refCode)).toEqual([plain.refCode]);

    const support = (await pm.get('/api/triage/requests', { functionId: ids.support })).body as TriageList;
    expect(support.cards.map((c) => c.refCode)).toEqual([plain.refCode]);
    const notSure = (await pm.get('/api/triage/requests', { functionId: 'not_sure' })).body as TriageList;
    expect(notSure.cards).toHaveLength(2);

    const votes = (await pm.get('/api/triage/requests', { sort: 'votes' })).body as TriageList;
    expect(votes.cards[1]?.refCode).toBe(plain.refCode); // the showstopper stays pinned first
    expect((await pm.get('/api/triage/requests', { sort: 'loudest' })).status).toBe(400);

    const picks = await pm.get('/api/triage/search', { q: 'zebrafinch' });
    expect(picks.body.requests).toEqual([
      { refCode: secret.refCode, title: expect.any(String), status: 'in_triage' },
    ]);
  });

  it('marking a legacy request reviewed takes it out of Needs review', async () => {
    const r = await req({ source: 'legacy', legacyId: 'LEG-0042', businessUnitIds: [] });
    const queue = (await pm.get('/api/triage/requests', { view: 'needs_review' })).body as TriageList;
    expect(queue.cards.map((c) => c.refCode)).toEqual([r.refCode]);
    const { version } = await detail(r.refCode);
    const res = await pm.post(`/api/triage/requests/${r.refCode}/review`, { version });
    expect(res.status).toBe(200);
    expect(res.body.card.needsReview).toBe(false);
    expect(res.body.card.legacyReviewed).toBe(true);
    expect(
      ((await pm.get('/api/triage/requests', { view: 'needs_review' })).body as TriageList).cards,
    ).toEqual([]);
    const portal = await req();
    const v = (await detail(portal.refCode)).version;
    expect((await pm.post(`/api/triage/requests/${portal.refCode}/review`, { version: v })).status).toBe(400);
  });

  it('dismissing a match and linking a related request', async () => {
    const a = await req();
    const b = await req();
    const c = await req();
    await prisma.requestRelation.create({
      data: { requestId: b.id, relatedId: a.id, method: 'ai', reason: 'Similar ask' },
    });
    let d = await detail(a.refCode);
    const dismissed = await pm.post(`/api/triage/requests/${a.refCode}/relations`, {
      version: d.version,
      relatedRef: b.refCode,
      action: 'dismiss',
    });
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.related).toMatchObject([{ refCode: b.refCode, relation: 'dismissed' }]);
    expect(dismissed.body.card.relatedCount).toBe(0);
    d = dismissed.body;
    expect(
      (
        await pm.post(`/api/triage/requests/${a.refCode}/relations`, {
          version: d.version,
          relatedRef: c.refCode,
          action: 'dismiss',
        })
      ).status,
    ).toBe(400);
    const linked = await pm.post(`/api/triage/requests/${a.refCode}/relations`, {
      version: d.version,
      relatedRef: c.refCode,
      action: 'related',
    });
    expect(linked.status).toBe(200);
    expect(linked.body.related).toHaveLength(2);
    expect(linked.body.card.relatedCount).toBe(1);
  });
});

describe('review fixes', () => {
  it('a PM claims an approved request nobody owns (legacy ticket-key rows) into My queue', async () => {
    const r = await req({
      status: 'approved',
      source: 'legacy',
      legacyId: 'LEG-0100',
      confirmedFunctionId: ids.support,
    });
    const { version } = await detail(r.refCode);
    const res = await pm.post(`/api/triage/requests/${r.refCode}/claim`, { version });
    expect(res.status).toBe(200);
    expect(res.body.card.assignedToMe).toBe(true);
    expect(res.body.edits.assigned_pm?.[0]).toMatchObject({ from: null, to: 'pat.triage' });
    const mine = (await pm.get('/api/triage/requests', { queue: 'mine' })).body as TriageList;
    expect(mine.cards.map((c) => c.refCode)).toEqual([r.refCode]);
    // Someone else's work is not taken over; untriaged work can't be claimed; employees can't claim.
    const other = await as(PM2).post(`/api/triage/requests/${r.refCode}/claim`, {
      version: res.body.version,
    });
    expect(other.status).toBe(400);
    const fresh = await req();
    const v = (await detail(fresh.refCode)).version;
    expect((await pm.post(`/api/triage/requests/${fresh.refCode}/claim`, { version: v })).status).toBe(400);
    expect((await as(ALEX).post(`/api/triage/requests/${fresh.refCode}/claim`, { version: v })).status).toBe(
      403,
    );
  });

  it('the requester cannot leave needs_info when no PM question is open', async () => {
    const r = await req({ status: 'needs_info', source: 'legacy', legacyId: 'LEG-0101' });
    const res = await as(ALEX).post(`/api/requests/${r.refCode}/answer`, { answer: 'Please look at this.' });
    expect(res.status).toBe(409);
    expect((await prisma.request.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('needs_info');
  });

  it('reference fields must be reference codes (NUL bytes answer 400, not 500)', async () => {
    const r = await req();
    const { version } = await detail(r.refCode);
    const rel = await pm.post(`/api/triage/requests/${r.refCode}/relations`, {
      version,
      relatedRef: 'IS-REQ-\u00000002',
      action: 'related',
    });
    expect(rel.status).toBe(400);
    const dup = await pm.post(`/api/triage/requests/${r.refCode}/transition`, {
      version,
      to: 'duplicate',
      duplicateOfRef: 'not a ref',
    });
    expect(dup.status).toBe(400);
  });

  it('a match decision moves both versions on, so a stale PM gets 409 instead of overwriting it', async () => {
    const a = await req();
    const b = await req();
    await prisma.requestRelation.create({
      data: { requestId: a.id, relatedId: b.id, method: 'ai', reason: 'Similar' },
    });
    const va = (await detail(a.refCode)).version;
    const vb = (await detail(b.refCode)).version;
    const first = await pm.post(`/api/triage/requests/${a.refCode}/relations`, {
      version: va,
      relatedRef: b.refCode,
      action: 'dismiss',
    });
    expect(first.status).toBe(200);
    const staleSameSide = await as(PM2).post(`/api/triage/requests/${a.refCode}/relations`, {
      version: va,
      relatedRef: b.refCode,
      action: 'related',
    });
    expect(staleSameSide.status).toBe(409);
    const staleOtherSide = await as(PM2).post(`/api/triage/requests/${b.refCode}/relations`, {
      version: vb,
      relatedRef: a.refCode,
      action: 'related',
    });
    expect(staleOtherSide.status).toBe(409);
    expect((await detail(a.refCode)).related).toMatchObject([{ relation: 'dismissed' }]);
  });

  it(
    'two PMs marking each other a duplicate at the same time never both succeed',
    { timeout: 30_000 },
    async () => {
      for (let round = 0; round < 4; round += 1) {
        const a = await req();
        const b = await req();
        const [va, vb] = [(await detail(a.refCode)).version, (await detail(b.refCode)).version];
        const results = await Promise.all([
          pm.post(`/api/triage/requests/${a.refCode}/transition`, {
            version: va,
            to: 'duplicate',
            duplicateOfRef: b.refCode,
          }),
          as(PM2).post(`/api/triage/requests/${b.refCode}/transition`, {
            version: vb,
            to: 'duplicate',
            duplicateOfRef: a.refCode,
          }),
        ]);
        const statuses = results.map((r) => r.status).sort();
        expect(statuses).not.toEqual([200, 200]);
        for (const r of results) expect([200, 400, 409]).toContain(r.status);
        const dupes = await prisma.request.count({
          where: { id: { in: [a.id, b.id] }, status: 'duplicate' },
        });
        expect(dupes).toBeLessThanOrEqual(1);
      }
    },
  );

  it('editing business units or regions to an empty list is refused', async () => {
    const r = await req();
    const { version } = await detail(r.refCode);
    const res = await pm.patch(`/api/triage/requests/${r.refCode}`, { version, businessUnitIds: [] });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Choose at least one business unit.');
  });
});
