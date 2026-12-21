/**
 * AI Function suggestion for the person filling in the form: advisory, answered only to them, never stored, limited
 * per person, and checked the same way as the PM one (real quotes, real Function). The app works the same without it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { AiUnavailableError, MockProvider, type AiProvider } from '../../src/lib/ai';
import { loadEnv } from '../../src/lib/env';
import { createLogger } from '../../src/lib/logger';
import { FUNCTION_SUGGESTIONS_PER_HOUR } from '../../src/lib/schema/submit';
import { suggestFunctionForDraft } from '../../src/server/ai/insights';
import { noAiJobs, type AiJobs } from '../../src/server/ai/jobs';
import { createTestPrisma, resetTables, TEST_DATABASE_URL } from './testDb';
import { makeUser, seedReference, SSO } from './helpers';

const prisma = createTestPrisma();
const logger = createLogger('silent');
const EVE = 'eve.assist@example.com';
const PAT = 'pat.assist@example.com';

const body = {
  title: 'Agents need better case management',
  type: 'new',
  problem: 'Support agents cannot see the history of a case when a merchant calls back, so they ask again.',
  desiredOutcome: 'Every agent sees the full case history on the first screen of the case.',
  expectedBenefit: 'Fewer repeat questions and shorter calls, saving agent time every day.',
};

const answer = (fn: string, requestQuote: string, definitionQuote: string) =>
  JSON.stringify({ suggestions: [{ function: fn, requestQuote, definitionQuote, reason: 'They match.' }] });

class SpyProvider extends MockProvider {
  sent: string[] = [];
  override async complete(request: Parameters<MockProvider['complete']>[0]) {
    this.sent.push(request.user);
    return super.complete(request);
  }
}

function jobsWith(provider: AiProvider, over: Partial<AiJobs> = {}): AiJobs {
  return {
    ...noAiJobs,
    enabled: true,
    suggestFunction: (r) => suggestFunctionForDraft({ prisma, provider, logger }, r),
    ...over,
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
const ask = (app: ReturnType<typeof appWith>, payload: object = body, email = EVE) =>
  request(app).post('/api/ai/function-suggestion').set(SSO, email).send(payload);

let definitionQuote: string;
beforeAll(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  await makeUser(prisma, EVE);
  await makeUser(prisma, PAT, 'pm');
  const f = await prisma.picklistItem.findUniqueOrThrow({
    where: { list_label: { list: 'function', label: 'Support' } },
  });
  expect(f.description).toMatch(/case management/);
  definitionQuote = 'case management';
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe('Function suggestion while filling in the form', () => {
  it('needs a signed-in user and the required answers', async () => {
    const app = appWith(jobsWith(new MockProvider(() => '{}')));
    expect((await request(app).post('/api/ai/function-suggestion').send(body)).status).toBe(401);
    const short = await ask(app, { ...body, problem: 'too short' });
    expect(short.status).toBe(400);
  });

  it('says "off" when AI is not running, and does not use up the person\u2019s allowance', async () => {
    expect((await ask(appWith())).body).toEqual({ status: 'off' });
    const app = appWith(jobsWith(new MockProvider(() => '{}'), { enabled: false }));
    for (let i = 0; i < FUNCTION_SUGGESTIONS_PER_HOUR + 2; i++) {
      expect((await ask(app)).body).toEqual({ status: 'off' });
    }
    const switchedOff = appWith(jobsWith(new MockProvider(() => '{}'), { disabledKinds: ['function'] }));
    expect((await ask(switchedOff)).body).toEqual({ status: 'off' });
  });

  it('returns a suggestion backed by two real quotes, and stores nothing', async () => {
    const before = [await prisma.request.count(), await prisma.aiInsight.count()];
    const provider = new SpyProvider(() => answer('Support', 'better case management', definitionQuote));
    const res = await ask(appWith(jobsWith(provider)));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'ok',
      suggestions: [{ label: 'Support', requestQuote: 'better case management', definitionQuote }],
    });
    expect(typeof res.body.suggestions[0].functionId).toBe('string');
    expect([await prisma.request.count(), await prisma.aiInsight.count()]).toEqual(before);
  });

  it('sends the model only the answers and the Function definitions, not who is asking', async () => {
    const provider = new SpyProvider(() => '{"suggestions":[]}');
    await ask(appWith(jobsWith(provider)));
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]).toContain('better case management');
    expect(provider.sent[0]).not.toContain(EVE);
  });

  it('shows no suggestion when a quote is invented or the Function does not exist', async () => {
    for (const reply of [
      answer('Support', 'invented words that are not there', definitionQuote),
      answer('Support', 'better case management', 'made up definition words'),
      answer('Made Up Function', 'better case management', definitionQuote),
    ]) {
      const res = await ask(appWith(jobsWith(new MockProvider(() => reply))));
      expect(res.body).toEqual({ status: 'ok', suggestions: [] });
    }
  });

  it('asks once more when every proposal fails the quote checks, and still accepts only checked quotes', async () => {
    const bad = answer('Support', 'invented words that are not there', definitionQuote);
    const good = answer('Support', 'better case management', definitionQuote);
    let calls = 0;
    const second = new MockProvider(() => (++calls === 1 ? bad : good));
    const res = await ask(appWith(jobsWith(second)));
    expect(calls).toBe(2);
    expect(res.body).toMatchObject({ status: 'ok', suggestions: [{ label: 'Support' }] });

    // Still wrong the second time: no suggestion, and no third try.
    let again = 0;
    const alwaysBad = new MockProvider(() => (++again, bad));
    expect((await ask(appWith(jobsWith(alwaysBad)))).body).toEqual({ status: 'ok', suggestions: [] });
    expect(again).toBe(2);

    // A model that proposed nothing is not asked again.
    let none = 0;
    const nothing = new MockProvider(() => (++none, '{"suggestions":[]}'));
    await ask(appWith(jobsWith(nothing)));
    expect(none).toBe(1);
  });

  it('reports an unreachable or confused model without failing the form', async () => {
    const down = new MockProvider(() => {
      throw new AiUnavailableError('down');
    });
    expect((await ask(appWith(jobsWith(down)))).body).toEqual({ status: 'unavailable' });
    expect((await ask(appWith(jobsWith(new MockProvider(() => 'not json'))))).body).toEqual({
      status: 'failed',
    });
  });

  it('lets a deployment raise the limit (AI_SUGGESTIONS_PER_HOUR), for demos', async () => {
    const env = loadEnv({
      DATABASE_URL: TEST_DATABASE_URL,
      NODE_ENV: 'production',
      AI_SUGGESTIONS_PER_HOUR: String(FUNCTION_SUGGESTIONS_PER_HOUR + 5),
    });
    const app = createApp({
      env,
      prisma,
      logger,
      aiJobs: jobsWith(new MockProvider(() => '{"suggestions":[]}')),
      rateLimitPerMinute: 10_000,
    });
    for (let i = 0; i < FUNCTION_SUGGESTIONS_PER_HOUR + 5; i++) expect((await ask(app)).status).toBe(200);
    expect((await ask(app)).status).toBe(429);
  });

  it('limits each person per hour and the limit is not shared', async () => {
    const app = appWith(jobsWith(new MockProvider(() => '{"suggestions":[]}')));
    for (let i = 0; i < FUNCTION_SUGGESTIONS_PER_HOUR; i++) expect((await ask(app)).status).toBe(200);
    const blocked = await ask(app);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/AI suggestions/);
    expect((await ask(app, body, PAT)).status).toBe(200);
  });
});
