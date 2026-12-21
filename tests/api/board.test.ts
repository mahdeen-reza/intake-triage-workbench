/**
 * Phase 4 exit gate: two users vote on one idea, the count is 2; removing a vote makes it 1; private answers
 * are absent. Plus vote rules (published only, once per person, audited removal, never a status change),
 * board filters and search, duplicate counts, the vote rate limit and the requester department.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, pick, prodApp, seedReference, SSO } from './helpers';

const prisma = createTestPrisma();
const app = prodApp(prisma, {}, 10_000);
const ALEX = 'alex.board@example.com';
const BLAIR = 'blair.board@example.com';
const CASEY = 'casey.board@example.com';
const PM = 'pat.board@example.com';

const PRIVATE_PROBLEM = 'MARKER-PRIVATE-PROBLEM pangolinfeather never on the board';

type Ids = Record<
  | 'midMarket'
  | 'enterprise'
  | 'emea'
  | 'northAmerica'
  | 'support'
  | 'billing'
  | 'directSales'
  | 'is'
  | 'salesforce',
  string
>;
let ids: Ids;
let users: Record<'alex' | 'blair' | 'casey' | 'pm', string>;
let seq = 0;

const as = (email: string, target = app) => ({
  get: (p: string, query: Record<string, string> = {}) => request(target).get(p).query(query).set(SSO, email),
  vote: (ref: string) => request(target).post(`/api/ideas/${ref}/vote`).set(SSO, email),
  unvote: (ref: string) => request(target).delete(`/api/ideas/${ref}/vote`).set(SSO, email),
  post: (p: string, body?: object) => request(target).post(p).set(SSO, email).send(body),
});

/** A request straight in the database (PM actions such as publish arrive in phase 5). */
async function idea(data: Partial<Prisma.RequestUncheckedCreateInput> = {}) {
  seq += 1;
  return prisma.request.create({
    data: {
      title: `Idea number ${seq} about merchant payouts`,
      type: 'new',
      businessUnitIds: [ids.midMarket],
      regionIds: [ids.emea],
      problem: 'Merchants wait too long for payouts and call Support to ask where the money is.',
      desiredOutcome: 'Merchants see the payout status themselves.',
      expectedBenefit: 'Fewer payout calls to Support every week.',
      functionId: ids.support,
      timingKind: 'none',
      requesterId: users.alex,
      submittedAt: new Date(),
      status: 'in_triage',
      isPublished: true,
      publicSummary: `Public summary ${seq}.`,
      publishedAt: new Date(Date.UTC(2026, 11, 1, 0, seq)),
      ...data,
    },
    select: { id: true, refCode: true },
  });
}

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  users = {
    alex: (await makeUser(prisma, ALEX)).id,
    blair: (await makeUser(prisma, BLAIR)).id,
    casey: (await makeUser(prisma, CASEY)).id,
    pm: (await makeUser(prisma, PM, 'pm')).id,
  };
  ids = {
    midMarket: await pick(prisma, 'business_unit', 'Mid-Market'),
    enterprise: await pick(prisma, 'business_unit', 'Enterprise'),
    emea: await pick(prisma, 'region', 'EMEA'),
    northAmerica: await pick(prisma, 'region', 'NA'),
    support: await pick(prisma, 'function', 'Support'),
    billing: await pick(prisma, 'function', 'Billing'),
    directSales: await pick(prisma, 'department', 'Direct Sales'),
    is: await pick(prisma, 'department', 'IS'),
    salesforce: await pick(prisma, 'system', 'Salesforce'),
  };
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "requests", "votes", "audit_log" CASCADE');
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('voting (exit gate)', () => {
  it('two users vote: 2; one removes their vote: 1; private answers are absent everywhere', async () => {
    const { refCode } = await idea({ problem: PRIVATE_PROBLEM, privateFields: ['problem'] });

    const a = await as(ALEX).vote(refCode);
    expect(a.status).toBe(200);
    expect(a.body).toEqual({ refCode, voteCount: 1, viewerHasVoted: true });
    expect((await as(BLAIR).vote(refCode)).body).toEqual({ refCode, voteCount: 2, viewerHasVoted: true });

    const board = await as(CASEY).get('/api/board');
    expect(board.body.ideas).toMatchObject([{ refCode, voteCount: 2, viewerHasVoted: false, problem: null }]);
    expect((await as(BLAIR).get('/api/board')).body.ideas[0].viewerHasVoted).toBe(true);

    expect((await as(BLAIR).unvote(refCode)).body).toEqual({ refCode, voteCount: 1, viewerHasVoted: false });
    const one = await as(CASEY).get(`/api/ideas/${refCode}`);
    expect(one.body.idea).toMatchObject({ voteCount: 1, problem: null });

    const search = await as(CASEY).get('/api/search/ideas', { q: 'merchant payouts' });
    const searchBoard = await as(CASEY).get('/api/board', { q: 'merchant payouts' });
    for (const body of [board.body, one.body, search.body, searchBoard.body]) {
      expect(JSON.stringify(body)).not.toContain('pangolinfeather');
      expect(JSON.stringify(body)).not.toContain(ALEX);
    }
    expect(await prisma.vote.count()).toBe(1);
  });

  it('voting twice counts once; removing a vote you do not have changes nothing', async () => {
    const { refCode } = await idea();
    await as(ALEX).vote(refCode);
    expect((await as(ALEX).vote(refCode)).body.voteCount).toBe(1);
    expect((await as(BLAIR).unvote(refCode)).body).toMatchObject({ voteCount: 1, viewerHasVoted: false });
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it('removing a vote is audited with the voter; votes never change status or publishing', async () => {
    const { id, refCode } = await idea({ status: 'approved' });
    await as(BLAIR).vote(refCode);
    await as(BLAIR).unvote(refCode);
    expect(
      await prisma.auditLog.findMany({ select: { actorId: true, action: true, entityId: true } }),
    ).toEqual([{ actorId: users.blair, action: 'vote.remove', entityId: id }]);
    const after = await prisma.request.findUniqueOrThrow({ where: { id } });
    expect(after).toMatchObject({ status: 'approved', isPublished: true, voteCount: 0 });
    expect(await prisma.statusEvent.count({ where: { requestId: id } })).toBe(0);
  });

  it('only published ideas can be voted on; everything else is 404', async () => {
    const unpublished = await idea({ isPublished: false });
    const draft = await idea({ status: 'draft', isPublished: false, submittedAt: null });
    const deleted = await idea({ deletedAt: new Date() });
    for (const ref of [unpublished.refCode, draft.refCode, deleted.refCode, 'IS-REQ-999999', 'nonsense']) {
      expect((await as(ALEX).vote(ref)).status).toBe(404);
      expect((await as(ALEX).unvote(ref)).status).toBe(404);
    }
    expect(await prisma.vote.count()).toBe(0);
  });

  it('a vote stays when an idea is unpublished, and counts again if it is republished', async () => {
    const { id, refCode } = await idea();
    await as(ALEX).vote(refCode);
    await prisma.request.update({ where: { id }, data: { isPublished: false } });
    expect((await as(ALEX).get('/api/board')).body.ideas).toEqual([]);
    await prisma.request.update({ where: { id }, data: { isPublished: true } });
    expect((await as(ALEX).get(`/api/ideas/${refCode}`)).body.idea).toMatchObject({
      voteCount: 1,
      viewerHasVoted: true,
    });
  });

  it('refuses votes sent from another site (cross-site request forgery)', async () => {
    const { refCode } = await idea();
    const post = (headers: Record<string, string>) => {
      const r = request(app).post(`/api/ideas/${refCode}/vote`).set(SSO, ALEX);
      for (const [k, v] of Object.entries(headers)) r.set(k, v);
      return r;
    };
    expect((await post({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await post({ 'Sec-Fetch-Site': 'same-site' })).status).toBe(403);
    expect((await post({ Origin: 'https://evil.example' })).status).toBe(403);
    expect(await prisma.vote.count()).toBe(0);
    // Our own pages: same-origin fetch, or an older browser whose Origin is this host.
    expect((await post({ 'Sec-Fetch-Site': 'same-origin' })).status).toBe(200);
    const host = await post({ Origin: 'http://intake.example', Host: 'intake.example' });
    expect(host.status).toBe(200);
    // Reads are never blocked.
    const read = await request(app).get('/api/board').set(SSO, ALEX).set('Sec-Fetch-Site', 'cross-site');
    expect(read.status).toBe(200);
  });

  it('PMs vote like everyone else', async () => {
    const { refCode } = await idea();
    expect((await as(PM).vote(refCode)).body.voteCount).toBe(1);
  });

  it('limits vote changes per person per minute', async () => {
    const limited = prodApp(prisma, {}, 10_000, 2);
    const { refCode } = await idea();
    expect((await as(ALEX, limited).vote(refCode)).status).toBe(200);
    expect((await as(ALEX, limited).unvote(refCode)).status).toBe(200);
    const third = await as(ALEX, limited).vote(refCode);
    expect(third.status).toBe(429);
    expect(third.body.error).toMatch(/Too many vote changes/);
    // Another person has their own budget, and reading the board is not limited by votes.
    expect((await as(BLAIR, limited).vote(refCode)).status).toBe(200);
    expect((await as(ALEX, limited).get('/api/board')).status).toBe(200);
  });
});

describe('the idea board', () => {
  it('shows published ideas only, newest published first, never sorted by votes', async () => {
    const older = await idea({ publishedAt: new Date('2026-11-01T00:00:00Z') });
    const newer = await idea({ publishedAt: new Date('2026-12-01T00:00:00Z') });
    await idea({ isPublished: false });
    await as(ALEX).vote(older.refCode);
    await as(BLAIR).vote(older.refCode);
    const res = await as(CASEY).get('/api/board');
    expect(res.body.ideas.map((i: { refCode: string }) => i.refCode)).toEqual([newer.refCode, older.refCode]);
  });

  it('filters by type, Function (confirmed wins, or Not sure), business, region and timing', async () => {
    const plain = await idea();
    const scope = await idea({ type: 'scope_change', existingWorkUnknown: true });
    const confirmed = await idea({ functionId: ids.support, confirmedFunctionId: ids.billing });
    const notSure = await idea({ functionId: null });
    const northAmerica = await idea({ regionIds: [ids.northAmerica] });
    const enterprise = await idea({ businessUnitIds: [ids.enterprise] });
    const dated = await idea({
      timingKind: 'date',
      targetDate: new Date('2027-03-01'),
      timingReason: 'The launch starts on that day.',
    });
    const refs = async (query: Record<string, string>) =>
      ((await as(CASEY).get('/api/board', query)).body.ideas as Array<{ refCode: string }>)
        .map((i) => i.refCode)
        .sort();
    const sorted = (...r: Array<{ refCode: string }>) => r.map((x) => x.refCode).sort();

    expect(await refs({ type: 'scope_change' })).toEqual(sorted(scope));
    expect(await refs({ functionId: ids.billing })).toEqual(sorted(confirmed));
    expect(await refs({ functionId: ids.support })).not.toContain(confirmed.refCode);
    expect(await refs({ functionId: 'not_sure' })).toEqual(sorted(notSure));
    expect(await refs({ regionId: ids.northAmerica })).toEqual(sorted(northAmerica));
    expect(await refs({ businessUnitId: ids.enterprise })).toEqual(sorted(enterprise));
    expect(await refs({ businessUnitId: ids.midMarket })).not.toContain(enterprise.refCode);
    expect(await refs({ businessUnitId: ids.midMarket })).toHaveLength(6);
    expect(await refs({ timing: 'date' })).toEqual(sorted(dated));
    expect(await refs({ type: 'new', regionId: ids.northAmerica })).toEqual(sorted(northAmerica));
    expect(await refs({ type: '' })).toHaveLength(7); // empty = no filter
    expect(plain.refCode).toBeTruthy();

    expect((await as(CASEY).get('/api/board', { type: 'urgent' })).status).toBe(400);
    expect((await as(CASEY).get('/api/board', { regionId: 'not-a-uuid' })).status).toBe(400);
  });

  it('searches public text only; too-short searches are ignored', async () => {
    const hit = await idea({ title: 'Payout status page for merchants' });
    await idea({
      title: 'Something else entirely',
      problem: 'The wombatcrest secret is private.',
      privateFields: ['problem'],
    });
    const res = await as(CASEY).get('/api/board', { q: 'payout status' });
    expect(res.body.ideas.map((i: { refCode: string }) => i.refCode)).toContain(hit.refCode);
    expect((await as(CASEY).get('/api/board', { q: 'wombatcrest' })).body.ideas).toEqual([]);
    expect((await as(CASEY).get('/api/board', { q: 'pa' })).body.ideas).toHaveLength(2);
  });

  it('an original idea shows the votes of its confirmed duplicates; a published duplicate is a closed card', async () => {
    const original = await idea();
    const dupe = await idea({ isPublished: false });
    await as(ALEX).vote(original.refCode);
    await prisma.request.update({ where: { id: dupe.id }, data: { isPublished: true } });
    await as(ALEX).vote(dupe.refCode);
    await as(BLAIR).vote(dupe.refCode);
    await prisma.request.update({
      where: { id: dupe.id },
      data: { status: 'duplicate', duplicateOfId: original.id },
    });
    const open = await as(CASEY).get('/api/board');
    expect(open.body.ideas).toMatchObject([
      { refCode: original.refCode, voteCount: 1, duplicateVoteCount: 2 },
    ]);
    const closed = await as(CASEY).get('/api/board', { closed: 'true' });
    expect(closed.body.ideas.map((i: { refCode: string }) => i.refCode).sort()).toEqual(
      [original.refCode, dupe.refCode].sort(),
    );
    // A suggested (unconfirmed) duplicate does not count.
    await prisma.request.update({ where: { id: dupe.id }, data: { status: 'in_triage' } });
    expect((await as(CASEY).get(`/api/ideas/${original.refCode}`)).body.idea.duplicateVoteCount).toBe(0);
  });

  it('closed cards appear only with closed=true', async () => {
    const open = await idea();
    const rejected = await idea({ status: 'rejected' });
    const cancelled = await idea({ status: 'cancelled' });
    const refsOf = (r: { body: { ideas: Array<{ refCode: string }> } }) => r.body.ideas.map((i) => i.refCode);
    expect(refsOf(await as(CASEY).get('/api/board'))).toEqual([open.refCode]);
    expect(refsOf(await as(CASEY).get('/api/board', { closed: 'true' })).sort()).toEqual(
      [open.refCode, rejected.refCode, cancelled.refCode].sort(),
    );
    // Search-first and the idea view include closed published requests.
    expect((await as(CASEY).get(`/api/ideas/${rejected.refCode}`)).status).toBe(200);
  });

  it('board card carries releasedOn, publicReason only when rejected/cancelled, mergedInto for merged', async () => {
    const original = await idea({ title: 'Original published idea about payouts' });
    const delivered = await idea({
      status: 'delivered',
      releasedOn: new Date('2026-11-05T00:00:00Z'),
      publicReason: 'not shown on delivered',
    });
    const rejected = await idea({ status: 'rejected', publicReason: 'Out of scope for this year.' });
    const merged = await idea({ status: 'duplicate', duplicateOfId: original.id, publicReason: 'hidden' });
    const res = await as(CASEY).get('/api/board', { closed: 'true' });
    const by = (ref: string) => res.body.ideas.find((i: { refCode: string }) => i.refCode === ref);
    expect(by(delivered.refCode)).toMatchObject({
      releasedOn: '2026-11-05',
      publicReason: null,
      mergedInto: null,
    });
    expect(by(rejected.refCode)).toMatchObject({
      publicReason: 'Out of scope for this year.',
      releasedOn: null,
      mergedInto: null,
    });
    expect(by(merged.refCode)).toMatchObject({
      publicReason: null,
      mergedInto: { refCode: original.refCode, title: 'Original published idea about payouts' },
    });
  });

  it("merged card hides an unpublished original's title", async () => {
    const original = await idea({ isPublished: false, title: 'Secret unpublished original title' });
    const merged = await idea({ status: 'duplicate', duplicateOfId: original.id });
    const res = await as(CASEY).get('/api/board', { closed: 'true' });
    const card = res.body.ideas.find((i: { refCode: string }) => i.refCode === merged.refCode);
    expect(card.mergedInto).toEqual({ refCode: original.refCode, title: null });
    expect(JSON.stringify(res.body)).not.toContain('Secret unpublished original title');
  });

  it('closed requests refuse vote changes', async () => {
    const closed = await idea({ status: 'rejected' });
    await prisma.vote.create({ data: { requestId: closed.id, userId: users.blair } });
    for (const res of [await as(ALEX).vote(closed.refCode), await as(BLAIR).unvote(closed.refCode)]) {
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: 'Voting is closed on this request.' });
    }
    expect((await prisma.request.findUniqueOrThrow({ where: { id: closed.id } })).voteCount).toBe(1);
  });
});

describe('requester department', () => {
  async function submit(email: string, departmentId: string | undefined) {
    return as(email).post('/api/requests/submit', {
      title: 'Payout status for merchants in the app',
      type: 'new',
      businessUnitIds: [ids.midMarket],
      regionIds: [ids.emea],
      ...(departmentId !== undefined ? { departmentId } : {}),
      problem: 'Merchants wait too long for payouts and call Support to ask where the money is today.',
      desiredOutcome: 'Merchants see the payout status themselves.',
      expectedBenefit: 'Fewer payout calls to Support every single week.',
      functionId: ids.support,
      timingKind: 'none',
    });
  }

  it('offers the department list and prefills the last department used', async () => {
    const first = await as(BLAIR).get('/api/form-options');
    expect(first.body.departments).toHaveLength(27);
    expect(first.body.departments[0].label).toBe('Account Management');
    expect(first.body.defaults).toEqual({ departmentId: null });

    expect((await submit(BLAIR, ids.is)).status).toBe(201);
    expect((await as(BLAIR).get('/api/form-options')).body.defaults).toEqual({ departmentId: ids.is });
    // The latest request wins, even when an older one was changed later (e.g. by a PM).
    const older = await prisma.request.findFirstOrThrow({ where: { requester: { email: BLAIR } } });
    expect((await submit(BLAIR, ids.directSales)).status).toBe(201);
    await prisma.request.update({ where: { id: older.id }, data: { status: 'in_triage' } });
    expect((await as(BLAIR).get('/api/form-options')).body.defaults).toEqual({
      departmentId: ids.directSales,
    });
    // Someone else's choice is never their default.
    expect((await as(CASEY).get('/api/form-options')).body.defaults).toEqual({ departmentId: null });
  });

  it('is optional, stored on the request and its snapshot, and shown on the board (else Unknown)', async () => {
    const withDept = await submit(ALEX, ids.directSales);
    const without = await submit(BLAIR, undefined);
    const blank = await submit(CASEY, '');
    expect([withDept.status, without.status, blank.status]).toEqual([201, 201, 201]);

    const original = await prisma.requestOriginal.findFirstOrThrow({
      where: { request: { refCode: withDept.body.refCode } },
    });
    expect(original.answers).toMatchObject({ department: 'Direct Sales', department_id: ids.directSales });

    await prisma.request.updateMany({ data: { isPublished: true, publicSummary: 'Summary.' } });
    const board = await as(PM).get('/api/board');
    const dept = (ref: string) =>
      board.body.ideas.find((i: { refCode: string }) => i.refCode === ref).requesterDepartment;
    expect(dept(withDept.body.refCode)).toBe('Direct Sales');
    expect(dept(without.body.refCode)).toBe('Unknown');
    expect(dept(blank.body.refCode)).toBe('Unknown');

    const mine = await as(ALEX).get('/api/requests/mine');
    expect(mine.body.requests[0].department).toBe('Direct Sales');
  });

  it('rejects ids from another list and retired departments', async () => {
    const wrongList = await submit(ALEX, ids.salesforce);
    expect(wrongList.status).toBe(400);
    expect(wrongList.body.issues).toEqual([
      { path: 'departmentId', message: 'This option is no longer available. Choose another.' },
    ]);
    await prisma.picklistItem.update({ where: { id: ids.is }, data: { isActive: false } });
    try {
      expect((await submit(ALEX, ids.is)).status).toBe(400);
      expect((await as(ALEX).post('/api/requests', { departmentId: ids.is })).status).toBe(400);
    } finally {
      await prisma.picklistItem.update({ where: { id: ids.is }, data: { isActive: true } });
    }
  });
});
