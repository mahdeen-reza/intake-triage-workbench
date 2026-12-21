/**
 * Phase 2 exit gate: an Employee never receives a private, PM-only or unpublished record.
 * Strategy: plant unique marker strings in every private / PM-only place, then assert that no employee
 * response contains any of them, and that every projection returns exactly its allowlisted keys.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, pick, prodApp, seedReference, SSO } from './helpers';

const prisma = createTestPrisma();
let app: Express;

const A = 'alex.requester@example.com';
const B = 'blair.colleague@example.com';
const PM = 'pat.pm@example.com';

// Markers: none of these may ever appear in a response to an employee who is not entitled to them.
const SECRET = {
  privateProblem: 'MARKER-PRIVATE-PROBLEM agents in a named region miss their targets',
  unpublishedTitle: 'MARKER-UNPUBLISHED-TITLE quote approvals',
  unpublishedProblem: 'MARKER-UNPUBLISHED-PROBLEM renewal quotes stall',
  detail: 'MARKER-DETAIL-CURRENT-STATE spreadsheet',
  internalComment: 'MARKER-INTERNAL-COMMENT PM only note',
  decisionReason: 'MARKER-DECISION-REASON',
  legacyPayload: 'MARKER-LEGACY-PAYLOAD',
  aiInsight: 'MARKER-AI-INSIGHT',
  privateOutcome: 'MARKER-PRIVATE-OUTCOME zebrawood',
  privateBenefit: 'MARKER-PRIVATE-BENEFIT quokkaberry',
};

const BOARD_KEYS = [
  'refCode',
  'title',
  'type',
  'functionLabel',
  'businessUnits',
  'regions',
  'timing',
  'status',
  'plannedQuarter',
  'ticketKeys',
  'publicSummary',
  'problem',
  'desiredOutcome',
  'expectedBenefit',
  'requesterDepartment',
  'voteCount',
  'duplicateVoteCount',
  'viewerHasVoted',
  'releasedOn',
  'publicReason',
  'mergedInto',
].sort();
const OWNER_KEYS = [
  'refCode',
  'title',
  'type',
  'existingWorkRef',
  'existingWorkUnknown',
  'businessUnits',
  'regions',
  'department',
  'problem',
  'desiredOutcome',
  'expectedBenefit',
  'privateFields',
  'functionLabel',
  'timing',
  'timingReason',
  'status',
  'isPublished',
  'publicSummary',
  'voteCount',
  'submittedAt',
  'updatedAt',
  'openQuestion',
  'decisionReason',
  'plannedQuarter',
  'releasedOn',
  'history',
].sort();

let refs: {
  publishedPrivate: string;
  unpublished: string;
  publishedOpen: string;
  deleted: string;
  legacy: string;
  privateOutcomeBenefit: string;
};

function expectNoSecrets(body: unknown, allowed: string[] = []) {
  const json = JSON.stringify(body);
  for (const [name, marker] of Object.entries(SECRET)) {
    if (allowed.includes(name)) continue;
    expect(json, `response leaked ${name}`).not.toContain(marker);
  }
}

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  app = prodApp(prisma);
  const a = await makeUser(prisma, A, 'employee', 'Sales');
  await makeUser(prisma, B);
  const pm = await makeUser(prisma, PM, 'pm');
  const support = await pick(prisma, 'function', 'Support');
  const midMarket = await pick(prisma, 'business_unit', 'Mid-Market');
  const emea = await pick(prisma, 'region', 'EMEA');

  const directSales = await pick(prisma, 'department', 'Direct Sales');
  const base = {
    type: 'new' as const,
    businessUnitIds: [midMarket],
    regionIds: [emea],
    departmentId: directSales,
    desiredOutcome: 'Agents see the flag on every contact with the merchant.',
    expectedBenefit: 'Fewer escalations and less fraud risk for merchants.',
    functionId: support,
    timingKind: 'none' as const,
    requesterId: a.id,
    submittedAt: new Date(),
    status: 'in_triage' as const,
  };

  const publishedPrivate = await prisma.request.create({
    data: {
      ...base,
      title: 'Published idea with a private problem',
      problem: SECRET.privateProblem,
      privateFields: ['problem'],
      isPublished: true,
      publicSummary: 'A public summary anyone can read.',
      decisionReason: SECRET.decisionReason,
      assignedPmId: pm.id,
      details: { create: { currentState: SECRET.detail } },
      comments: { create: { authorId: pm.id, body: SECRET.internalComment, visibility: 'internal' } },
      insights: {
        create: {
          kind: 'summary',
          payload: { text: SECRET.aiInsight },
          model: 'x',
          promptVersion: '1',
          inputHash: 'h',
        },
      },
    },
  });
  const unpublished = await prisma.request.create({
    data: { ...base, title: SECRET.unpublishedTitle, problem: SECRET.unpublishedProblem },
  });
  const publishedOpen = await prisma.request.create({
    data: {
      ...base,
      title: 'Published idea, nothing private',
      problem: 'Visible problem statement that everyone may read on the board.',
      isPublished: true,
      publicSummary: 'Another public summary.',
    },
  });
  const deleted = await prisma.request.create({
    data: {
      ...base,
      title: 'Deleted',
      problem: 'gone',
      isPublished: true,
      publicSummary: 's',
      deletedAt: new Date(),
    },
  });
  const legacy = await prisma.request.create({
    data: {
      ...base,
      title: null,
      problem: 'Legacy objective',
      source: 'legacy',
      legacyId: 'LEG-9001',
      legacyPayload: { note: SECRET.legacyPayload },
      status: 'approved',
    },
  });
  const privateOutcomeBenefit = await prisma.request.create({
    data: {
      ...base,
      title: 'Published idea with a private outcome and benefit',
      problem: 'Public problem statement about invoice reconciliation taking too long.',
      desiredOutcome: SECRET.privateOutcome,
      expectedBenefit: SECRET.privateBenefit,
      privateFields: ['desired_outcome', 'expected_benefit'],
      isPublished: true,
      publicSummary: 'Third public summary.',
    },
  });
  await prisma.vote.create({ data: { requestId: publishedOpen.id, userId: a.id } });
  refs = {
    publishedPrivate: publishedPrivate.refCode,
    unpublished: unpublished.refCode,
    publishedOpen: publishedOpen.refCode,
    deleted: deleted.refCode,
    legacy: legacy.refCode,
    privateOutcomeBenefit: privateOutcomeBenefit.refCode,
  };
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('idea board (any employee)', () => {
  it('returns only published, non-deleted requests in the exact board allowlist', async () => {
    const res = await request(app).get('/api/board').set(SSO, B);
    expect(res.status).toBe(200);
    const refsOnBoard = res.body.ideas.map((i: { refCode: string }) => i.refCode).sort();
    expect(refsOnBoard).toEqual(
      [refs.publishedOpen, refs.publishedPrivate, refs.privateOutcomeBenefit].sort(),
    );
    for (const idea of res.body.ideas) expect(Object.keys(idea).sort()).toEqual(BOARD_KEYS);
    expectNoSecrets(res.body);
  });

  it('decisionReason never appears in any board, search or idea payload', async () => {
    const closed = await prisma.request.update({
      where: { refCode: refs.publishedPrivate },
      data: {
        status: 'rejected',
        decisionReason: SECRET.decisionReason,
        publicReason: 'Public reason text.',
      },
    });
    try {
      const board = await request(app).get('/api/board').query({ closed: 'true' }).set(SSO, B);
      const search = await request(app)
        .get('/api/search/ideas')
        .query({ q: 'published idea private problem' })
        .set(SSO, B);
      const one = await request(app).get(`/api/ideas/${closed.refCode}`).set(SSO, B);
      expect(board.body.ideas.map((i: { refCode: string }) => i.refCode)).toContain(closed.refCode);
      expect(search.body.ideas.map((i: { refCode: string }) => i.refCode)).toContain(closed.refCode);
      expect(one.body.idea.publicReason).toBe('Public reason text.');
      for (const res of [board, search, one]) expectNoSecrets(res.body);
    } finally {
      await prisma.request.update({
        where: { id: closed.id },
        data: { status: 'in_triage', decisionReason: SECRET.decisionReason, publicReason: null },
      });
    }
  });

  it('blanks private answers, even for the submitter', async () => {
    const res = await request(app).get('/api/board').set(SSO, A);
    const idea = res.body.ideas.find((i: { refCode: string }) => i.refCode === refs.publishedPrivate);
    expect(idea.problem).toBeNull();
    expect(idea.desiredOutcome).toBe('Agents see the flag on every contact with the merchant.');
    expectNoSecrets(res.body);
  });

  it("shows vote counts and the viewer's own vote only", async () => {
    const asA = await request(app).get('/api/board').set(SSO, A);
    const asB = await request(app).get('/api/board').set(SSO, B);
    const find = (body: { ideas: Array<{ refCode: string }> }) =>
      body.ideas.find((i) => i.refCode === refs.publishedOpen);
    expect(find(asA.body)).toMatchObject({ voteCount: 1, viewerHasVoted: true });
    expect(find(asB.body)).toMatchObject({ voteCount: 1, viewerHasVoted: false });
  });

  it('shows the department given on the request, never the requester name or email', async () => {
    const res = await request(app).get('/api/board').set(SSO, B);
    expect(res.body.ideas[0].requesterDepartment).toBe('Direct Sales');
    expect(JSON.stringify(res.body)).not.toContain(A);
  });
});

describe('private desired outcome and expected benefit', () => {
  it('are blanked for other employees on the board and the single view', async () => {
    const board = await request(app).get('/api/board').set(SSO, B);
    const idea = board.body.ideas.find((i: { refCode: string }) => i.refCode === refs.privateOutcomeBenefit);
    expect(idea).toMatchObject({ desiredOutcome: null, expectedBenefit: null });
    expect(idea.problem).toContain('invoice reconciliation');
    expectNoSecrets(board.body);

    const one = await request(app).get(`/api/requests/${refs.privateOutcomeBenefit}`).set(SSO, B);
    expect(one.body.request).toMatchObject({ desiredOutcome: null, expectedBenefit: null });
    expectNoSecrets(one.body);
  });

  it('stay visible to the submitter in their own view', async () => {
    const res = await request(app).get(`/api/requests/${refs.privateOutcomeBenefit}`).set(SSO, A);
    expect(res.body.request).toMatchObject({
      desiredOutcome: SECRET.privateOutcome,
      expectedBenefit: SECRET.privateBenefit,
    });
  });
});

describe('employee search index (public_search_tsv)', () => {
  const matches = async (ref: string, column: 'public_search_tsv' | 'search_tsv', word: string) => {
    const rows = await prisma.$queryRawUnsafe<Array<{ hit: boolean }>>(
      `SELECT ${column} @@ plainto_tsquery('english', $2) AS hit FROM requests WHERE ref_code = $1`,
      ref,
      word,
    );
    return rows[0]?.hit;
  };

  it('never indexes private answers, and follows changes to private_fields', async () => {
    const ref = refs.privateOutcomeBenefit;
    expect(await matches(ref, 'public_search_tsv', 'zebrawood')).toBe(false);
    expect(await matches(ref, 'public_search_tsv', 'quokkaberry')).toBe(false);
    expect(await matches(ref, 'public_search_tsv', 'reconciliation')).toBe(true);
    // The PM index covers everything.
    expect(await matches(ref, 'search_tsv', 'zebrawood')).toBe(true);

    await prisma.request.update({ where: { refCode: ref }, data: { privateFields: ['problem'] } });
    expect(await matches(ref, 'public_search_tsv', 'zebrawood')).toBe(true);
    expect(await matches(ref, 'public_search_tsv', 'reconciliation')).toBe(false);
    await prisma.request.update({
      where: { refCode: ref },
      data: { privateFields: ['desired_outcome', 'expected_benefit'] },
    });
  });
});

describe('single request', () => {
  it('another employee gets the board projection of a published request, without private answers', async () => {
    const res = await request(app).get(`/api/requests/${refs.publishedPrivate}`).set(SSO, B);
    expect(res.status).toBe(200);
    expect(res.body.view).toBe('board');
    expect(Object.keys(res.body.request).sort()).toEqual(BOARD_KEYS);
    expectNoSecrets(res.body);
  });

  it('another employee gets 404 for unpublished, deleted, legacy and unknown requests', async () => {
    for (const ref of [refs.unpublished, refs.deleted, refs.legacy, 'IS-REQ-9999', 'not-a-ref']) {
      const res = await request(app).get(`/api/requests/${ref}`).set(SSO, B);
      expect(res.status, ref).toBe(404);
      expectNoSecrets(res.body);
    }
  });

  it('the submitter sees their own private answers but no PM-only fields', async () => {
    const res = await request(app).get(`/api/requests/${refs.publishedPrivate}`).set(SSO, A);
    expect(res.status).toBe(200);
    expect(res.body.view).toBe('owner');
    expect(Object.keys(res.body.request).sort()).toEqual(OWNER_KEYS);
    expect(res.body.request.problem).toBe(SECRET.privateProblem);
    expectNoSecrets(res.body, ['privateProblem']);
  });

  it('the submitter can open their own unpublished request', async () => {
    const res = await request(app).get(`/api/requests/${refs.unpublished}`).set(SSO, A);
    expect(res.status).toBe(200);
    expect(res.body.view).toBe('owner');
    expectNoSecrets(res.body, ['unpublishedTitle', 'unpublishedProblem']);
  });

  it('a PM gets the PM view of any request', async () => {
    const res = await request(app).get(`/api/requests/${refs.unpublished}`).set(SSO, PM);
    expect(res.status).toBe(200);
    expect(res.body.view).toBe('pm');
    expect(res.body.request.requesterEmail).toBe(A);
  });
});

describe('owner view: decisions and questions', () => {
  it('shows the rejection reason and the open question, never internal notes', async () => {
    const a = await prisma.user.findUniqueOrThrow({ where: { email: A } });
    const pm = await prisma.user.findUniqueOrThrow({ where: { email: PM } });
    const support = await pick(prisma, 'function', 'Support');
    const common = {
      type: 'new' as const,
      timingKind: 'none' as const,
      requesterId: a.id,
      functionId: support,
      problem: 'A problem statement that is long enough for the owner view test.',
    };
    const rejected = await prisma.request.create({
      data: {
        ...common,
        title: 'Rejected one',
        status: 'rejected',
        decisionReason: 'Out of IS scope: owned by Finance.',
      },
    });
    const asking = await prisma.request.create({
      data: {
        ...common,
        title: 'Needs info one',
        status: 'needs_info',
        decisionReason: SECRET.decisionReason,
        comments: {
          create: [
            {
              authorId: pm.id,
              body: 'Which regions does this affect?',
              visibility: 'requester',
              createdAt: new Date(Date.now() - 1000),
            },
            { authorId: pm.id, body: SECRET.internalComment, visibility: 'internal' },
          ],
        },
      },
    });
    const r1 = await request(app).get(`/api/requests/${rejected.refCode}`).set(SSO, A);
    expect(r1.body.request).toMatchObject({
      decisionReason: 'Out of IS scope: owned by Finance.',
      openQuestion: null,
    });
    const r2 = await request(app).get(`/api/requests/${asking.refCode}`).set(SSO, A);
    expect(r2.body.request).toMatchObject({
      openQuestion: 'Which regions does this affect?',
      decisionReason: null,
    });
    const mine = await request(app).get('/api/requests/mine').set(SSO, A);
    expectNoSecrets(mine.body, [
      'privateProblem',
      'unpublishedTitle',
      'unpublishedProblem',
      'privateOutcome',
      'privateBenefit',
    ]);
    await prisma.request.deleteMany({ where: { id: { in: [rejected.id, asking.id] } } });
  });
});

describe('my requests', () => {
  it("lists only the signed-in user's requests", async () => {
    const asB = await request(app).get('/api/requests/mine').set(SSO, B);
    expect(asB.status).toBe(200);
    expect(asB.body.requests).toEqual([]);

    const asA = await request(app).get('/api/requests/mine').set(SSO, A);
    expect(asA.body.requests).toHaveLength(5); // deleted one excluded
    for (const r of asA.body.requests) expect(Object.keys(r).sort()).toEqual(OWNER_KEYS);
    expectNoSecrets(asA.body, [
      'privateProblem',
      'unpublishedTitle',
      'unpublishedProblem',
      'privateOutcome',
      'privateBenefit',
    ]);
  });

  it('My requests history has only `at`/`kind`/`status` keys and shows cancelled with its reason', async () => {
    const a = await prisma.user.findUniqueOrThrow({ where: { email: A } });
    const pm = await prisma.user.findUniqueOrThrow({ where: { email: PM } });
    const support = await pick(prisma, 'function', 'Support');
    const cancelled = await prisma.request.create({
      data: {
        title: 'Cancelled one',
        type: 'new',
        timingKind: 'none',
        requesterId: a.id,
        functionId: support,
        problem: 'A problem statement that is long enough for the history test.',
        status: 'cancelled',
        decisionReason: 'Cancelled: no longer needed.',
        submittedAt: new Date(Date.now() - 5000),
        statusEvents: {
          create: [
            {
              toStatus: 'submitted',
              actor: { connect: { id: a.id } },
              createdAt: new Date(Date.now() - 4000),
            },
            {
              toStatus: 'cancelled',
              actor: { connect: { id: pm.id } },
              reason: SECRET.internalComment,
              createdAt: new Date(Date.now() - 1000),
            },
          ],
        },
      },
    });
    try {
      const res = await request(app).get('/api/requests/mine').set(SSO, A);
      const mine = res.body.requests.find((r: { refCode: string }) => r.refCode === cancelled.refCode);
      expect(mine.decisionReason).toBe('Cancelled: no longer needed.');
      expect(mine.history.map((h: { status: string }) => h.status)).toEqual(['submitted', 'cancelled']);
      for (const h of mine.history) expect(Object.keys(h).sort()).toEqual(['at', 'kind', 'status']);
      expect(JSON.stringify(res.body)).not.toContain(SECRET.internalComment);
    } finally {
      await prisma.request.delete({ where: { id: cancelled.id } });
    }
  });
});

describe('PM-only and admin-only endpoints', () => {
  it('employees get 403 on the triage list and the legacy import', async () => {
    const triage = await request(app).get('/api/triage/requests').set(SSO, B);
    expect(triage.status).toBe(403);
    expectNoSecrets(triage.body);
    for (const mode of ['dry-run', 'commit']) {
      const res = await request(app).post(`/api/admin/import/legacy/${mode}`).set(SSO, B).send([]);
      expect(res.status).toBe(403);
    }
  });

  it('PMs see every non-deleted request on the triage list, including legacy', async () => {
    const res = await request(app).get('/api/triage/requests').set(SSO, PM);
    expect(res.status).toBe(200);
    const refsListed = res.body.cards.map((c: { refCode: string }) => c.refCode).sort();
    expect(refsListed).toEqual(
      [
        refs.publishedPrivate,
        refs.unpublished,
        refs.publishedOpen,
        refs.legacy,
        refs.privateOutcomeBenefit,
      ].sort(),
    );
    // Cards never carry the raw legacy payload or AI output.
    expect(JSON.stringify(res.body)).not.toContain(SECRET.legacyPayload);
    expect(JSON.stringify(res.body)).not.toContain(SECRET.aiInsight);
  });

  it('PMs cannot run the admin import', async () => {
    const res = await request(app).post('/api/admin/import/legacy/dry-run').set(SSO, PM).send([]);
    expect(res.status).toBe(403);
  });

  it('unauthenticated callers get 401 everywhere', async () => {
    for (const p of [
      '/api/board',
      '/api/requests/mine',
      `/api/requests/${refs.publishedOpen}`,
      '/api/triage/requests',
    ]) {
      expect((await request(app).get(p)).status, p).toBe(401);
    }
  });
});
