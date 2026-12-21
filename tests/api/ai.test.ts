/**
 * Phase 6 AI: insights are PM-only, labelled by status, stored apart from human fields, skipped when the input
 * is unchanged, and the app behaves the same with AI off or failing. The queue itself (pg-boss) is replaced by an
 * inline runner here; the jobs call the same generate functions.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import { createApp } from '../../src/app';
import { AiUnavailableError, MockProvider, type AiProvider } from '../../src/lib/ai';
import { loadEnv } from '../../src/lib/env';
import { createLogger } from '../../src/lib/logger';
import type { TriageDetail, TriageList } from '../../src/lib/schema/triage';
import {
  AiUnavailable,
  generateFunction,
  generateRelated,
  generateSummary,
  type AiContext,
} from '../../src/server/ai/insights';
import { enqueueMissingInsights, staleKindsFor, type AiJobs } from '../../src/server/ai/jobs';
import { createTestPrisma, resetTables, TEST_DATABASE_URL } from './testDb';
import { makeUser, pick, seedReference, SSO } from './helpers';

const prisma = createTestPrisma();
const logger = createLogger('silent');
const ALEX = 'alex.ai@example.com';
const PM = 'pat.ai@example.com';

let ids: Record<string, string>;
let alexId: string;

/** Records what the model was sent, so tests can prove what leaves the server. */
class SpyProvider extends MockProvider {
  sent: string[] = [];
  constructor(responder?: ConstructorParameters<typeof MockProvider>[0]) {
    super(responder);
  }
  override async complete(request: Parameters<MockProvider['complete']>[0]) {
    this.sent.push(request.user);
    return super.complete(request);
  }
}

const staleSelectForTests = {
  functionId: true,
  confirmedFunctionId: true,
  insights: { select: { kind: true, model: true, promptVersion: true } },
} as const;

const ctxFor = (provider: AiProvider): AiContext => ({ prisma, provider, logger });

/** Runs jobs inline, in place of pg-boss. */
function inlineJobs(provider: AiProvider): AiJobs {
  const ctx = ctxFor(provider);
  const enqueue: AiJobs['enqueue'] = async (kinds, id, opts) => {
    for (const kind of [kinds].flat()) {
      const run = { summary: generateSummary, related: generateRelated, function: generateFunction }[kind];
      await run(ctx, id, opts);
    }
  };
  return {
    enabled: true,
    disabledKinds: [],
    refreshSettings: async () => {},
    suggestFunction: async () => ({ status: 'off' }),
    enqueue,
    // Like the real one, never throws: it runs after the response, possibly after the test's data is gone.
    ensure: async (id) => {
      try {
        const row = await prisma.request.findUnique({ where: { id }, select: staleSelectForTests });
        if (row) await enqueue(staleKindsFor(row, provider.model), id);
      } catch {
        // ignored on purpose
      }
    },
    stop: async () => {},
  };
}

const appWith = (aiJobs?: AiJobs) =>
  createApp({
    env: loadEnv({ DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: 'production' }),
    prisma,
    logger,
    aiJobs,
    rateLimitPerMinute: 10_000,
  });

const as = (app: ReturnType<typeof appWith>, email: string) => ({
  get: (p: string) => request(app).get(p).set(SSO, email),
  post: (p: string, body?: object) => request(app).post(p).set(SSO, email).send(body),
  patch: (p: string, body?: object) => request(app).patch(p).set(SSO, email).send(body),
});

let seq = 0;
// Distinct wording per request, so no two defaults share a phrase.
const NATO = [
  'alpha',
  'bravo',
  'charlie',
  'delta',
  'echo',
  'foxtrot',
  'enterprise',
  'hotel',
  'india',
  'juliet',
];
async function req(data: Partial<Prisma.RequestUncheckedCreateInput> = {}) {
  seq += 1;
  return prisma.request.create({
    data: {
      title: `Request ${NATO[seq % NATO.length]}${seq}`,
      type: 'new',
      businessUnitIds: [ids.midMarket!],
      regionIds: [ids.emea!],
      problem: `Problem ${NATO[seq % NATO.length]}${seq}.`,
      desiredOutcome: `Outcome ${NATO[seq % NATO.length]}${seq}.`,
      timingKind: 'unknown',
      requesterId: alexId,
      submittedAt: new Date(Date.UTC(2026, 11, 1, 0, seq)),
      status: 'submitted',
      ...data,
    },
    select: { id: true, refCode: true },
  });
}

