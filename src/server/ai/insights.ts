/**
 * AI insights for PMs (BUILD_SPEC "AI layer"). Both calls read request content only, write only to ai_insights
 * and request_relations (as *suggested* matches), and never touch a human-owned field. Every function here is
 * safe to run twice: unchanged input is skipped by hash, and PM decisions on a relation are never overwritten.
 */
import { Prisma, type InsightKind, type PrismaClient } from '@prisma/client';
import {
  RELATED_PROMPT_VERSION,
  RELATED_SYSTEM_PROMPT,
  RelatedOutputSchema,
  SUMMARY_PROMPT_VERSION,
  SUMMARY_SYSTEM_PROMPT,
  SummaryOutputSchema,
  assertFunctionGrounded,
  assertRelatedGrounded,
  cleanFunction,
  FUNCTION_PROMPT_VERSION,
  FUNCTION_SYSTEM_PROMPT,
  FunctionOutputSchema,
  type FunctionOutput,
  cleanRelated,
  assertSummaryGrounded,
  cleanSummary,
  hashInput,
  phrasesOf,
  publicDraft,
  sharedPhrases,
  runInsight,
  type AiProvider,
  type InsightResult,
  type FunctionInput,
  type RelatedCandidate,
  type RelatedInput,
  type SummaryInput,
} from '../../lib/ai';
import type { Logger } from '../../lib/logger';
import { searchRequestIds } from '../search/ideas';

const CANDIDATE_LIMIT = 20;
/** A small model judging 20 candidates is slow and sloppy; it sees the best-ranked few. */
const JUDGE_LIMIT = 8;
const CANDIDATE_TEXT_MAX = 600;
const QUERY_MAX = 300;

export type AiContext = { prisma: PrismaClient; provider: AiProvider; logger: Logger };
export type JobOutcome = 'done' | 'skipped' | 'failed';

/** The model could not be reached. Thrown so the queue retries with backoff; no failed insight is stored. */
export class AiUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiUnavailable';
  }
}

const clip = (s: string | null, max: number) => (s && s.length > max ? s.slice(0, max) : s);
const blank = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

const sourceSelect = {
  id: true,
  refCode: true,
  status: true,
  deletedAt: true,
  title: true,
  type: true,
  problem: true,
  desiredOutcome: true,
  expectedBenefit: true,
  privateFields: true,
  timingKind: true,
  timingReason: true,
  targetDate: true,
  targetCycle: { select: { label: true } },
  existingWorkRef: true,
  existingWorkUnknown: true,
  ticketKeys: true,
  functionId: true,
  confirmedFunctionId: true,
} satisfies Prisma.RequestSelect;
type Source = Prisma.RequestGetPayload<{ select: typeof sourceSelect }>;

async function loadSource(prisma: PrismaClient, requestId: string): Promise<Source | null> {
  const row = await prisma.request.findUnique({ where: { id: requestId }, select: sourceSelect });
  // Drafts belong to their author alone: no AI reads them.
  return row && !row.deletedAt && row.status !== 'draft' ? row : null;
}

function timingText(row: Source): string | null {
  switch (row.timingKind) {
    case 'quarter':
      return row.targetCycle ? `Target quarter: ${row.targetCycle.label}` : 'Target quarter';
    case 'date':
      return row.targetDate ? `Target date: ${row.targetDate.toISOString().slice(0, 10)}` : 'Target date';
    case 'unknown':
      return 'Unknown';
    case 'none':
      return 'No timing constraint';
    default:
      return null;
  }
}

/** The exact payload sent to the model: request content only, never people (BUILD_SPEC guardrail 4). */
export function summaryInputFrom(row: Source): SummaryInput {
  return {
    title: blank(row.title),
    type: row.type,
    problem: blank(row.problem),
    desiredOutcome: blank(row.desiredOutcome),
    expectedBenefit: blank(row.expectedBenefit),
    timing: timingText(row),
    timingReason: blank(row.timingReason),
    existingWorkRef: row.existingWorkUnknown ? 'Unknown' : blank(row.existingWorkRef),
  };
}

// ------------------------------------------------------------------------------------------------
// Stored shape. The envelope lets the UI tell "no insight yet" from "the model failed".
// ------------------------------------------------------------------------------------------------

