import type { z } from 'zod';
import { extractJson, hashInput } from './guardrails';
import { AiUnavailableError, type AiProvider } from './types';

export type InsightResult<T> =
  | { ok: true; data: T; model: string; promptVersion: string; inputHash: string }
  | {
      ok: false;
      error: string;
      /** The model could not be reached: callers should retry later, not record a failed insight. */
      unavailable: boolean;
      model: string;
      promptVersion: string;
      inputHash: string;
    };

export interface InsightJob<T, I> {
  provider: AiProvider;
  system: string;
  promptVersion: string;
  input: I;
  schema: z.ZodType<T>;
  /** Drops unusable parts of an otherwise valid answer (for example a match the model was never given). */
  clean?: (input: I, output: T) => T;
  /** Throws when the parsed output is not grounded in the input. */
  validate?: (input: I, output: T) => void;
}

/**
 * One model call with the spec's guardrails: low temperature, JSON validated by Zod, grounding check,
 * one retry, then a failed result so the UI falls back to the original answers. Never throws. An unreachable
 * model is reported as `unavailable` straight away (a retry now would hit the same wall).
 */
export async function runInsight<T, I>(job: InsightJob<T, I>): Promise<InsightResult<T>> {
  const meta = {
    model: job.provider.model,
    promptVersion: job.promptVersion,
    inputHash: hashInput(job.input),
  };
  let lastError = 'unknown error';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { text } = await job.provider.complete({
        system: job.system,
        user: JSON.stringify(job.input),
        temperature: 0.1,
        maxTokens: 1024,
      });
      const parsed = job.schema.parse(extractJson(text));
      const data = job.clean ? job.clean(job.input, parsed) : parsed;
      job.validate?.(job.input, data);
      return { ok: true, data, ...meta };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (err instanceof AiUnavailableError)
        return { ok: false, error: lastError, unavailable: true, ...meta };
    }
  }
  return { ok: false, error: lastError, unavailable: false, ...meta };
}