const detail = async (app: ReturnType<typeof appWith>, ref: string) => {
  const res = await as(app, PM).get(`/api/triage/requests/${ref}`);
  expect(res.status).toBe(200);
  return res.body as TriageDetail;
};

beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  alexId = (await makeUser(prisma, ALEX)).id;
  await makeUser(prisma, PM, 'pm');
  ids = {
    midMarket: await pick(prisma, 'business_unit', 'Mid-Market'),
    emea: await pick(prisma, 'region', 'EMEA'),
  };
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "requests" CASCADE');
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('summary and gaps', () => {
  it('stores a summary and gaps apart from the request, and shows them to PMs only', async () => {
    const provider = new SpyProvider();
    const app = appWith(inlineJobs(provider));
    const r = await req({ expectedBenefit: null });

    await generateSummary(ctxFor(provider), r.id);

    const d = await detail(app, r.refCode);
    expect(d.ai).toMatchObject({ enabled: true, summaryStatus: 'ready', model: 'mock-1' });
    expect(d.ai.gaps.map((g) => g.field)).toEqual(['expected_benefit']);
    expect(d.ai.summary?.oneLineAsk).toMatch(/^Request /);
    // Human fields are untouched.
    const row = await prisma.request.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.expectedBenefit).toBeNull();
    expect(row.status).toBe('submitted');
    expect(row.publicSummary).toBeNull();
    // Employees never receive AI output, on any projection.
    const own = await as(app, ALEX).get(`/api/requests/${r.refCode}`);
    expect(JSON.stringify(own.body)).not.toMatch(/mock-1|oneLineAsk|insight/);
    expect((await as(app, ALEX).get(`/api/triage/requests/${r.refCode}`)).status).toBe(403);
  });

  it('sends request content only, and skips a second run on unchanged input', async () => {
    const provider = new SpyProvider();
    const r = await req({ privateFields: [] });
    await prisma.requestDetails.create({
      data: { requestId: r.id, sponsorEmail: 'dana.director@example.com', currentState: 'Spreadsheet.' },
    });

    expect(await generateSummary(ctxFor(provider), r.id)).toBe('done');
    expect(await generateSummary(ctxFor(provider), r.id)).toBe('skipped');
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]).not.toMatch(/dana|example\.com|alex/i);
    expect(await generateSummary(ctxFor(provider), r.id, { force: true })).toBe('done');
    expect(provider.sent).toHaveLength(2);
  });

  it('never keeps a draft public summary when any answer is private', async () => {
    const draft = JSON.stringify({
      oneLineAsk: null,
      oneLineOutcome: null,
      summary: [],
      gaps: [],
      draftPublicSummary: 'Merchants see payout status.',
    });
    const provider = new MockProvider(() => draft);
    const open = await req({ privateFields: [] });
    const secret = await req({ privateFields: ['problem'] });
    await generateSummary(ctxFor(provider), open.id);
    await generateSummary(ctxFor(provider), secret.id);

    const app = appWith();
    expect((await detail(app, open.refCode)).ai).toMatchObject({ enabled: false });
    const stored = async (id: string) =>
      (
        await prisma.aiInsight.findUniqueOrThrow({
          where: { requestId_kind: { requestId: id, kind: 'summary' } },
        })
      ).payload as { data: { draftPublicSummary: string | null } };
    expect((await stored(open.id)).data.draftPublicSummary).toBe('Merchants see payout status.');
    expect((await stored(secret.id)).data.draftPublicSummary).toBeNull();
  });

  it('records a failure instead of throwing, and the request stays fully usable', async () => {
    const provider = new MockProvider(() => 'not json');
    const app = appWith(inlineJobs(provider));
    const r = await req();
    expect(await generateSummary(ctxFor(provider), r.id)).toBe('failed');

    const d = await detail(app, r.refCode);
    expect(d.ai).toMatchObject({ enabled: true, summaryStatus: 'failed', summary: null, gaps: [] });
    expect(d.answers.problem).toMatch(/^Problem /);
  });

  it('throws for the queue to retry when the model is unreachable, and stores no failed insight', async () => {
    const down: AiProvider = {
      name: 'down',
      model: 'down-1',
      complete: async () => {
        throw new AiUnavailableError('not up yet');
      },
    };
    const r = await req();
    await expect(generateSummary(ctxFor(down), r.id)).rejects.toBeInstanceOf(AiUnavailable);
    expect(await prisma.aiInsight.count({ where: { kind: 'summary' } })).toBe(0);
  });

  it('ignores drafts', async () => {
    const draft = await req({ status: 'draft', submittedAt: null });
    expect(await generateSummary(ctxFor(new MockProvider()), draft.id)).toBe('skipped');
    expect(await prisma.aiInsight.count()).toBe(0);
  });
});

