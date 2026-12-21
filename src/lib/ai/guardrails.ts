import { createHash } from 'node:crypto';
import { contentWords } from './phrases';
import type { FunctionOutput, RelatedOutput, SummaryOutput } from './schemas';
import type { FunctionInput, RelatedCandidate, RelatedInput, SummaryInput } from './types';

/** Stable hash of what is sent to the model. Unchanged input is never re-sent (BUILD_SPEC guardrail 6). */
export function hashInput(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

/** Models sometimes wrap JSON in code fences or prose. Take the outermost object. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON object in model output');
  return JSON.parse(text.slice(start, end + 1));
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

function sourceText(input: SummaryInput): string {
  return norm(
    [
      input.title,
      input.type,
      input.problem,
      input.desiredOutcome,
      input.expectedBenefit,
      input.timing,
      input.timingReason,
      input.existingWorkRef,
    ]
      .filter(Boolean)
      .join(' '),
  );
}

const numbersIn = (s: string) => s.match(/\d+(?:[.,]\d+)?/g) ?? [];

/**
 * Missing stays missing (BUILD_SPEC guardrail 2): output that quotes text, or cites numbers, that are not in the
 * request fails validation and is discarded.
 */
export function assertSummaryGrounded(input: SummaryInput, output: SummaryOutput): void {
  const source = sourceText(input);
  for (const gap of output.gaps) {
    if (gap.quote && !source.includes(norm(gap.quote))) {
      throw new Error(`Gap quote not found in request: "${gap.quote}"`);
    }
  }
  const generated = [
    output.oneLineAsk,
    output.oneLineOutcome,
    ...output.summary,
    output.draftPublicSummary,
    ...output.gaps.map((g) => g.issue),
  ].filter((s): s is string => Boolean(s));
  const sourceNumbers = new Set(numbersIn(source));
  for (const n of generated.flatMap(numbersIn)) {
    if (!sourceNumbers.has(n)) throw new Error(`Number not present in request: ${n}`);
  }
}

/** AI may only point at candidates it was given, and only once each. */
export function assertRelatedGrounded(input: RelatedInput, output: RelatedOutput): void {
  const allowed = new Set(input.candidates.map((c) => c.ref));
  const seen = new Set<string>();
  for (const v of output.verdicts) {
    if (!allowed.has(v.ref)) throw new Error(`Unknown candidate ref: ${v.ref}`);
    if (seen.has(v.ref)) throw new Error(`Duplicate candidate ref: ${v.ref}`);
    seen.add(v.ref);
  }
}

const MIN_PHRASE_CHARS = 8;
const MIN_PHRASE_WORDS = 2;
const textOf = (c: RelatedCandidate) =>
  norm([c.title, c.problem, c.desiredOutcome].filter(Boolean).join(' '));

/**
 * A match is kept only when the model said same_problem or same_goal AND quoted a phrase that really appears in
 * both requests. Candidates it was not given, repeats and "different" verdicts are dropped. This is the main
 * defence against a small model pairing requests that merely share a common word.
 */
export function cleanRelated(input: RelatedInput, output: RelatedOutput): RelatedOutput {
  const candidates = new Map(input.candidates.map((c) => [c.ref, c]));
  const subjectText = textOf(input.subject);
  const seen = new Set<string>();
  const verdicts = output.verdicts.filter((v) => {
    const candidate = candidates.get(v.ref);
    if (!candidate || seen.has(v.ref) || v.verdict === 'different') return false;
    seen.add(v.ref);
    const phrase = v.sharedPhrase ? norm(v.sharedPhrase) : '';
    return (
      phrase.length >= MIN_PHRASE_CHARS &&
      phrase.split(' ').length >= MIN_PHRASE_WORDS &&
      subjectText.includes(phrase) &&
      textOf(candidate).includes(phrase) &&
      v.reason.trim().length > 0
    );
  });
  return { verdicts: verdicts.slice(0, 5) };
}

const MIN_QUOTE_CHARS = 8;
const MIN_QUOTE_WORDS = 2;

/** A quote counts only if it is long enough to mean something and appears inside one field, word for word. */
function quotedIn(fields: Array<string | null | undefined>, quote: string): boolean {
  // Punctuation and case are ignored: a model that drops a comma has still copied the words.
  const plain = (s: string) =>
    norm(s)
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const q = plain(quote);
  return (
    q.length >= MIN_QUOTE_CHARS &&
    q.split(' ').length >= MIN_QUOTE_WORDS &&
    fields.some((f) => f && plain(f).includes(q))
  );
}

/**
 * Function suggestions are kept only when the Function exists in the list it was given AND both quotes are real:
 * the request quote appears in the request, the definition quote appears in that Function's definition or examples,
 * and the two quotes share a content word.
 * Anything else is dropped, so an unsure small model ends up suggesting nothing rather than something made up.
 */
export function cleanFunction(input: FunctionInput, output: FunctionOutput): FunctionOutput {
  const byName = new Map(input.functions.map((f) => [f.name, f]));
  const requestFields = [
    input.request.title,
    input.request.problem,
    input.request.desiredOutcome,
    input.request.expectedBenefit,
  ];
  const seen = new Set<string>();
  const suggestions = output.suggestions.filter((s) => {
    const fn = byName.get(s.function);
    if (!fn || seen.has(s.function)) return false;
    if (!quotedIn(requestFields, s.requestQuote)) return false;
    if (!quotedIn([fn.definition, ...fn.examples], s.definitionQuote)) return false;
    // The two quotes must be about the same thing: real quotes that never touch are not a reason.
    const requestWords = contentWords(s.requestQuote);
    if (![...contentWords(s.definitionQuote)].some((w) => requestWords.has(w))) return false;
    seen.add(s.function);
    return true;
  });
  return { suggestions: suggestions.slice(0, 2) };
}

export function assertFunctionGrounded(input: FunctionInput, output: FunctionOutput): void {
  const names = new Set(input.functions.map((f) => f.name));
  for (const s of output.suggestions) {
    if (!names.has(s.function)) throw new Error(`Unknown Function: ${s.function}`);
  }
}

const plainText = (s: string) =>
  norm(s)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Keeps only gaps a PM can trust:
 * - "missing" (no quote) is only believed when that answer really is empty. If the answer exists, the model must
 *   quote the part it calls vague, otherwise "does not specify..." is just an unbacked opinion;
 * - a quote must be in the request and the issue must say more than the quote;
 * - an issue must be a sentence for a person: a bare field name ("expectedBenefit") or "null" goes.
 * Dropping a gap is always safe; one bad gap never costs the whole summary.
 */
const answerOf = (input: SummaryInput, field: SummaryOutput['gaps'][number]['field']) =>
  ({
    title: input.title,
    problem: input.problem,
    desired_outcome: input.desiredOutcome,
    expected_benefit: input.expectedBenefit,
  })[field]?.trim() || null;

export function cleanSummary(input: SummaryInput, output: SummaryOutput): SummaryOutput {
  const source = sourceText(input);
  const gaps = output.gaps.filter((g) => {
    if (/\bnull\b/i.test(g.issue) || g.issue.trim().split(/\s+/).length < 3) return false; // not a sentence
    if (!g.quote) return !answerOf(input, g.field);
    if (!source.includes(norm(g.quote))) return false;
    const issue = plainText(g.issue);
    const quote = plainText(g.quote);
    return !(issue.includes(quote) || quote.includes(issue));
  });
  return { ...output, gaps };
}

/**
 * A draft public summary written from private answers could leak them once a PM publishes it as is, so any private
 * answer means no draft at all.
 */
export function publicDraft(privateFields: readonly string[], draft: string | null): string | null {
  return privateFields.length > 0 ? null : draft;
}
