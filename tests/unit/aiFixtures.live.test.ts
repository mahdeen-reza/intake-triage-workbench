/**
 * Live AI fixture run. Skipped unless AI_FIXTURES_LIVE=true, so CI never calls a model. Run it after a model, prompt or
 * provider change ("model change = env var + fixture run"). It runs the ten invented requests through the real
 * pipeline against the configured provider and checks invariants that hold for any model: nothing invented gets
 * through, nothing unrelated is matched, and no wrong Function is suggested. It also prints a table so a person can
 * judge quality. It does not assert that the model found every gap or match (a small model will not).
 *
 * It reads AI_PROVIDER, AI_MODEL and the provider's key from the environment, e.g. on your machine:
 *   AI_PROVIDER=anthropic AI_MODEL=claude-haiku-5-5 ANTHROPIC_API_KEY=... AI_FIXTURES_LIVE=true \
 *     npx vitest run --project unit tests/unit/aiFixtures.live.test.ts
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  FUNCTION_PROMPT_VERSION,
  FUNCTION_SYSTEM_PROMPT,
  FunctionOutputSchema,
  RELATED_PROMPT_VERSION,
  RELATED_SYSTEM_PROMPT,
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
  createAiProvider,
  runInsight,
  type FunctionInput,
  type RelatedCandidate,
  type SummaryInput,
} from '../../src/lib/ai';
import { loadEnv } from '../../src/lib/env';
import fixtures from '../fixtures/ai/requests.json';

type Fixture = { id: string; case: string; privateFields: string[]; input: SummaryInput };
const requests = fixtures.requests as Fixture[];
const byId = (id: string) => requests.find((r) => r.id === id)!;

const live = process.env.AI_FIXTURES_LIVE === 'true';
const TEST_TIMEOUT_MS = 15 * 60_000;

describe.skipIf(!live)('live model run', () => {
  const provider = live
    ? createAiProvider(loadEnv({ DATABASE_URL: 'unused', ...process.env, AI_ENABLED: 'true' }))!
    : null!;

  it(
    'summary and gaps: ten requests, nothing invented gets through',
    async () => {
      const rows: Array<Record<string, unknown>> = [];
      let ok = 0;
      for (const fx of requests) {
        const started = Date.now();
        const result = await runInsight({
          provider,
          system: SUMMARY_SYSTEM_PROMPT,
          promptVersion: SUMMARY_PROMPT_VERSION,
          input: fx.input,
          schema: SummaryOutputSchema,
          clean: cleanSummary,
          validate: assertSummaryGrounded,
        });
        // The model being unreachable is a setup problem, not a quality result.
        if (!result.ok) expect(result.unavailable, 'model unreachable').toBe(false);
        if (result.ok) ok += 1;
        rows.push({
          id: fx.id,
          result: result.ok ? 'ok' : 'rejected',
          gaps: result.ok ? result.data.gaps.map((g) => g.field).join(', ') || '-' : '',
          lines: result.ok ? result.data.summary.length : '',
          seconds: Math.round((Date.now() - started) / 1000),
        });
      }
      console.table(rows);
      console.log(`summary: ${ok}/${requests.length} accepted by the guardrails (model ${provider.model})`);
      expect(ok / requests.length).toBeGreaterThanOrEqual(0.7);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'related requests: the unrelated request is never matched to the duplicate pair',
    async () => {
      const candidate = (fx: Fixture): RelatedCandidate => ({
        ref: fx.id,
        title: fx.input.title,
        problem: fx.input.problem,
        desiredOutcome: fx.input.desiredOutcome,
        ticketKeys: [],
      });
      const subject = byId('duplicate_a');
      const input = {
        subject: candidate(subject),
        candidates: requests.filter((r) => r.id !== subject.id).map(candidate),
      };
      const result = await runInsight({
        provider,
        system: RELATED_SYSTEM_PROMPT,
        promptVersion: RELATED_PROMPT_VERSION,
        input,
        schema: RelatedOutputSchema,
        clean: cleanRelated,
        validate: assertRelatedGrounded,
      });
      if (!result.ok) expect(result.unavailable, 'model unreachable').toBe(false);
      const matches = result.ok ? result.data.verdicts.map((v) => v.ref) : [];
      console.log(
        `related for duplicate_a: ${matches.join(', ') || 'none'} (expected duplicate_b; model ${provider.model})`,
      );
      expect(matches).not.toContain('unrelated');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'function suggestion: never a clearly wrong Function for the onboarding request',
    async () => {
      const seed = JSON.parse(readFileSync('seed/picklists/picklists.json', 'utf8')) as {
        function: Array<{
          label: string;
          description: string;
          metadata: { examples?: string[]; confused_with?: string };
        }>;
      };
      const fx = byId('not_sure_function');
      const input: FunctionInput = {
        request: {
          title: fx.input.title,
          type: fx.input.type,
          problem: fx.input.problem,
          desiredOutcome: fx.input.desiredOutcome,
          expectedBenefit: fx.input.expectedBenefit,
        },
        functions: seed.function
          .filter((f) => f.label !== 'Not sure')
          .map((f) => ({
            name: f.label,
            definition: f.description,
            examples: f.metadata.examples ?? [],
            confusedWith: f.metadata.confused_with ?? null,
          })),
      };
      const result = await runInsight({
        provider,
        system: FUNCTION_SYSTEM_PROMPT,
        promptVersion: FUNCTION_PROMPT_VERSION,
        input,
        schema: FunctionOutputSchema,
        clean: cleanFunction,
        validate: assertFunctionGrounded,
      });
      if (!result.ok) expect(result.unavailable, 'model unreachable').toBe(false);
      const names = result.ok ? result.data.suggestions.map((s) => s.function) : [];
      console.log(
        `function for not_sure_function: ${names.join(', ') || 'none'} (expected Onboarding; model ${provider.model})`,
      );
      for (const name of names) expect(['Onboarding', 'Provisioning']).toContain(name);
    },
    TEST_TIMEOUT_MS,
  );
});
