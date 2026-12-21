import { describe, expect, it, vi } from 'vitest';
import {
  AiUnavailableError,
  AnthropicProvider,
  BedrockProvider,
  MockProvider,
  RelatedOutputSchema,
  SUMMARY_PROMPT_VERSION,
  SUMMARY_SYSTEM_PROMPT,
  SummaryOutputSchema,
  assertRelatedGrounded,
  assertSummaryGrounded,
  cleanSummary,
  cleanFunction,
  cleanRelated,
  FunctionOutputSchema,
  createAiProvider,
  hashInput,
  phrasesOf,
  sharedPhrases,
  runInsight,
  type SummaryInput,
} from '../../src/lib/ai';
import { loadEnv } from '../../src/lib/env';

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };

const input: SummaryInput = {
  title: 'Automate invoice matching',
  type: 'new_capability',
  problem: 'Finance matches 200 invoices by hand every week.',
  desiredOutcome: null,
  expectedBenefit: null,
  timing: 'unknown',
  timingReason: null,
  existingWorkRef: null,
};

const summaryJob = (provider: MockProvider) => ({
  provider,
  system: SUMMARY_SYSTEM_PROMPT,
  promptVersion: SUMMARY_PROMPT_VERSION,
  input,
  schema: SummaryOutputSchema,
  clean: cleanSummary,
  validate: assertSummaryGrounded,
});

describe('createAiProvider', () => {
  it('returns null when AI is off, whatever else is set', () => {
    expect(createAiProvider(loadEnv({ ...base, AI_PROVIDER: 'bedrock' }))).toBeNull();
  });

  it('builds mock and bedrock providers and rejects missing configuration', () => {
    expect(createAiProvider(loadEnv({ ...base, AI_ENABLED: 'true', AI_PROVIDER: 'mock' }))?.name).toBe(
      'mock',
    );
    const bedrock = { ...base, AI_ENABLED: 'true', AI_PROVIDER: 'bedrock' };
    expect(() => createAiProvider(loadEnv(bedrock))).toThrow('AI_MODEL');
    expect(() => createAiProvider(loadEnv({ ...bedrock, AI_MODEL: 'm' }))).toThrow(
      'AWS_BEARER_TOKEN_BEDROCK',
    );
    expect(
      createAiProvider(loadEnv({ ...bedrock, AI_MODEL: 'm', AWS_BEARER_TOKEN_BEDROCK: 'k' }))?.name,
    ).toBe('bedrock');
    expect(() => createAiProvider(loadEnv({ ...base, AI_ENABLED: 'true' }))).toThrow('AI_PROVIDER');
    const anthropic = { ...base, AI_ENABLED: 'true', AI_PROVIDER: 'anthropic' };
    expect(() => createAiProvider(loadEnv(anthropic))).toThrow('AI_MODEL');
    expect(() => createAiProvider(loadEnv({ ...anthropic, AI_MODEL: 'claude-haiku-5-5' }))).toThrow(
      'ANTHROPIC_API_KEY',
    );
    const claude = createAiProvider(
      loadEnv({ ...anthropic, AI_MODEL: 'claude-haiku-5-5', ANTHROPIC_API_KEY: 'k' }),
    );
    expect(claude).toMatchObject({ name: 'anthropic', model: 'claude-haiku-5-5' });
    expect(() => createAiProvider(loadEnv({ ...base, AI_ENABLED: 'true', AI_PROVIDER: 'ollama' }))).toThrow(
      'AI_PROVIDER',
    );
  });
});