describe('related requests', () => {
  const onlyTicket = new SpyProvider(); // a shared ticket key is a rule: the model is never asked

  it('matches a shared ticket key by rule, without asking the model, and never overwrites a PM decision', async () => {
    const app = appWith(inlineJobs(onlyTicket));
    const a = await req({ ticketKeys: ['ISP-100'], title: 'Alpha' });
    const b = await req({ ticketKeys: ['ISP-100'], title: 'Beta' });
    const c = await req({ ticketKeys: ['ISP-100', 'ISP-200'], title: 'Gamma' });

    await generateRelated(ctxFor(onlyTicket), a.id);
    let d = await detail(app, a.refCode);
    expect(d.ai.relatedStatus).toBe('ready');
    expect(d.related.map((r) => [r.refCode, r.method, r.relation, r.reason]).sort()).toEqual(
      [
        [b.refCode, 'ticket_link', 'suggested', 'Shares ticket key ISP-100.'],
        [c.refCode, 'ticket_link', 'suggested', 'Shares ticket key ISP-100.'],
      ].sort(),
    );
    expect(onlyTicket.sent).toHaveLength(0);
    expect((await prisma.request.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('submitted');

    // A PM dismisses one; a forced re-run must not bring it back or change it.
    expect(
      (
        await as(app, PM).post(`/api/triage/requests/${a.refCode}/relations`, {
          version: d.version,
          relatedRef: b.refCode,
          action: 'dismiss',
        })
      ).status,
    ).toBe(200);
    await generateRelated(ctxFor(onlyTicket), a.id, { force: true });
    d = await detail(app, a.refCode);
    expect(d.related.find((r) => r.refCode === b.refCode)?.relation).toBe('dismissed');
    expect(d.related.find((r) => r.refCode === c.refCode)?.relation).toBe('suggested');
  });

  it('matches requests that share a two-word phrase by rule, and ignores a single shared word', async () => {
    const spy = new SpyProvider();
    const a = await req({
      title: 'Flag compromised merchant accounts',
      problem: 'Support learns about the issue through chat.',
    });
    const real = await req({
      title: 'Show the security flag in Zendesk',
      problem: 'Agents miss compromised merchant accounts.',
    });
    await req({ title: 'Let merchants see open requests', problem: 'Merchants wait for updates.' });

    await generateRelated(ctxFor(spy), a.id);
    const relations = await prisma.requestRelation.findMany();
    expect(relations).toHaveLength(1);
    expect(relations[0]).toMatchObject({ relatedId: real.id, method: 'search', status: 'suggested' });
    expect(relations[0]?.reason).toBe('Both mention "compromised merchant" and "merchant accounts".');
  });

  it('suggests a model match only when the model quotes a phrase that is in both requests', async () => {
    const a = await req({ title: 'Cut the time to market for new menus', problem: 'Launches take weeks.' });
    const real = await req({ title: 'Faster launches', problem: 'Our time to market is too slow.' });
    const noise = await req({ title: 'Reduce costs', problem: 'Launches are expensive.' });
    const provider = new MockProvider((request) => {
      expect(
        JSON.parse(request.user)
          .candidates.map((c: { ref: string }) => c.ref)
          .sort(),
      ).toEqual([real.refCode, noise.refCode].sort());
      return JSON.stringify({
        verdicts: [
          {
            ref: real.refCode,
            verdict: 'same_goal',
            sharedPhrase: 'time to market',
            reason: 'Both want a shorter time to market.',
          },
          {
            ref: noise.refCode,
            verdict: 'same_goal',
            sharedPhrase: 'launches',
            reason: 'Both mention launches.',
          },
        ],
      });
    });
    expect(await generateRelated(ctxFor(provider), a.id)).toBe('done');
    const relations = await prisma.requestRelation.findMany();
    expect(relations).toHaveLength(1);
    expect(relations[0]).toMatchObject({
      relatedId: real.id,
      method: 'ai',
      status: 'suggested',
      score: null,
    });
    expect(relations[0]?.reason).toMatch(/"time to market" appears in both/);
  });

  it('a re-run retires AI suggestions that no longer hold, but keeps ones a PM acted on', async () => {
    const a = await req({ title: 'Alpha request' });
    const stale = await req({ title: 'Beta request' });
    const confirmed = await req({ title: 'Gamma request' });
    await prisma.requestRelation.createMany({
      data: [
        { requestId: a.id, relatedId: stale.id, method: 'ai', reason: 'Old guess.' },
        {
          requestId: a.id,
          relatedId: confirmed.id,
          method: 'ai',
          status: 'confirmed_related',
          reason: 'Old.',
        },
      ],
    });
    const none = new MockProvider(() => JSON.stringify({ verdicts: [] }));
    await generateRelated(ctxFor(none), a.id, { force: true });
    const left = await prisma.requestRelation.findMany();
    expect(left.map((r) => [r.relatedId, r.status])).toEqual([[confirmed.id, 'confirmed_related']]);
  });

  it('an unreachable model is retried later and leaves nothing stored', async () => {
    const a = await req({ title: 'Flag compromised accounts' });
    await req({ title: 'Accounts compromised yesterday' });
    const down: AiProvider = {
      name: 'down',
      model: 'down-1',
      complete: async () => {
        throw new AiUnavailableError('not up yet');
      },
    };
    await expect(generateRelated(ctxFor(down), a.id)).rejects.toBeInstanceOf(AiUnavailable);
    expect(await prisma.aiInsight.count()).toBe(0);
  });
});

describe('function suggestion', () => {
  /** A real phrase from the Support definition, so the quote check has something true to find. */
  async function support() {
    const f = await prisma.picklistItem.findUniqueOrThrow({
      where: { list_label: { list: 'function', label: 'Support' } },
    });
    // The Support definition really says "case management": the quote the checks must find.
    expect(f.description).toMatch(/case management/);
    return { id: f.id, definitionQuote: 'case management' };
  }
  const answer = (fn: string, requestQuote: string, definitionQuote: string) =>
    JSON.stringify({ suggestions: [{ function: fn, requestQuote, definitionQuote, reason: 'They match.' }] });

  it('suggests a Function for a "Not sure" request with two verified quotes, and never sets one itself', async () => {
    const { id, definitionQuote } = await support();
    const r = await req({ title: 'Agents need better case management', functionId: null });
    const provider = new MockProvider(() => answer('Support', 'better case management', definitionQuote));
    const app = appWith(inlineJobs(provider));

    expect(await generateFunction(ctxFor(provider), r.id)).toBe('done');
    const d = await detail(app, r.refCode);
    expect(d.ai).toMatchObject({ functionEligible: true, functionStatus: 'ready' });
    expect(d.ai.functionSuggestions).toEqual([
      {
        functionId: id,
        label: 'Support',
        requestQuote: 'better case management',
        definitionQuote,
        reason: 'They match.',
      },
    ]);
    // AI suggests; it never writes a Function.
    const row = await prisma.request.findUniqueOrThrow({ where: { id: r.id } });
    expect(row.functionId).toBeNull();
    expect(row.confirmedFunctionId).toBeNull();

    // A PM applies it with their own edit; the suggestion then goes away.
    const applied = await as(app, PM).patch(`/api/triage/requests/${r.refCode}`, {
      version: d.version,
      confirmedFunctionId: id,
    });
    expect(applied.status).toBe(200);
    expect((applied.body as TriageDetail).ai).toMatchObject({
      functionEligible: false,
      functionSuggestions: [],
    });
  });

  it('asks once more when the first answer fails the quote checks, so a paraphrased quote is not the final word', async () => {
    const { definitionQuote } = await support();
    const r = await req({ title: 'Agents need better case management', functionId: null });
    let calls = 0;
    const provider = new MockProvider(() =>
      ++calls === 1
        ? answer('Support', 'invented words that are not there', definitionQuote)
        : answer('Support', 'better case management', definitionQuote),
    );
    expect(await generateFunction(ctxFor(provider), r.id)).toBe('done');
    expect(calls).toBe(2);
    const d = await detail(appWith(inlineJobs(provider)), r.refCode);
    expect(d.ai.functionSuggestions.map((x) => x.label)).toEqual(['Support']);
  });

  it('suggests nothing when a quote is invented or the Function does not exist', async () => {
    const { definitionQuote } = await support();
    const r = await req({ title: 'Agents need better case management', functionId: null });
    for (const reply of [
      answer('Support', 'invented words that are not there', definitionQuote),
      answer('Support', 'better case management', 'made up definition words'),
      answer('Made Up Function', 'better case management', definitionQuote),
    ]) {
      expect(await generateFunction(ctxFor(new MockProvider(() => reply)), r.id, { force: true })).toBe(
        'done',
      );
      const d = await detail(appWith(), r.refCode);
      expect(d.ai.functionSuggestions).toEqual([]);
    }
    expect((await prisma.request.findUniqueOrThrow({ where: { id: r.id } })).functionId).toBeNull();
  });

  it('skips a request somebody has already routed, and shows no suggestion for it', async () => {
    const { id } = await support();
    const chosen = await req({ functionId: id });
    const confirmed = await req({ functionId: null, confirmedFunctionId: id });
    const provider = new SpyProvider();
    expect(await generateFunction(ctxFor(provider), chosen.id)).toBe('skipped');
    expect(await generateFunction(ctxFor(provider), confirmed.id)).toBe('skipped');
    expect(provider.sent).toHaveLength(0);
    expect(await prisma.aiInsight.count({ where: { kind: 'function' } })).toBe(0);
  });

  it('sends the 17 Function definitions, with request content only', async () => {
    const provider = new SpyProvider(() => JSON.stringify({ suggestions: [] }));
    const r = await req({ functionId: null });
    await generateFunction(ctxFor(provider), r.id);
    const sent = JSON.parse(provider.sent[0]!);
    expect(sent.functions).toHaveLength(17);
    expect(sent.functions[0]).toHaveProperty('definition');
    expect(JSON.stringify(sent)).not.toMatch(/example\.com/);
  });
});

describe('backfill', () => {
  const collector = () => {
    const queued: string[] = [];
    const jobs: AiJobs = {
      enabled: true,
      disabledKinds: [],
      refreshSettings: async () => {},
      suggestFunction: async () => ({ status: 'off' }),
      enqueue: async (kinds, id) => void queued.push(...[kinds].flat().map((k) => `${k}:${id}`)),
      ensure: async () => {},
      stop: async () => {},
    };
    return { queued, jobs };
  };

  it('queues requests with no insight or one from another model, and leaves current ones alone', async () => {
    const { queued, jobs } = collector();
    const fresh = await req();
    const stale = await req();
    const missing = await req();
    await generateSummary(ctxFor(new MockProvider()), fresh.id);
    await generateRelated(ctxFor(new MockProvider()), fresh.id);
    await generateSummary(ctxFor(new MockProvider()), stale.id);
    await generateRelated(ctxFor(new MockProvider()), stale.id);

    // Same model: only the request with nothing stored is queued. A new model queues everything.
    await enqueueMissingInsights(prisma, jobs, { model: 'mock-1', limit: 50 });
    expect(queued.filter((q) => !q.startsWith('function:')).sort()).toEqual(
      [`related:${missing.id}`, `summary:${missing.id}`].sort(),
    );
    // None of the three has a Function, so each still wants a Function suggestion.
    expect(queued.filter((q) => q.startsWith('function:'))).toHaveLength(3);
    queued.length = 0;
    await enqueueMissingInsights(prisma, jobs, { model: 'qwen2.5:1.5b-instruct', limit: 50 });
    expect(queued).toHaveLength(9);
    expect(await enqueueMissingInsights(prisma, { ...jobs, enabled: false }, { model: 'x', limit: 50 })).toBe(
      0,
    );
    expect(await enqueueMissingInsights(prisma, jobs, { model: 'x', limit: 0 })).toBe(0);
  });

  it('only covers the newest open portal requests, up to the limit: legacy and closed history wait to be opened', async () => {
    const { queued, jobs } = collector();
    const old = await req({ submittedAt: new Date(Date.UTC(2026, 0, 1)) });
    const newest = await req({ submittedAt: new Date(Date.UTC(2026, 11, 3)) });
    const newer = await req({ submittedAt: new Date(Date.UTC(2026, 11, 2)) });
    const legacy = await req({ source: 'legacy', legacyId: 'L-1' });
    const closed = await req({ status: 'rejected' });
    const archived = await req({ status: 'archived', source: 'legacy', legacyId: 'L-2' });

    await enqueueMissingInsights(prisma, jobs, { model: 'm', limit: 2 });
    const ids = new Set(queued.map((q) => q.split(':')[1]));
    expect(ids).toEqual(new Set([newest.id, newer.id])); // the two newest, nothing else
    for (const skipped of [old, legacy, closed, archived]) expect(ids.has(skipped.id)).toBe(false);
  });

  it('fills in a request when a PM opens it, but not for an employee, and never with AI off', async () => {
    const provider = new SpyProvider();
    const r = await req({ source: 'legacy', legacyId: 'L-9', functionId: null }); // outside the start-up backfill
    const withAi = appWith(inlineJobs(provider));

    expect((await as(withAi, ALEX).get(`/api/triage/requests/${r.refCode}`)).status).toBe(403);
    expect(provider.sent).toHaveLength(0);

    expect((await as(withAi, PM).get(`/api/triage/requests/${r.refCode}`)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 100)); // the fill-in runs after the response is sent
    expect(await prisma.aiInsight.count({ where: { requestId: r.id } })).toBeGreaterThanOrEqual(3);

    // A second visit finds everything current and asks the model for nothing more.
    const calls = provider.sent.length;
    await as(withAi, PM).get(`/api/triage/requests/${r.refCode}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(provider.sent).toHaveLength(calls);

    const off = await req({ source: 'legacy', legacyId: 'L-10' });
    expect((await as(appWith(), PM).get(`/api/triage/requests/${off.refCode}`)).status).toBe(200);
    expect(await prisma.aiInsight.count({ where: { requestId: off.id } })).toBe(0);
  });
});

describe('staleKindsFor', () => {
  const insight = (kind: string, model = 'm', promptVersion = 'v') => ({ kind, model, promptVersion });
  it('wants a Function suggestion only while nobody has picked a Function', () => {
    const base = { functionId: null, confirmedFunctionId: null, insights: [] };
    expect(staleKindsFor(base, 'm')).toContain('function');
    expect(staleKindsFor({ ...base, functionId: 'f' }, 'm')).not.toContain('function');
    expect(staleKindsFor({ ...base, confirmedFunctionId: 'f' }, 'm')).not.toContain('function');
    // A different model or prompt version is stale; this prompt version string never matches the real ones.
    expect(staleKindsFor({ ...base, insights: [insight('summary')] }, 'm')).toContain('summary');
  });
});

describe('card badge', () => {
  const list = async (app: ReturnType<typeof appWith>) => {
    const res = await as(app, PM).get('/api/triage/requests');
    expect(res.status).toBe(200);
    return res.body as TriageList;
  };

  it('counts AI-flagged unclear details on cards, only while AI is on, and 0 when there are none', async () => {
    const provider = new MockProvider();
    const flagged = await req({ expectedBenefit: null, desiredOutcome: null }); // mock flags both as missing
    const clean = await req({ expectedBenefit: 'Fewer escalations.' });
    await generateSummary(ctxFor(provider), flagged.id);
    await generateSummary(ctxFor(provider), clean.id);

    const on = await list(appWith(inlineJobs(provider)));
    const count = (ref: string) => on.cards.find((c) => c.refCode === ref)?.aiGaps;
    expect(count(flagged.refCode)).toBe(2);
    expect(count(clean.refCode)).toBe(0);

    // With AI off the cards carry no AI numbers at all, even though insights are still stored.
    const off = await list(appWith());
    expect(off.cards.every((c) => c.aiGaps === undefined)).toBe(true);
  });

  it('shows nothing for a request whose summary failed', async () => {
    const provider = new MockProvider(() => 'not json');
    const r = await req();
    await generateSummary(ctxFor(provider), r.id);
    const cards = (await list(appWith(inlineJobs(provider)))).cards;
    expect(cards.find((c) => c.refCode === r.refCode)?.aiGaps).toBe(0);
  });
});

describe('triggers and switches', () => {
  it('submitting a request queues both AI calls without waiting on the model', async () => {
    const provider = new SpyProvider();
    const app = appWith(inlineJobs(provider));
    const support = await pick(prisma, 'function', 'Support');
    const res = await as(app, ALEX).post('/api/requests/submit', {
      title: 'Flag compromised merchant accounts',
      type: 'new',
      existingWorkRef: '',
      existingWorkUnknown: false,
      businessUnitIds: [ids.midMarket],
      regionIds: [ids.emea],
      problem: 'Support learns about compromised merchant accounts through chat, so agents miss them.',
      desiredOutcome: 'Every agent sees a clear security flag on the account.',
      expectedBenefit: 'Lower payout fraud risk and fewer escalations.',
      privateFields: [],
      functionId: support,
      timingKind: 'unknown',
      targetCycleId: '',
      targetDate: '',
      timingReason: '',
    });
    expect(res.status).toBe(201);
    const d = await detail(app, res.body.refCode);
    expect(d.ai).toMatchObject({ summaryStatus: 'ready', relatedStatus: 'ready' });
    expect(provider.sent).toHaveLength(1); // no candidates yet, so only the summary call reaches the model
  });

  it('a PM edit queues a refresh, and the refresh action is PM-only', async () => {
    const provider = new SpyProvider();
    const app = appWith(inlineJobs(provider));
    const r = await req();
    const before = await detail(app, r.refCode);
    expect(before.ai.summaryStatus).toBe('pending');

    const edit = await as(app, PM).patch(`/api/triage/requests/${r.refCode}`, {
      version: before.version,
      title: 'Show payout status to merchants',
    });
    expect(edit.status).toBe(200);
    expect((edit.body as TriageDetail).ai.summaryStatus).toBe('ready');

    const refresh = await as(app, PM).post(`/api/triage/requests/${r.refCode}/ai/refresh`);
    expect(refresh.status).toBe(202);
    expect((await as(app, ALEX).post(`/api/triage/requests/${r.refCode}/ai/refresh`)).status).toBe(403);
  });

  it('with AI off the drawer works, shows an off panel, and refresh is refused', async () => {
    const app = appWith();
    const r = await req();
    const d = await detail(app, r.refCode);
    expect(d.ai).toMatchObject({ enabled: false, summaryStatus: 'off', relatedStatus: 'off', summary: null });
    expect((await as(app, PM).post(`/api/triage/requests/${r.refCode}/ai/refresh`)).status).toBe(409);
    expect(await prisma.aiInsight.count()).toBe(0);
  });
});
