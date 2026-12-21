/**
 * Phase 3 exit gate: a new request lands as Submitted with its original snapshot.
 * Plus drafts (owner only), validation through the shared schema, picklist checks, search-first and the
 * public idea view.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, pick, prodApp, seedReference, SSO } from './helpers';
import { nextCutoff } from '../../src/server/submit/options';

const prisma = createTestPrisma();
const app = prodApp(prisma, {}, 10_000);
const ALEX = 'alex.submitter@example.com';
const BLAIR = 'blair.other@example.com';
const PM = 'pat.pm@example.com';

let ids: Record<string, string>;

async function validBody(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Flag compromised merchant accounts in Salesforce',
    type: 'new',
    existingWorkRef: '',
    existingWorkUnknown: false,
    businessUnitIds: [ids.midMarket],
    regionIds: [ids.emea],
    problem: 'Support learns about compromised merchant accounts through chat, so agents miss them later.',
    desiredOutcome: 'Every agent sees a clear security flag on the account.',
    expectedBenefit: 'Lower payout fraud risk and fewer escalations to Security.',
    privateFields: ['expected_benefit'],
    functionId: ids.support,
    timingKind: 'date',
    targetCycleId: '',
    targetDate: '2027-03-01',
    timingReason: 'The EMEA Payments launch starts on 1 March 2027.',
    details: {
      currentState: 'Agents search chat for the merchant name.',
      systemIds: [ids.salesforce],
      sponsorEmail: 'Dana.Director@example.com',
      teams: [{ team: 'Support EMEA', role: ids.teamRoleLabel, informed: true }],
      impacts: [
        { value: 120, unit: ids.impactUnitLabel, period: 'per month', assumption: 'Two escalations a day' },
      ],
      metrics: [
        {
          metric: 'Escalations to Security',
          baseline: '40/month',
          target: '10/month',
          targetDate: '2027-06-30',
        },
      ],
    },
    ...overrides,
  };
}

const as = (email: string) => ({
  get: (p: string) => request(app).get(p).set(SSO, email),
  post: (p: string, body?: object) => request(app).post(p).set(SSO, email).send(body),
  put: (p: string, body?: object) => request(app).put(p).set(SSO, email).send(body),
  del: (p: string) => request(app).delete(p).set(SSO, email),
});

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  await makeUser(prisma, ALEX, 'employee', 'Support');
  await makeUser(prisma, BLAIR);
  await makeUser(prisma, PM, 'pm');
  const teamRole = await prisma.picklistItem.findFirstOrThrow({ where: { list: 'team_role' } });
  const impactUnit = await prisma.picklistItem.findFirstOrThrow({ where: { list: 'impact_unit' } });
  ids = {
    midMarket: await pick(prisma, 'business_unit', 'Mid-Market'),
    emea: await pick(prisma, 'region', 'EMEA'),
    support: await pick(prisma, 'function', 'Support'),
    salesforce: await pick(prisma, 'system', 'Salesforce'),
    openCycle: (await prisma.planningCycle.findUniqueOrThrow({ where: { label: 'FY28 Q1' } })).id,
    closedCycle: (await prisma.planningCycle.findUniqueOrThrow({ where: { label: 'FY27 Q4' } })).id,
    teamRoleLabel: teamRole.label,
    impactUnitLabel: impactUnit.label,
  };
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "requests" CASCADE');
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('form options and cutoff', () => {
  it('lists active picklists, the 17 Functions with definitions, and open quarters only', async () => {
    const res = await as(BLAIR).get('/api/form-options');
    expect(res.status).toBe(200);
    expect(res.body.functions).toHaveLength(17);
    expect(res.body.functions[0]).toMatchObject({ label: 'Acquisition', definition: expect.any(String) });
    expect(res.body.functions[0].examples).toHaveLength(2);
    expect(res.body.functions.map((f: { label: string }) => f.label)).not.toContain('Not sure');
    expect(res.body.cycles.map((c: { label: string }) => c.label)).toEqual(['FY28 Q1']);
    expect(res.body.businessUnits.length).toBeGreaterThan(0);
  });

  it('drops deactivated picklist items from the form', async () => {
    await prisma.picklistItem.update({ where: { id: ids.salesforce }, data: { isActive: false } });
    const res = await as(BLAIR).get('/api/form-options');
    expect(res.body.systems.map((s: { id: string }) => s.id)).not.toContain(ids.salesforce);
    await prisma.picklistItem.update({ where: { id: ids.salesforce }, data: { isActive: true } });
  });

  it('the cutoff banner shows the next cutoff that has not passed', async () => {
    expect(await nextCutoff(prisma, new Date('2026-12-08T12:00:00Z'))).toEqual({
      label: 'FY28 Q1',
      cutoffDate: '2027-03-12',
    });
    expect(await nextCutoff(prisma, new Date('2027-03-12T23:00:00Z'))).toMatchObject({ label: 'FY28 Q1' });
    expect(await nextCutoff(prisma, new Date('2027-03-13T00:00:00Z'))).toBeNull();
    const res = await as(BLAIR).get('/api/planning/cutoff');
    expect(res.status).toBe(200);
  });
});

describe('submit (exit gate)', () => {
  it('a new request lands as Submitted with its original snapshot and a status event', async () => {
    const res = await as(ALEX).post('/api/requests/submit', await validBody());
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ refCode: expect.stringMatching(/^IS-REQ-\d{4}$/), status: 'submitted' });

    const r = await prisma.request.findUniqueOrThrow({
      where: { refCode: res.body.refCode },
      include: {
        original: true,
        statusEvents: true,
        details: true,
        teams: true,
        impacts: true,
        metrics: true,
        requester: true,
      },
    });
    expect(r).toMatchObject({
      status: 'submitted',
      source: 'portal',
      isPublished: false,
      title: 'Flag compromised merchant accounts in Salesforce',
      privateFields: ['expected_benefit'],
      timingKind: 'date',
      timingReason: 'The EMEA Payments launch starts on 1 March 2027.',
      functionId: ids.support,
    });
    expect(r.requester.email).toBe(ALEX);
    expect(r.submittedAt).toBeInstanceOf(Date);
    expect(r.targetDate?.toISOString().slice(0, 10)).toBe('2027-03-01');
    expect(r.details).toMatchObject({
      currentState: 'Agents search chat for the merchant name.',
      sponsorEmail: 'dana.director@example.com',
    });
    expect(r.teams).toHaveLength(1);
    expect(r.impacts).toHaveLength(1);
    expect(r.metrics).toHaveLength(1);
    expect(r.statusEvents).toMatchObject([
      { fromStatus: 'draft', toStatus: 'submitted', actorId: r.requesterId },
    ]);

    // The snapshot holds the answers as submitted, with labels so it stays readable if picklists change.
    expect(r.original?.answers).toMatchObject({
      schema_version: 2,
      title: 'Flag compromised merchant accounts in Salesforce',
      type: 'new',
      business_units: ['Mid-Market'],
      regions: ['EMEA'],
      function: 'Support',
      timing_kind: 'date',
      target_date: '2027-03-01',
      private_fields: ['expected_benefit'],
      details: { systems: ['Salesforce'], teams: [{ team: 'Support EMEA' }] },
    });
  });

  it('shows up in My requests and on the PM triage list, never on the board until published', async () => {
    const { body } = await as(ALEX).post('/api/requests/submit', await validBody());
    const mine = await as(ALEX).get('/api/requests/mine');
    expect(mine.body.requests).toMatchObject([
      {
        refCode: body.refCode,
        status: 'submitted',
        expectedBenefit: expect.stringContaining('payout fraud'),
      },
    ]);
    const triage = await as(PM).get('/api/triage/requests');
    expect(triage.body.cards.map((c: { refCode: string }) => c.refCode)).toContain(body.refCode);
    expect((await as(BLAIR).get('/api/board')).body.ideas).toEqual([]);
    expect((await as(BLAIR).get(`/api/requests/${body.refCode}`)).status).toBe(404);
  });

  it('"Not sure" Function is stored as null and shows as a gap for PMs', async () => {
    const { body } = await as(ALEX).post('/api/requests/submit', await validBody({ functionId: null }));
    const r = await prisma.request.findUniqueOrThrow({
      where: { refCode: body.refCode },
      include: { original: true },
    });
    expect(r.functionId).toBeNull();
    expect(r.original?.answers).toMatchObject({ function: 'Not sure', function_id: null });
    const triage = await as(PM).get('/api/triage/requests');
    expect(triage.body.cards[0]).toMatchObject({ functionLabel: 'Not sure', gaps: ['function_not_sure'] });
  });

  it('keeps only the answers the chosen type and timing use', async () => {
    const { body } = await as(ALEX).post(
      '/api/requests/submit',
      await validBody({
        existingWorkRef: 'ABC-123', // ignored: type is new
        timingKind: 'quarter',
        targetCycleId: ids.openCycle,
        targetDate: '2027-03-01', // ignored: timing is quarter
        timingReason: '',
      }),
    );
    const r = await prisma.request.findUniqueOrThrow({ where: { refCode: body.refCode } });
    expect(r).toMatchObject({
      existingWorkRef: null,
      timingKind: 'quarter',
      targetCycleId: ids.openCycle,
      targetDate: null,
      timingReason: null,
    });

    const scope = await as(ALEX).post(
      '/api/requests/submit',
      await validBody({ type: 'scope_change', existingWorkRef: body.refCode, timingKind: 'unknown' }),
    );
    expect(scope.status).toBe(201);
    const s = await prisma.request.findUniqueOrThrow({ where: { refCode: scope.body.refCode } });
    expect(s).toMatchObject({
      type: 'scope_change',
      existingWorkRef: body.refCode,
      existingWorkUnknown: false,
      timingKind: 'unknown',
    });
  });

  it('rejects invalid answers with field-level issues and writes nothing', async () => {
    const res = await as(ALEX).post(
      '/api/requests/submit',
      await validBody({ title: 'Short', problem: 'Time saving', businessUnitIds: [], timingReason: 'Soon' }),
    );
    expect(res.status).toBe(400);
    const paths = res.body.issues.map((i: { path: string }) => i.path).sort();
    expect(paths).toEqual(['businessUnitIds', 'problem', 'timingReason', 'title']);
    expect(await prisma.request.count()).toBe(0);
  });

  it('rejects picklist ids from the wrong list, inactive items and closed quarters', async () => {
    const wrongList = await as(ALEX).post(
      '/api/requests/submit',
      await validBody({ businessUnitIds: [ids.emea] }),
    );
    expect(wrongList.status).toBe(400);
    expect(wrongList.body.issues).toEqual([{ path: 'businessUnitIds.0', message: expect.any(String) }]);

    const closed = await as(ALEX).post(
      '/api/requests/submit',
      await validBody({ timingKind: 'quarter', targetCycleId: ids.closedCycle }),
    );
    expect(closed.body.issues).toEqual([{ path: 'targetCycleId', message: expect.any(String) }]);

    const badRole = await as(ALEX).post(
      '/api/requests/submit',
      await validBody({ details: { teams: [{ team: 'Ops', role: 'Overlord', informed: false }] } }),
    );
    expect(badRole.body.issues).toEqual([{ path: 'details.teams.0.role', message: expect.any(String) }]);
    expect(await prisma.request.count()).toBe(0);
  });

  it('ignores fields a submitter must not set (status, publish, PM fields)', async () => {
    const { body } = await as(ALEX).post(
      '/api/requests/submit',
      await validBody({
        status: 'approved',
        isPublished: true,
        publicSummary: 'x',
        assignedPmId: ids.midMarket,
      }),
    );
    const r = await prisma.request.findUniqueOrThrow({ where: { refCode: body.refCode } });
    expect(r).toMatchObject({
      status: 'submitted',
      isPublished: false,
      publicSummary: null,
      assignedPmId: null,
    });
  });
});

describe('drafts', () => {
  it('saves a half-filled draft that only its author can see, edit, submit or discard', async () => {
    const created = await as(ALEX).post('/api/requests', {
      title: 'Half an idea',
      problem: 'short',
      businessUnitIds: [ids.midMarket],
    });
    expect(created.status).toBe(201);
    const ref = created.body.refCode;
    const row = await prisma.request.findUniqueOrThrow({ where: { refCode: ref } });
    expect(row).toMatchObject({ status: 'draft', type: null, timingKind: null, submittedAt: null });

    const back = await as(ALEX).get(`/api/requests/${ref}/draft`);
    expect(back.body.values).toMatchObject({
      title: 'Half an idea',
      problem: 'short',
      type: null,
      businessUnitIds: [ids.midMarket],
    });

    // Nobody else, PMs included, can see or touch it.
    for (const who of [BLAIR, PM]) {
      expect((await as(who).get(`/api/requests/${ref}/draft`)).status).toBe(404);
      expect((await as(who).put(`/api/requests/${ref}/draft`, { title: 'hijack' })).status).toBe(404);
      expect((await as(who).post(`/api/requests/${ref}/submit`, await validBody())).status).toBe(404);
      expect((await as(who).del(`/api/requests/${ref}/draft`)).status).toBe(404);
      expect((await as(who).get(`/api/requests/${ref}`)).status).toBe(404);
    }
    const triage = await as(PM).get('/api/triage/requests');
    expect(triage.body.cards).toEqual([]);

    const mine = await as(ALEX).get('/api/requests/mine');
    expect(mine.body.requests).toMatchObject([{ refCode: ref, status: 'draft', type: null, timing: null }]);

    expect(
      (await as(ALEX).put(`/api/requests/${ref}/draft`, { title: 'A better title for it' })).status,
    ).toBe(200);
    expect((await prisma.request.findUniqueOrThrow({ where: { refCode: ref } })).title).toBe(
      'A better title for it',
    );

    const submitted = await as(ALEX).post(`/api/requests/${ref}/submit`, await validBody());
    expect(submitted.status).toBe(200);
    expect(submitted.body.refCode).toBe(ref);
    const after = await prisma.request.findUniqueOrThrow({
      where: { refCode: ref },
      include: { original: true },
    });
    expect(after.status).toBe('submitted');
    expect(after.original).not.toBeNull();

    // Once submitted, it is no longer a draft: no second submit, no draft edits, no discard.
    expect((await as(ALEX).post(`/api/requests/${ref}/submit`, await validBody())).status).toBe(409);
    expect((await as(ALEX).put(`/api/requests/${ref}/draft`, { title: 'changed after submit' })).status).toBe(
      409,
    );
    expect((await as(ALEX).del(`/api/requests/${ref}/draft`)).status).toBe(409);
    expect(await prisma.requestOriginal.count()).toBe(1);
  });

  it('a submit with invalid answers leaves the draft as it was', async () => {
    const { body } = await as(ALEX).post('/api/requests', { title: 'Draft title stays' });
    const res = await as(ALEX).post(
      `/api/requests/${body.refCode}/submit`,
      await validBody({ problem: 'too short' }),
    );
    expect(res.status).toBe(400);
    const r = await prisma.request.findUniqueOrThrow({ where: { refCode: body.refCode } });
    expect(r).toMatchObject({ status: 'draft', title: 'Draft title stays' });
  });

  it('discarding hides the draft for good', async () => {
    const { body } = await as(ALEX).post('/api/requests', { title: 'Throwaway' });
    expect((await as(ALEX).del(`/api/requests/${body.refCode}/draft`)).status).toBe(204);
    expect((await as(ALEX).get(`/api/requests/${body.refCode}/draft`)).status).toBe(404);
    expect((await as(ALEX).get('/api/requests/mine')).body.requests).toEqual([]);
  });

  it('keeps half-filled rows in a draft, skips empty ones, and still requires complete rows on submit', async () => {
    const created = await as(ALEX).post('/api/requests', {
      title: 'Half rows',
      details: {
        sponsorEmail: 'dana@',
        teams: [
          { team: '', role: '', informed: false },
          { team: 'Finance ops', role: '', informed: false },
        ],
        metrics: [{ metric: '', baseline: '12' }],
        impacts: [{ value: null, unit: ids.impactUnitLabel }],
      },
    });
    expect(created.status).toBe(201);
    const back = await as(ALEX).get(`/api/requests/${created.body.refCode}/draft`);
    expect(back.body.values.details).toMatchObject({
      sponsorEmail: 'dana@',
      teams: [{ team: 'Finance ops', role: '' }],
      metrics: [{ metric: '', baseline: '12' }],
      impacts: [{ value: null, unit: ids.impactUnitLabel }],
    });

    // Labels that are filled in must still be real list items, and issues point at the row as sent.
    const bad = await as(ALEX).put(`/api/requests/${created.body.refCode}/draft`, {
      details: {
        teams: [
          { team: '', role: '', informed: false },
          { team: 'Finance ops', role: 'Made-up role', informed: false },
        ],
      },
    });
    expect(bad.status).toBe(400);
    expect(bad.body.issues).toEqual([
      { path: 'details.teams.1.role', message: 'Choose a role from the list.' },
    ]);

    const submit = await as(ALEX).post(
      `/api/requests/${created.body.refCode}/submit`,
      await validBody({ details: { teams: [{ team: 'Finance ops', role: '', informed: false }] } }),
    );
    expect(submit.status).toBe(400);
    expect(submit.body.issues.map((i: { path: string }) => i.path)).toContain('details.teams.0.role');
  });

  it('answers too-large impact values and NUL characters with field issues or cleans them, never a 500', async () => {
    const big = await as(ALEX).post('/api/requests', {
      title: 'Overflow',
      details: { impacts: [{ value: 1e15, unit: ids.impactUnitLabel }] },
    });
    expect(big.status).toBe(400);
    expect(big.body.issues.map((i: { path: string }) => i.path)).toEqual(['details.impacts.0.value']);

    const nul = await as(ALEX).post('/api/requests', { title: 'Pasted\u0000 title' });
    expect(nul.status).toBe(201);
    expect((await prisma.request.findUniqueOrThrow({ where: { refCode: nul.body.refCode } })).title).toBe(
      'Pasted title',
    );
    expect((await as(BLAIR).get('/api/search/ideas').query({ q: 'abc\u0000def' })).status).toBe(200);
  });

  it('rejects malformed drafts', async () => {
    expect((await as(ALEX).post('/api/requests', { type: 'urgent' })).status).toBe(400);
    expect((await as(ALEX).post('/api/requests', { businessUnitIds: [ids.emea] })).status).toBe(400);
  });
});

describe('search-first and the public idea view', () => {
  async function publish(refCode: string, summary: string) {
    await prisma.request.update({ where: { refCode }, data: { isPublished: true, publicSummary: summary } });
  }

  it('finds published ideas by shared words, never private text or unpublished requests', async () => {
    const published = await as(ALEX).post(
      '/api/requests/submit',
      await validBody({ expectedBenefit: 'Saves the zanzibarite team hours of manual checking every week.' }),
    );
    await publish(published.body.refCode, 'Show a security flag on compromised merchant accounts.');
    await as(ALEX).post(
      '/api/requests/submit',
      await validBody({
        title: 'Unpublished compromised merchant idea',
        problem: 'Unpublished problem about quokkasaurus merchants and compromised accounts.',
      }),
    );

    // A sentence, as people type it: any shared word matches.
    const hit = await as(BLAIR)
      .get('/api/search/ideas')
      .query({ q: 'agents keep missing compromised accounts' });
    expect(hit.status).toBe(200);
    expect(hit.body.ideas.map((i: { refCode: string }) => i.refCode)).toEqual([published.body.refCode]);
    expect(Object.keys(hit.body.ideas[0])).not.toContain('requesterEmail');
    expect(hit.body.ideas[0].expectedBenefit).toBeNull(); // private answer blanked

    // Private text and unpublished requests are never searchable.
    expect((await as(BLAIR).get('/api/search/ideas').query({ q: 'zanzibarite' })).body.ideas).toEqual([]);
    expect((await as(BLAIR).get('/api/search/ideas').query({ q: 'quokkasaurus' })).body.ideas).toEqual([]);
    // Too short, or only stop words: nothing.
    expect((await as(BLAIR).get('/api/search/ideas').query({ q: 'ab' })).body.ideas).toEqual([]);
    expect((await as(BLAIR).get('/api/search/ideas').query({ q: 'the and of' })).body.ideas).toEqual([]);
  });

  it('search-first includes published closed requests', async () => {
    const { body } = await as(ALEX).post('/api/requests/submit', await validBody());
    await publish(body.refCode, 'Show a security flag on compromised merchant accounts.');
    await prisma.request.update({ where: { refCode: body.refCode }, data: { status: 'rejected' } });
    const hit = await as(BLAIR).get('/api/search/ideas').query({ q: 'compromised merchant accounts' });
    expect(hit.body.ideas.map((i: { refCode: string }) => i.refCode)).toEqual([body.refCode]);
    expect(hit.body.ideas[0].status).toBe('rejected');
  });

  it('opens a published idea in the board projection; anything else is 404', async () => {
    const { body } = await as(ALEX).post('/api/requests/submit', await validBody());
    expect((await as(BLAIR).get(`/api/ideas/${body.refCode}`)).status).toBe(404);
    await publish(body.refCode, 'Public summary.');
    const res = await as(BLAIR).get(`/api/ideas/${body.refCode}`);
    expect(res.status).toBe(200);
    expect(res.body.idea).toMatchObject({
      refCode: body.refCode,
      publicSummary: 'Public summary.',
      expectedBenefit: null,
    });
    const draft = await as(ALEX).post('/api/requests', { title: 'draft' });
    expect((await as(ALEX).get(`/api/ideas/${draft.body.refCode}`)).status).toBe(404);
  });
});