describe('runInsight', () => {
  it('runs the full pipeline on the mock provider and reports missing answers as gaps', async () => {
    const result = await runInsight(summaryJob(new MockProvider()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.gaps.map((g) => g.field)).toEqual(['desired_outcome', 'expected_benefit']);
    expect(result.promptVersion).toBe(SUMMARY_PROMPT_VERSION);
    expect(result.inputHash).toBe(hashInput(input));
  });

  it('retries once, then succeeds', async () => {
    const responder = vi
      .fn()
      .mockReturnValueOnce('not json')
      .mockReturnValueOnce(
        '```json\n{"oneLineAsk":null,"oneLineOutcome":null,"summary":[],"gaps":[],"draftPublicSummary":null}\n```',
      );
    const result = await runInsight(summaryJob(new MockProvider(responder)));
    expect(result.ok).toBe(true);
    expect(responder).toHaveBeenCalledTimes(2);
  });

  it('drops a gap with an invented field name but keeps the rest of the summary', async () => {
    const answer = JSON.stringify({
      oneLineAsk: 'Automate invoice matching',
      oneLineOutcome: null,
      summary: [],
      gaps: [
        { field: 'budget', issue: 'No budget given.', quote: null },
        { field: 'timing', issue: 'Timing is unknown.', quote: null }, // rule-based, never the model's call
        {
          field: 'problem',
          issue: 'Does not say which system holds the invoices.',
          quote: 'Finance matches 200 invoices by hand every week.',
        },
      ],
      draftPublicSummary: null,
    });
    const result = await runInsight(summaryJob(new MockProvider(() => answer)));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.gaps.map((g) => g.field)).toEqual(['problem']);
  });

  it('fails after one retry instead of throwing', async () => {
    const responder = vi.fn().mockReturnValue('{"oneLineAsk": 5}');
    const result = await runInsight(summaryJob(new MockProvider(responder)));
    expect(result.ok).toBe(false);
    expect(responder).toHaveBeenCalledTimes(2);
  });

  it('rejects an answer that invents numbers, but only drops a gap that quotes text not in the request', async () => {
    const invented = (extra: object) =>
      JSON.stringify({
        oneLineAsk: null,
        oneLineOutcome: null,
        summary: [],
        gaps: [],
        draftPublicSummary: null,
        ...extra,
      });
    const numbers = await runInsight(
      summaryJob(new MockProvider(() => invented({ summary: ['Saves 40 hours a week.'] }))),
    );
    expect(numbers.ok).toBe(false);
    const quote = await runInsight(
      summaryJob(
        new MockProvider(() =>
          invented({ gaps: [{ field: 'problem', issue: 'Vague', quote: 'finance uses SAP' }] }),
        ),
      ),
    );
    // One unverifiable quote costs that gap, not the whole summary.
    expect(quote.ok && quote.data.gaps).toEqual([]);
    const grounded = await runInsight(
      summaryJob(
        new MockProvider(() =>
          invented({
            summary: ['Finance matches 200 invoices by hand.'],
            gaps: [{ field: 'problem', issue: 'No system named', quote: 'Finance matches 200 invoices' }],
          }),
        ),
      ),
    );
    expect(grounded.ok).toBe(true);
  });
});

describe('related verdicts', () => {
  const subject = {
    ref: 'IS-REQ-0001',
    title: 'Flag compromised merchant accounts in Salesforce',
    problem: 'Support learns about compromised merchant accounts through chat.',
    desiredOutcome: null,
    ticketKeys: [],
  };
  const same = {
    ...subject,
    ref: 'IS-REQ-0002',
    title: 'Show the security flag in Zendesk',
    problem: 'Agents miss compromised merchant accounts because the flag is not shown.',
  };
  const generic = {
    ...subject,
    ref: 'IS-REQ-0003',
    title: 'Let merchants see open requests',
    problem: 'Merchants contact us for updates.',
  };
  const relatedInput = { subject, candidates: [same, generic] };
  const clean = (verdicts: object[]) => cleanRelated(relatedInput, RelatedOutputSchema.parse({ verdicts }));

  it('keeps a match only when the quoted phrase really is in both requests', () => {
    const kept = clean([
      {
        ref: 'IS-REQ-0002',
        verdict: 'same_problem',
        sharedPhrase: 'compromised merchant accounts',
        reason: 'Both are about compromised merchant accounts.',
      },
    ]);
    expect(kept.verdicts.map((v) => v.ref)).toEqual(['IS-REQ-0002']);
  });

  it('drops pairs that only share a common word, a phrase that is in just one request, or no phrase', () => {
    const dropped = clean([
      {
        ref: 'IS-REQ-0003',
        verdict: 'same_goal',
        sharedPhrase: 'merchants',
        reason: 'Both mention merchants.',
      },
      { ref: 'IS-REQ-0003', verdict: 'same_goal', sharedPhrase: 'through chat', reason: 'Chat.' },
      { ref: 'IS-REQ-0002', verdict: 'same_problem', sharedPhrase: null, reason: 'Similar.' },
      { ref: 'IS-REQ-0002', verdict: 'different', sharedPhrase: null, reason: '' },
    ]);
    expect(dropped.verdicts).toEqual([]);
  });

  it('drops candidates it was not given, the request itself and repeats; a malformed verdict does not sink the rest', () => {
    const phrase = 'compromised merchant accounts';
    const kept = clean([
      { ref: 'IS-REQ-0001', verdict: 'same_problem', sharedPhrase: phrase, reason: 'Itself.' },
      { ref: 'IS-REQ-9999', verdict: 'same_problem', sharedPhrase: phrase, reason: 'Made up.' },
      { ref: 'IS-REQ-0002', verdict: 'maybe', sharedPhrase: phrase, reason: 'Bad verdict.' },
      { ref: 'IS-REQ-0002', verdict: 'same_problem', sharedPhrase: phrase, reason: 'Good.' },
      { ref: 'IS-REQ-0002', verdict: 'same_goal', sharedPhrase: phrase, reason: 'Repeat.' },
    ]);
    expect(kept.verdicts.map((v) => [v.ref, v.reason])).toEqual([['IS-REQ-0002', 'Good.']]);
  });

  it('rejects an answer that names an unknown candidate if cleaning is skipped', () => {
    const bad = RelatedOutputSchema.parse({
      verdicts: [{ ref: 'IS-REQ-9999', verdict: 'same_goal', sharedPhrase: 'x', reason: 'x' }],
    });
    expect(() => assertRelatedGrounded(relatedInput, bad)).toThrow('Unknown candidate');
  });
});