export type StoredInsight<T> =
  { status: 'ok'; data: T } | { status: 'failed'; error: string; failedAt: string };

async function isFresh(
  ctx: AiContext,
  requestId: string,
  kind: InsightKind,
  meta: { inputHash: string; promptVersion: string },
): Promise<boolean> {
  const current = await ctx.prisma.aiInsight.findUnique({
    where: { requestId_kind: { requestId, kind } },
    select: { inputHash: true, promptVersion: true, model: true, payload: true },
  });
  return (
    !!current &&
    current.inputHash === meta.inputHash &&
    current.promptVersion === meta.promptVersion &&
    current.model === ctx.provider.model &&
    (current.payload as { status?: string } | null)?.status === 'ok'
  );
}

async function store(
  ctx: AiContext,
  requestId: string,
  kind: InsightKind,
  result: Pick<InsightResult<unknown>, 'model' | 'promptVersion' | 'inputHash'>,
  payload: StoredInsight<unknown>,
) {
  const data = {
    payload: payload as Prisma.InputJsonValue,
    model: result.model,
    promptVersion: result.promptVersion,
    inputHash: result.inputHash,
  };
  await ctx.prisma.aiInsight.upsert({
    where: { requestId_kind: { requestId, kind } },
    create: { requestId, kind, ...data },
    update: data,
  });
}

const failure = (error: string): StoredInsight<never> => ({
  status: 'failed',
  error: error.slice(0, 200),
  failedAt: new Date().toISOString(),
});

// ------------------------------------------------------------------------------------------------
// Call 1: summary and gaps
// ------------------------------------------------------------------------------------------------

export async function generateSummary(
  ctx: AiContext,
  requestId: string,
  opts: { force?: boolean } = {},
): Promise<JobOutcome> {
  const row = await loadSource(ctx.prisma, requestId);
  if (!row) return 'skipped';
  const input = summaryInputFrom(row);
  const inputHash = hashInput(input);
  if (
    !opts.force &&
    (await isFresh(ctx, requestId, 'summary', { inputHash, promptVersion: SUMMARY_PROMPT_VERSION }))
  ) {
    return 'skipped';
  }

  const result = await runInsight({
    provider: ctx.provider,
    system: SUMMARY_SYSTEM_PROMPT,
    promptVersion: SUMMARY_PROMPT_VERSION,
    input,
    schema: SummaryOutputSchema,
    clean: cleanSummary,
    validate: assertSummaryGrounded,
  });

  if (!result.ok && result.unavailable) throw new AiUnavailable(result.error);
  if (!result.ok) {
    ctx.logger.warn(
      { requestId, model: result.model, promptVersion: result.promptVersion },
      'ai summary failed',
    );
    await store(ctx, requestId, 'summary', result, failure(result.error));
    // Gaps from an earlier run would sit beside a summary that no longer exists.
    await ctx.prisma.aiInsight.deleteMany({ where: { requestId, kind: 'gaps' } });
    return 'failed';
  }

  const { gaps, draftPublicSummary, ...summary } = result.data;
  const safeDraft = publicDraft(row.privateFields, draftPublicSummary);
  await store(ctx, requestId, 'summary', result, {
    status: 'ok',
    data: { ...summary, draftPublicSummary: safeDraft },
  });
  await store(ctx, requestId, 'gaps', result, { status: 'ok', data: { gaps } });
  return 'done';
}

// ------------------------------------------------------------------------------------------------
// Call 2: related requests
// ------------------------------------------------------------------------------------------------

const candidateFrom = (row: Source): RelatedCandidate => ({
  ref: row.refCode,
  title: blank(row.title),
  problem: clip(blank(row.problem), CANDIDATE_TEXT_MAX),
  desiredOutcome: clip(blank(row.desiredOutcome), CANDIDATE_TEXT_MAX),
  ticketKeys: row.ticketKeys,
});

