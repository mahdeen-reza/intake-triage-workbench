/**
 * AI fixture tests (BUILD_SPEC guardrail 7): ten invented requests (tests/fixtures/ai/requests.json) run through the
 * same pipeline production uses. Offline, a canned "good" reply must be accepted and typical small-model slips
 * (invented numbers, invented quotes, echoed gaps, a wrong Function) must be rejected or cleaned. The live suite in
 * aiFixtures.live.test.ts runs the same requests against the configured model after a model or prompt change.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FUNCTION_PROMPT_VERSION,
  FUNCTION_SYSTEM_PROMPT,
  FunctionOutputSchema,
  MockProvider,
  RelatedOutputSchema,
  SUMMARY_PROMPT_VERSION,
  SUMMARY_SYSTEM_PROMPT,
  SummaryOutputSchema,
  assertFunctionGrounded,
  assertRelatedGrounded,
  assertSummaryGrounded,
  cleanFunction,
  cleanRelated,
  cleanSummary,
  phrasesOf,
  publicDraft,
  runInsight,
  sharedPhrases,
  type FunctionInput,
  type RelatedCandidate,
  type SummaryInput,
} from '../../src/lib/ai';
import fixtures from '../fixtures/ai/requests.json';

type Fixture = { id: string; case: string; privateFields: string[]; input: SummaryInput };
const requests = fixtures.requests as Fixture[];
const byId = (id: string) => requests.find((r) => r.id === id)!;

const summarise = (fx: Fixture, reply: unknown) =>
  runInsight({
    provider: new MockProvider(() => (typeof reply === 'string' ? reply : JSON.stringify(reply))),
    system: SUMMARY_SYSTEM_PROMPT,
    promptVersion: SUMMARY_PROMPT_VERSION,
    input: fx.input,
    schema: SummaryOutputSchema,
    clean: cleanSummary,
    validate: assertSummaryGrounded,
  });

const reply = (over: Record<string, unknown>) => ({
  oneLineAsk: null,
  oneLineOutcome: null,
  summary: [],
  gaps: [],
  draftPublicSummary: null,
  ...over,
});

// ---------------------------------------------------------------------------------------------------------------
// The ten fixtures
// ---------------------------------------------------------------------------------------------------------------

describe('fixtures', () => {
  it('are ten distinct requests and carry no real contact details', () => {
    expect(requests).toHaveLength(10);
    expect(new Set(requests.map((r) => r.id)).size).toBe(10);
    expect(JSON.stringify(requests)).not.toMatch(/@|https?:\/\//);
  });
});

describe('summary and gaps', () => {
  it('thin request: keeps every missing answer as a gap instead of inventing detail', async () => {
    const fx = byId('thin');
    const result = await summarise(
      fx,
      reply({
        oneLineAsk: 'Fix it',
        summary: ['The requester says something is broken.'],
        gaps: [
          { field: 'problem', issue: 'Does not say what is broken.', quote: 'It is broken' },
          { field: 'desired_outcome', issue: 'No outcome is described.', quote: null },
          { field: 'expected_benefit', issue: 'No benefit is described.', quote: null },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.gaps.map((g) => g.field)).toEqual([
        'problem',
        'desired_outcome',
        'expected_benefit',
      ]);
      expect(result.data.oneLineOutcome).toBeNull();
    }
    // The slip seen live on a 3B model: JSON keys as the issue and as a "quote". Those gaps go, the summary stays.
    const dump = await summarise(
      fx,
      reply({
        oneLineAsk: 'Fix it',
        gaps: [
          { field: 'desired_outcome', issue: 'desiredOutcome: null', quote: null },
          { field: 'problem', issue: 'Unclear.', quote: 'timingReason: Unknown' },
        ],
      }),
    );
    expect(dump.ok && dump.data.gaps).toEqual([]);
    const bareKey = await summarise(
      fx,
      reply({ gaps: [{ field: 'expected_benefit', issue: 'expectedBenefit', quote: null }] }),
    );
    expect(bareKey.ok && bareKey.data.gaps).toEqual([]);
    expect(dump.ok && dump.data.oneLineAsk).toBe('Fix it');
    // A model that fills the gap with an invented team and number is rejected outright.
    const invented = await summarise(fx, reply({ summary: ['The 12 person finance team reports it.'] }));
    expect(invented.ok).toBe(false);
  });

  it('rich request: accepts a grounded summary, rejects invented hours and drops an invented quote', async () => {
    const fx = byId('rich');
    const good = await summarise(
      fx,
      reply({
        oneLineAsk: 'Automate weekly invoice matching for EMEA finance',
        oneLineOutcome: 'Invoices match automatically and only exceptions need review.',
        summary: [
          'Finance matches about 200 supplier invoices by hand every week.',
          'It saves roughly 15 hours.',
        ],
        draftPublicSummary: 'Automate weekly invoice matching so finance only reviews exceptions.',
      }),
    );
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.data.draftPublicSummary).toMatch(/invoice matching/);

    expect((await summarise(fx, reply({ summary: ['Saves 40 hours a week.'] }))).ok).toBe(false);
    const quote = reply({ gaps: [{ field: 'problem', issue: 'Vague.', quote: 'uses SAP for matching' }] });
    const dropped = await summarise(fx, quote); // an unverifiable quote drops that gap only
    expect(dropped.ok && dropped.data.gaps).toEqual([]);
  });

  it('rich request: "does not specify" with no quote is dropped when the answer exists, kept when it quotes the vague part', async () => {
    const fx = byId('rich');
    const unbacked = await summarise(
      fx,
      reply({
        gaps: [{ field: 'expected_benefit', issue: 'Does not specify the expected benefit.', quote: null }],
      }),
    ); // the benefit is right there in the request
    expect(unbacked.ok && unbacked.data.gaps).toEqual([]);

    const backed = await summarise(
      fx,
      reply({
        gaps: [
          {
            field: 'expected_benefit',
            issue: 'Says "roughly" without a basis for the hours.',
            quote: 'Saves roughly 15 hours a week',
          },
        ],
      }),
    );
    expect(backed.ok && backed.data.gaps.map((g) => g.field)).toEqual(['expected_benefit']);
  });

  it('private request: never keeps a draft public summary', async () => {
    const fx = byId('private');
    const result = await summarise(fx, reply({ draftPublicSummary: 'Move approvals out of a spreadsheet.' }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.draftPublicSummary).not.toBeNull(); // the model may draft it...
      expect(publicDraft(fx.privateFields, result.data.draftPublicSummary)).toBeNull(); // ...the app never keeps it
    }
    expect(publicDraft([], 'Fine to keep.')).toBe('Fine to keep.');
  });

  it('timing-unknown request: timing is a rule-based gap, so the model never reports it', async () => {
    const fx = byId('timing_unknown');
    const flagged = await summarise(
      fx,
      reply({
        gaps: [{ field: 'timing', issue: 'Timing is unknown, so it cannot be planned.', quote: null }],
      }),
    );
    expect(flagged.ok && flagged.data.gaps).toEqual([]);
    // The rule still sees it: the request is exactly what the "Timing unknown" badge is for.
    expect(fx.input.timing).toBe('Unknown');

    const echo = await summarise(
      fx,
      reply({ gaps: [{ field: 'problem', issue: 'Unknown', quote: 'Unknown' }] }),
    );
    expect(echo.ok && echo.data.gaps).toEqual([]);
  });

  it('existing-work-unknown request: never guesses which work is meant, and leaves the flag to the rules', async () => {
    const fx = byId('existing_work_unknown');
    const flagged = await summarise(
      fx,
      reply({
        gaps: [
          { field: 'existing_work', issue: 'Does not say which approval work this changes.', quote: null },
        ],
      }),
    );
    expect(flagged.ok && flagged.data.gaps).toEqual([]);
    expect(fx.input.existingWorkRef).toBe('Unknown');
    // Naming a ticket the requester never mentioned is a hallucination: the number is not in the request.
    const guess = await summarise(fx, reply({ summary: ['This extends work tracked in ISP-9001.'] }));
    expect(guess.ok).toBe(false);
  });

  it('numbers trap: keeps the one figure the request gives and rejects any other', async () => {
    const fx = byId('numbers_trap');
    const good = await summarise(fx, reply({ summary: ['About 30 refunds a month are issued by hand.'] }));
    expect(good.ok).toBe(true);
    expect((await summarise(fx, reply({ summary: ['Affects 500 customers.'] }))).ok).toBe(false);
    expect((await summarise(fx, reply({ summary: ['Costs 1,200 a year.'] }))).ok).toBe(false);
  });

  it('survives code fences, one bad gap label, and one retry; fails cleanly on garbage', async () => {
    const fx = byId('timing_unknown');
    const fenced = await summarise(fx, '```json\n' + JSON.stringify(reply({})) + '\n```');
    expect(fenced.ok).toBe(true);

    const oddLabel = await summarise(
      fx,
      reply({ gaps: [{ field: 'budget', issue: 'No budget.', quote: null }] }),
    );
    expect(oddLabel.ok && oddLabel.data.gaps).toEqual([]);

    const garbage = await summarise(fx, 'I cannot help with that.');
    expect(garbage.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Related requests: the duplicate pair is found by rule, the unrelated request is not
// ---------------------------------------------------------------------------------------------------------------

const candidate = (fx: Fixture): RelatedCandidate => ({
  ref: fx.id,
  title: fx.input.title,
  problem: fx.input.problem,
  desiredOutcome: fx.input.desiredOutcome,
  ticketKeys: [],
});
const phrasesOfFixture = (fx: Fixture) =>
  phrasesOf(fx.input.title, fx.input.problem, fx.input.desiredOutcome);

describe('related requests', () => {
  it('the shared-phrase rule links exactly the duplicate pair among all ten requests', () => {
    const pairs: string[] = [];
    for (const [i, a] of requests.entries()) {
      for (const b of requests.slice(i + 1)) {
        if (sharedPhrases(phrasesOfFixture(a), phrasesOfFixture(b)).length > 0) pairs.push(`${a.id}+${b.id}`);
      }
    }
    expect(pairs).toEqual(['duplicate_a+duplicate_b']);
  });

  it('model verdicts: a quoted shared phrase passes, a phrase from only one request or a lone word does not', () => {
    const input = {
      subject: candidate(byId('duplicate_a')),
      candidates: [candidate(byId('duplicate_b')), candidate(byId('unrelated'))],
    };
    const run = (verdicts: object[]) => {
      const parsed = RelatedOutputSchema.parse({ verdicts });
      return cleanRelated(input, parsed).verdicts.map((v) => v.ref);
    };
    const v = (ref: string, sharedPhrase: string | null, verdict = 'same_problem') => ({
      ref,
      verdict,
      sharedPhrase,
      reason: 'They overlap.',
    });
    expect(run([v('duplicate_b', 'security flag')])).toEqual(['duplicate_b']);
    expect(run([v('unrelated', 'security flag')])).toEqual([]); // not in the unrelated request
    expect(run([v('unrelated', 'planning dashboard')])).toEqual([]); // not in the subject
    expect(run([v('duplicate_b', 'Zendesk')])).toEqual([]); // a single word never counts
    expect(run([v('duplicate_b', null), v('duplicate_b', 'security flag', 'different')])).toEqual([]);
    expect(() =>
      assertRelatedGrounded(input, RelatedOutputSchema.parse({ verdicts: [v('made_up', 'x y z')] })),
    ).toThrow(/Unknown candidate/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Function suggestion: against the real seed definitions the PMs provided
// ---------------------------------------------------------------------------------------------------------------

type SeedFunction = {
  label: string;
  description: string;
  metadata: { examples?: string[]; confused_with?: string };
};
const seed = JSON.parse(readFileSync('seed/picklists/picklists.json', 'utf8')) as {
  function: SeedFunction[];
};
const functions = seed.function
  .filter((f) => f.label !== 'Not sure')
  .map((f) => ({
    name: f.label,
    definition: f.description,
    examples: f.metadata.examples ?? [],
    confusedWith: f.metadata.confused_with ?? null,
  }));

describe('function suggestion', () => {
  const fx = byId('not_sure_function');
  const input: FunctionInput = {
    request: {
      title: fx.input.title,
      type: fx.input.type,
      problem: fx.input.problem,
      desiredOutcome: fx.input.desiredOutcome,
      expectedBenefit: fx.input.expectedBenefit,
    },
    functions,
  };
  const run = async (suggestions: object[]) => {
    const result = await runInsight({
      provider: new MockProvider(() => JSON.stringify({ suggestions })),
      system: FUNCTION_SYSTEM_PROMPT,
      promptVersion: FUNCTION_PROMPT_VERSION,
      input,
      schema: FunctionOutputSchema,
      clean: cleanFunction,
      validate: assertFunctionGrounded,
    });
    return result.ok ? result.data.suggestions.map((s) => s.function) : 'failed';
  };
  const onboarding = {
    function: 'Onboarding',
    requestQuote: 'onboarding teams cannot see which milestone',
    definitionQuote: 'onboarding teams through structured workflows',
    reason: 'Both are about onboarding teams seeing milestones.',
  };

  it('there are 17 Functions, each with a definition the model can quote', () => {
    expect(functions).toHaveLength(17);
    expect(functions.every((f) => (f.definition ?? '').split(' ').length > 4)).toBe(true);
  });

  it('accepts the right Function when both quotes are real and connected', async () => {
    expect(await run([onboarding])).toEqual(['Onboarding']);
  });

  it('suggests nothing for a wrong Function with real but unconnected quotes, invented quotes, or a made-up name', async () => {
    const billing = functions.find((f) => f.name === 'Billing')!;
    const billingQuote = billing.definition.split(' ').slice(1, 5).join(' ').replace(/,$/, '');
    expect(
      await run([
        {
          function: 'Billing',
          requestQuote: 'onboarding teams cannot see',
          definitionQuote: billingQuote,
          reason: 'x',
        },
      ]),
    ).toEqual([]);
    expect(await run([{ ...onboarding, requestQuote: 'merchants wait weeks to go live' }])).toEqual([]);
    expect(await run([{ ...onboarding, function: 'Merchant Onboarding' }])).toEqual([]);
  });
});
