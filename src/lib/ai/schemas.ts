import { z } from 'zod';

/**
 * Fields the AI may call unclear. Timing and existing work are rule-based gaps (BUILD_SPEC "Gap indicators"), so the
 * model never judges them; an unknown field name from a model is dropped.
 */
export const GAP_FIELDS = ['title', 'problem', 'desired_outcome', 'expected_benefit'] as const;

/** Small models sometimes emit one malformed item. Drop it (and any excess) rather than losing the whole answer. */
function lenientArray<T extends z.ZodType>(item: T, max: number) {
  return z.array(z.unknown()).transform((items) =>
    items
      .flatMap((i) => {
        const parsed = item.safeParse(i);
        return parsed.success ? [parsed.data as z.output<T>] : [];
      })
      .slice(0, max),
  );
}

const GapSchema = z.object({
  field: z.enum(GAP_FIELDS),
  issue: z.string().max(240),
  /** Exact text from the request that the issue refers to; must exist in the input. */
  quote: z.string().max(240).nullable(),
});

/** Call 1 output. Nullable text means "not stated": the model must never guess. */
export const SummaryOutputSchema = z.object({
  oneLineAsk: z.string().max(200).nullable(),
  oneLineOutcome: z.string().max(200).nullable(),
  summary: z.array(z.string().max(240)).max(3),
  gaps: lenientArray(GapSchema, 8),
  draftPublicSummary: z.string().max(280).nullable(),
});
export type SummaryOutput = z.infer<typeof SummaryOutputSchema>;

export const RELATED_VERDICTS = ['same_problem', 'same_goal', 'different'] as const;

const VerdictSchema = z.object({
  ref: z.string().min(1),
  verdict: z.enum(RELATED_VERDICTS),
  /** Must appear in both requests (checked in code). */
  sharedPhrase: z.string().max(160).nullable(),
  reason: z.string().max(240),
});

/** Call 2 output: one verdict per candidate. Only the accepted ones are kept after cleaning. */
export const RelatedOutputSchema = z.object({ verdicts: lenientArray(VerdictSchema, 20) });
export type RelatedOutput = z.infer<typeof RelatedOutputSchema>;

const FunctionSuggestionSchema = z.object({
  function: z.string().min(1),
  /** Must appear in the request (checked in code). */
  requestQuote: z.string().min(1).max(240),
  /** Must appear in that Function's definition or examples (checked in code). */
  definitionQuote: z.string().min(1).max(240),
  reason: z.string().min(1).max(240),
});

/** Call 3 output: up to two Function suggestions, each backed by two verified quotes. */
export const FunctionOutputSchema = z.object({ suggestions: lenientArray(FunctionSuggestionSchema, 4) });
export type FunctionOutput = z.infer<typeof FunctionOutputSchema>;