/** Full-text and trigram matches, plus any request sharing a ticket key. PMs can see all of them. */
async function findCandidates(prisma: PrismaClient, subject: Source): Promise<Source[]> {
  const query = [subject.title, subject.problem].filter(Boolean).join(' ').slice(0, QUERY_MAX);
  const [searchIds, ticketRows] = await Promise.all([
    searchRequestIds(prisma, query, CANDIDATE_LIMIT + 1),
    subject.ticketKeys.length
      ? prisma.request.findMany({
          where: { ticketKeys: { hasSome: subject.ticketKeys }, deletedAt: null, status: { not: 'draft' } },
          select: { id: true },
          take: CANDIDATE_LIMIT,
        })
      : Promise.resolve([]),
  ]);
  const ids = [...new Set([...ticketRows.map((r) => r.id), ...searchIds])]
    .filter((id) => id !== subject.id)
    .slice(0, CANDIDATE_LIMIT);
  if (ids.length === 0) return [];
  const rows = await prisma.request.findMany({
    where: { id: { in: ids }, deletedAt: null, status: { not: 'draft' } },
    select: sourceSelect,
  });
  const order = new Map(ids.map((id, i) => [id, i]));
  return rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

type Suggestion = { otherId: string; method: 'ai' | 'ticket_link' | 'search'; reason: string };

const PHRASE_MATCH_LIMIT = 3;
const phrasesIn = (c: RelatedCandidate) => phrasesOf(c.title, c.problem, c.desiredOutcome);

const sharedKeys = (a: string[], b: string[]) => a.filter((k) => b.includes(k));

export async function generateRelated(
  ctx: AiContext,
  requestId: string,
  opts: { force?: boolean } = {},
): Promise<JobOutcome> {
  const subject = await loadSource(ctx.prisma, requestId);
  if (!subject) return 'skipped';
  const found = await findCandidates(ctx.prisma, subject);

  // A shared ticket key is a fact, not a judgement: matched by rule, never sent to the model.
  const ticket = found
    .map((row) => ({ row, keys: sharedKeys(subject.ticketKeys, row.ticketKeys) }))
    .filter((m) => m.keys.length > 0);
  const ticketIds = new Set(ticket.map((m) => m.row.id));

  // Two or more content words in a row that both requests use: a text rule, also with no model. Best matches first.
  const subjectPhrases = phrasesIn(candidateFrom(subject));
  const phrased = found
    .filter((row) => !ticketIds.has(row.id))
    .map((row) => ({ row, shared: sharedPhrases(subjectPhrases, phrasesIn(candidateFrom(row))) }))
    .filter((m) => m.shared.length > 0)
    .sort((a, b) => b.shared.length - a.shared.length)
    .slice(0, PHRASE_MATCH_LIMIT);
  const phrasedIds = new Set(phrased.map((m) => m.row.id));

  const toJudge = found
    .filter((row) => !ticketIds.has(row.id) && !phrasedIds.has(row.id))
    .slice(0, JUDGE_LIMIT);

  const input: RelatedInput = { subject: candidateFrom(subject), candidates: toJudge.map(candidateFrom) };
  const ticketMatches = ticket.map((m) => ({ ref: m.row.refCode, keys: m.keys }));
  const phraseMatches = phrased.map((m) => ({ ref: m.row.refCode, shared: m.shared }));
  const inputHash = hashInput({ input, ticketMatches, phraseMatches });

  if (
    !opts.force &&
    (await isFresh(ctx, requestId, 'related', { inputHash, promptVersion: RELATED_PROMPT_VERSION }))
  ) {
    return 'skipped';
  }

  const suggestions: Suggestion[] = ticket.map((m) => ({
    otherId: m.row.id,
    method: 'ticket_link',
    reason: `Shares ticket ${m.keys.length > 1 ? 'keys' : 'key'} ${m.keys.join(', ')}.`,
  }));
  for (const m of phrased) {
    const quoted = m.shared.slice(0, 2).map((p) => `"${p}"`);
    suggestions.push({
      otherId: m.row.id,
      method: 'search',
      reason: `Both mention ${quoted.join(' and ')}.`,
    });
  }
  const meta = { model: ctx.provider.model, promptVersion: RELATED_PROMPT_VERSION, inputHash };
  let stored: unknown[] = [
    ...ticketMatches.map((m) => ({ ref: m.ref, verdict: 'shared_ticket_key', keys: m.keys })),
    ...phraseMatches.map((m) => ({ ref: m.ref, verdict: 'shared_phrase', phrases: m.shared })),
  ];

  if (toJudge.length > 0) {
    const result = await runInsight({
      provider: ctx.provider,
      system: RELATED_SYSTEM_PROMPT,
      promptVersion: RELATED_PROMPT_VERSION,
      input,
      schema: RelatedOutputSchema,
      clean: cleanRelated,
      validate: assertRelatedGrounded,
    });
    if (!result.ok && result.unavailable) throw new AiUnavailable(result.error);
    if (!result.ok) {
      ctx.logger.warn(
        { requestId, model: result.model, promptVersion: result.promptVersion },
        'ai related failed',
      );
      await store(ctx, requestId, 'related', result, failure(result.error));
      return 'failed';
    }
    const idByRef = new Map(toJudge.map((c) => [c.refCode, c.id]));
    for (const v of result.data.verdicts) {
      const otherId = idByRef.get(v.ref);
      if (!otherId) continue;
      suggestions.push({
        otherId,
        method: 'ai',
        reason: `${v.reason.trim()} ("${v.sharedPhrase}" appears in both.)`.slice(0, 480),
      });
    }
    stored = [...stored, ...result.data.verdicts];
  }

  await ctx.prisma.$transaction(async (tx) => {
    // Retire our own suggestions (AI or text rule) from an earlier run that no longer hold. Anything a PM acted on is kept.
    await tx.requestRelation.deleteMany({
      where: {
        requestId,
        method: { in: ['ai', 'search'] },
        status: 'suggested',
        relatedId: { notIn: suggestions.map((s) => s.otherId) },
      },
    });
    for (const { otherId, method, reason } of suggestions) {
      const existing = await tx.requestRelation.findFirst({
        where: {
          OR: [
            { requestId, relatedId: otherId },
            { requestId: otherId, relatedId: requestId },
          ],
        },
        select: { id: true, status: true, method: true },
      });
      if (!existing) {
        await tx.requestRelation.create({ data: { requestId, relatedId: otherId, method, reason } });
      } else if (existing.status === 'suggested' && existing.method === method) {
        // Only refresh a suggestion nobody has acted on, and only our own kind. Confirmed or dismissed pairs are
        // PM decisions, and legacy suggestions keep their own reason.
        await tx.requestRelation.update({ where: { id: existing.id }, data: { reason } });
      }
    }
  });
  await store(ctx, requestId, 'related', meta, { status: 'ok', data: { matches: stored } });
  return 'done';
}

// ------------------------------------------------------------------------------------------------
// Call 3: Function suggestion (only for requests still marked "Not sure")
// ------------------------------------------------------------------------------------------------

/** A request is routed by a human as soon as someone picked a Function: the submitter or a PM. */
export const needsFunctionSuggestion = (row: {
  functionId: string | null;
  confirmedFunctionId: string | null;
}) => row.functionId === null && row.confirmedFunctionId === null;

async function loadFunctions(prisma: PrismaClient) {
  const rows = await prisma.picklistItem.findMany({
    where: { list: 'function', isActive: true },
    orderBy: { sort: 'asc' },
    select: { id: true, label: true, description: true, metadata: true },
  });
  return rows.map((r) => {
    const meta = (r.metadata ?? {}) as { examples?: unknown; confused_with?: unknown };
    return {
      id: r.id,
      name: r.label,
      definition: blank(r.description),
      examples: Array.isArray(meta.examples)
        ? meta.examples.filter((e): e is string => typeof e === 'string')
        : [],
      confusedWith: typeof meta.confused_with === 'string' ? meta.confused_with : null,
    };
  });
}

/**
 * One Function run. The checks drop any proposal whose quotes are not real, which is what stops an invented Function
 * reaching anyone, but a model that merely paraphrased a quote then looks the same as a model with nothing to say.
 * So when the model proposed something and every proposal was dropped, ask once more before accepting "no suggestion".
 * The checks are unchanged: a second answer must pass them in full.
 */
async function runFunctionInsight(ctx: AiContext, input: FunctionInput) {
  const attempt = async () => {
    let proposed = 0;
    const result = await runInsight({
      provider: ctx.provider,
      system: FUNCTION_SYSTEM_PROMPT,
      promptVersion: FUNCTION_PROMPT_VERSION,
      input,
      schema: FunctionOutputSchema,
      clean: (i, o) => {
        proposed = o.suggestions.length;
        return cleanFunction(i, o);
      },
      validate: assertFunctionGrounded,
    });
    return { result, proposed };
  };
  const first = await attempt();
  if (first.result.ok && first.proposed === 0) {
    ctx.logger.info({ model: first.result.model }, 'ai function: the model proposed no Function');
  }
  if (!first.result.ok || first.result.data.suggestions.length > 0 || first.proposed === 0)
    return first.result;
  ctx.logger.info(
    { model: first.result.model, proposed: first.proposed, kept: 0 },
    'ai function proposals failed the quote checks; asking once more',
  );
  const second = await attempt();
  if (second.result.ok && second.result.data.suggestions.length === 0 && second.proposed > 0) {
    ctx.logger.info(
      { model: second.result.model, proposed: second.proposed, kept: 0 },
      'ai function proposals failed the quote checks again; no suggestion',
    );
  }
  return second.result;
}

export async function generateFunction(
  ctx: AiContext,
  requestId: string,
  opts: { force?: boolean } = {},
): Promise<JobOutcome> {
  const row = await loadSource(ctx.prisma, requestId);
  if (!row || !needsFunctionSuggestion(row)) return 'skipped';
  const functions = await loadFunctions(ctx.prisma);
  if (functions.length === 0) return 'skipped';

  const input: FunctionInput = {
    request: {
      title: blank(row.title),
      type: row.type,
      problem: blank(row.problem),
      desiredOutcome: blank(row.desiredOutcome),
      expectedBenefit: blank(row.expectedBenefit),
    },
    functions: functions.map(({ name, definition, examples, confusedWith }) => ({
      name,
      definition,
      examples,
      confusedWith,
    })),
  };
  const inputHash = hashInput(input);
  if (
    !opts.force &&
    (await isFresh(ctx, requestId, 'function', { inputHash, promptVersion: FUNCTION_PROMPT_VERSION }))
  ) {
    return 'skipped';
  }

  const result = await runFunctionInsight(ctx, input);
  if (!result.ok && result.unavailable) throw new AiUnavailable(result.error);
  if (!result.ok) {
    ctx.logger.warn(
      { requestId, model: result.model, promptVersion: result.promptVersion },
      'ai function failed',
    );
    await store(ctx, requestId, 'function', result, failure(result.error));
    return 'failed';
  }

  await store(ctx, requestId, 'function', result, {
    status: 'ok',
    data: { suggestions: resolveSuggestions(functions, result.data) },
  });
  return 'done';
}

/** Resolve names to ids here, so the UI never has to trust a model-supplied id. */
function resolveSuggestions(functions: Array<{ id: string; name: string }>, data: FunctionOutput) {
  const idByName = new Map(functions.map((f) => [f.name, f.id]));
  return data.suggestions.map((s) => ({
    functionId: idByName.get(s.function)!,
    label: s.function,
    requestQuote: s.requestQuote,
    definitionQuote: s.definitionQuote,
    reason: s.reason,
  }));
}

export type DraftFunctionResult =
  { status: 'ok'; suggestions: ReturnType<typeof resolveSuggestions> } | { status: 'failed' | 'unavailable' };

/**
 * A Function suggestion for the person filling in the form. Same prompt and checks as the PM one (two real quotes,
 * a real Function), but for a request that does not exist yet: nothing is read from or written to the database
 * apart from the Function definitions, and the answer goes only to the person who asked. Their own Function choice is
 * deliberately not sent, so the model judges the wording alone.
 */
export async function suggestFunctionForDraft(
  ctx: AiContext,
  request: FunctionInput['request'],
): Promise<DraftFunctionResult> {
  const functions = await loadFunctions(ctx.prisma);
  if (functions.length === 0) return { status: 'failed' };
  const result = await runFunctionInsight(ctx, {
    request,
    functions: functions.map(({ name, definition, examples, confusedWith }) => ({
      name,
      definition,
      examples,
      confusedWith,
    })),
  });
  if (!result.ok) {
    ctx.logger.warn(
      { model: result.model, unavailable: result.unavailable },
      'draft function suggestion failed',
    );
    return { status: result.unavailable ? 'unavailable' : 'failed' };
  }
  return { status: 'ok', suggestions: resolveSuggestions(functions, result.data) };
}