describe('BedrockProvider', () => {
  it('calls the Converse API with a bearer token and returns the text', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ output: { message: { content: [{ text: '{"ok":true}' }] } } })),
      );
    const provider = new BedrockProvider(
      { region: 'us-west-2', model: 'a.b/c:1', apiKey: 'secret' },
      fetchMock,
    );
    await expect(provider.complete({ system: 's', user: 'u' })).resolves.toEqual({ text: '{"ok":true}' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://bedrock-runtime.us-west-2.amazonaws.com/model/a.b%2Fc%3A1/converse');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer secret');
  });

  it('does not leak the response body in errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('echoed request content', { status: 403 }));
    const provider = new BedrockProvider({ region: 'r', model: 'm', apiKey: 'k' }, fetchMock);
    await expect(provider.complete({ system: 's', user: 'u' })).rejects.toThrow(
      /^Bedrock request failed with status 403$/,
    );
  });
});

describe('AnthropicProvider', () => {
  const config = { model: 'claude-haiku-5-5', apiKey: 'sk-ant-secret' };
  const ok = (content: unknown[], stop_reason = 'end_turn') =>
    new Response(JSON.stringify({ content, stop_reason }));
  const call = (provider: AnthropicProvider) =>
    provider.complete({ system: 's', user: 'u', temperature: 0.1, maxTokens: 1024 });

  it('calls the Messages API with the key header and without temperature, which Claude Haiku 5.5 rejects', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok([{ type: 'text', text: '{"ok":true}' }]));
    await expect(call(new AnthropicProvider({ ...config, effort: 'low' }, fetchMock))).resolves.toEqual({
      text: '{"ok":true}',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('sk-ant-secret');
    expect(headers['anthropic-version']).toBeTruthy();
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      model: 'claude-haiku-5-5',
      system: 's',
      messages: [{ role: 'user', content: 'u' }],
      output_config: { effort: 'low' },
    });
    expect(body).not.toHaveProperty('temperature');
    // Thinking shares max_tokens, so a small request is raised to leave room for the answer.
    expect(body.max_tokens).toBeGreaterThanOrEqual(4096);
  });

  it('uses the model default effort when none is set', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok([{ type: 'text', text: 'x' }]));
    await call(new AnthropicProvider(config, fetchMock));
    expect(
      JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string),
    ).not.toHaveProperty('output_config');
  });

  it('reads only the text blocks, because thinking blocks can come first', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      ok([
        { type: 'thinking', thinking: '', signature: 'abc' },
        { type: 'text', text: '{"a":' },
        { type: 'text', text: '1}' },
      ]),
    );
    await expect(call(new AnthropicProvider(config, fetchMock))).resolves.toEqual({ text: '{"a":1}' });
  });

  it('reports rate limits, overload and an unreachable service as unavailable so the job retries', async () => {
    for (const status of [429, 500, 529]) {
      const provider = new AnthropicProvider(
        config,
        vi.fn().mockResolvedValue(new Response('x', { status })),
      );
      await expect(call(provider)).rejects.toBeInstanceOf(AiUnavailableError);
    }
    const down = new AnthropicProvider(config, vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(call(down)).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it('does not leak the response body or the key in errors', async () => {
    const body = JSON.stringify({
      error: { type: 'authentication_error', message: 'echoed request content' },
    });
    const provider = new AnthropicProvider(
      config,
      vi.fn().mockResolvedValue(new Response(body, { status: 401 })),
    );
    const error = await call(provider).catch((e: Error) => e);
    expect((error as Error).message).toBe('Anthropic request failed with status 401 (authentication_error)');
    expect((error as Error).message).not.toMatch(/echoed|sk-ant/);
  });

  it('fails clearly on a refusal, or when thinking used all the tokens and no answer was written', async () => {
    const refusal = new AnthropicProvider(config, vi.fn().mockResolvedValue(ok([], 'refusal')));
    await expect(call(refusal)).rejects.toThrow('declined');
    const cutOff = new AnthropicProvider(
      config,
      vi.fn().mockResolvedValue(ok([{ type: 'thinking', thinking: '', signature: 'a' }], 'max_tokens')),
    );
    await expect(call(cutOff)).rejects.toThrow('ran out of output tokens');
  });
});

describe('runInsight and an unavailable model', () => {
  it('lets runInsight stop at once on an unavailable model instead of retrying', async () => {
    const complete = vi.fn().mockRejectedValue(new AiUnavailableError('down'));
    const provider = { name: 'x', model: 'x', complete };
    const result = await runInsight({
      provider,
      system: SUMMARY_SYSTEM_PROMPT,
      promptVersion: SUMMARY_PROMPT_VERSION,
      input,
      schema: SummaryOutputSchema,
    });
    expect(result).toMatchObject({ ok: false, unavailable: true });
    expect(complete).toHaveBeenCalledTimes(1);
  });
});

describe('shared phrases', () => {
  const shared = (a: string, b: string) => sharedPhrases(phrasesOf(a), phrasesOf(b));

  it('never builds a phrase across two fields', () => {
    expect(
      sharedPhrases(phrasesOf('Alpha request', 'Problem one'), phrasesOf('Beta request', 'Problem two')),
    ).toEqual([]);
  });

  it('counts two content words in a row, never a single shared word', () => {
    expect(shared('Show the security flag in Zendesk', 'A clear security flag on the account')).toEqual([
      'security flag',
    ]);
    expect(shared('Merchants wait for updates', 'Let merchants see their requests')).toEqual([]);
  });

  it('ignores stop words and short words so filler never matches', () => {
    expect(shared('time to market for the new menu', 'we want the new menu to be faster')).toEqual([]);
    expect(shared('this should be done with the team', 'that should be done with the team')).toEqual([]);
  });
});

describe('function suggestions', () => {
  const functionInput = {
    request: {
      title: 'Show the security flag in Zendesk',
      type: 'new',
      problem: 'Agents cannot see the flag, so they miss compromised merchants.',
      desiredOutcome: null,
      expectedBenefit: null,
    },
    functions: [
      {
        name: 'Support',
        definition: 'Owns case handling, agent tooling and ticket workflows for merchants.',
        examples: ['Add a field to the Zendesk ticket sidebar'],
        confusedWith: null,
      },
      {
        name: 'Billing',
        definition: 'Owns invoices and payment collection from merchants.',
        examples: [],
        confusedWith: null,
      },
    ],
  };
  const clean = (suggestions: object[]) =>
    cleanFunction(functionInput, FunctionOutputSchema.parse({ suggestions })).suggestions.map(
      (s) => s.function,
    );
  const good = {
    function: 'Support',
    requestQuote: 'security flag in Zendesk',
    definitionQuote: 'Zendesk ticket sidebar',
    reason: 'x',
  };

  it('keeps a suggestion whose two quotes are real and connected, ignoring case and punctuation', () => {
    expect(clean([good])).toEqual(['Support']);
    expect(clean([{ ...good, definitionQuote: 'zendesk, TICKET sidebar' }])).toEqual(['Support']);
  });

  it('drops invented quotes, one-word quotes, unknown Functions, repeats and quotes that never touch', () => {
    expect(clean([{ ...good, requestQuote: 'something else entirely' }])).toEqual([]);
    expect(clean([{ ...good, definitionQuote: 'invoices' }])).toEqual([]);
    expect(clean([{ ...good, function: 'Made Up' }])).toEqual([]);
    expect(clean([good, good])).toEqual(['Support']);
    // Both quotes are real, but they share no content word, so they are not a reason.
    expect(clean([{ ...good, definitionQuote: 'agent tooling and ticket workflows' }])).toEqual([]);
  });

  it('keeps at most two, best first', () => {
    const billing = {
      function: 'Billing',
      requestQuote: 'compromised merchants',
      definitionQuote: 'collection from merchants',
      reason: 'x',
    };
    const third = { ...good, function: 'Billing' };
    expect(clean([good, billing, third])).toEqual(['Support', 'Billing']);
  });
});

describe('summary gaps', () => {
  const clean = (gaps: object[]) =>
    cleanSummary(
      input,
      SummaryOutputSchema.parse({
        oneLineAsk: null,
        oneLineOutcome: null,
        summary: [],
        gaps,
        draftPublicSummary: null,
      }),
    ).gaps.map((g) => g.issue);

  it('drops a gap that only repeats the request, and keeps one that says what is missing', () => {
    const quote = 'Finance matches 200 invoices by hand every week.';
    expect(
      clean([
        { field: 'problem', issue: quote, quote },
        { field: 'problem', issue: 'Finance matches 200 invoices', quote },
        { field: 'expected_benefit', issue: 'No benefit is described.', quote: null },
        { field: 'problem', issue: 'Does not say which system holds the invoices.', quote },
      ]),
    ).toEqual(['No benefit is described.', 'Does not say which system holds the invoices.']);
  });
});
