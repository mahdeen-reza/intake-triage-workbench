import { PgBoss } from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../lib/env';
import type { Logger } from '../../lib/logger';
import {
  CountingProvider,
  FUNCTION_PROMPT_VERSION,
  RELATED_PROMPT_VERSION,
  SUMMARY_PROMPT_VERSION,
  type AiProvider,
} from '../../lib/ai';
import { AiGate } from './gate';
import {
  generateFunction,
  generateRelated,
  generateSummary,
  suggestFunctionForDraft,
  type AiContext,
  type DraftFunctionResult,
} from './insights';

export type AiJobKind = 'summary' | 'related' | 'function';
/** Everything run for a request when it is submitted or a PM edits it. */
export const AI_JOB_KINDS: AiJobKind[] = ['summary', 'related', 'function'];
type JobData = { requestId: string; force?: boolean };

/**
 * What the rest of the app sees. Enqueueing never throws and never blocks, so submitting a request and every PM
 * action work the same whether AI is on, off or down.
 */
export interface AiJobs {
  /** AI is running: the deployment has it on, an admin has not switched it off, and the month's budget is not used up. */
  readonly enabled: boolean;
  /** Calls an admin has switched off. Their results are not made, and the drawer says so. */
  readonly disabledKinds: readonly AiJobKind[];
  /** Re-read the admin's settings now (after they are saved). */
  refreshSettings(): Promise<void>;
  /** A Function suggestion for a form being filled in: answered at once, never queued or stored. */
  suggestFunction(
    request: Parameters<typeof suggestFunctionForDraft>[1],
  ): Promise<DraftFunctionResult | { status: 'off' }>;
  /** Queue whatever this request is missing (nothing, if its insights are current). Never throws. */
  ensure(requestId: string): Promise<void>;
  enqueue(kinds: AiJobKind | AiJobKind[], requestId: string, opts?: { force?: boolean }): Promise<void>;
  stop(): Promise<void>;
}

export const noAiJobs: AiJobs = {
  enabled: false,
  disabledKinds: [],
  refreshSettings: async () => {},
  suggestFunction: async () => ({ status: 'off' }),
  ensure: async () => {},
  enqueue: async () => {},
  stop: async () => {},
};

const QUEUES: Record<AiJobKind, string> = {
  summary: 'ai-summary',
  related: 'ai-related',
  function: 'ai-function',
};
/** Opening the same request again soon after must not queue the same work twice. */
const ENSURE_COOLDOWN_MS = 10 * 60_000;

/** Where AI is worth running without anyone asking: open work, not closed or archived history. */
const ACTIVE_STATUSES = [
  'submitted',
  'in_triage',
  'needs_info',
  'approved',
  'planned',
  'in_progress',
] as const;

const PROMPT_VERSIONS: Record<AiJobKind, string> = {
  summary: SUMMARY_PROMPT_VERSION,
  related: RELATED_PROMPT_VERSION,
  function: FUNCTION_PROMPT_VERSION,
};

type StaleRow = {
  functionId: string | null;
  confirmedFunctionId: string | null;
  insights: Array<{ kind: string; model: string; promptVersion: string }>;
};
const staleSelect = {
  functionId: true,
  confirmedFunctionId: true,
  insights: { select: { kind: true, model: true, promptVersion: true } },
} as const;

/**
 * Which AI jobs a request still needs: an insight is missing, or came from a different model or prompt version.
 * Failed insights from the current model and prompt count as done (a PM can re-run those). A Function suggestion is
 * only wanted while nobody has picked a Function.
 */
export function staleKindsFor(row: StaleRow, model: string): AiJobKind[] {
  return AI_JOB_KINDS.filter((kind) => {
    if (kind === 'function' && (row.functionId !== null || row.confirmedFunctionId !== null)) return false;
    return !row.insights.some(
      (i) => i.kind === kind && i.model === model && i.promptVersion === PROMPT_VERSIONS[kind],
    );
  });
}

/** Postgres-backed queue (pg-boss): no Redis. pg-boss keeps its own tables in the `pgboss` schema. */
export async function startAiJobs(deps: {
  env: Env;
  prisma: PrismaClient;
  provider: AiProvider;
  logger: Logger;
}): Promise<AiJobs> {
  const { env, prisma, provider, logger } = deps;
  const gate = new AiGate(prisma, env, logger);
  await gate.start();
  // Every model call, including a retry, counts toward the monthly budget.
  const counted = new CountingProvider(provider, () => gate.recordCall());
  const ctx: AiContext = { prisma, provider: counted, logger };
  const boss = new PgBoss({ connectionString: env.DATABASE_URL, application_name: 'is-intake-ai-jobs' });
  boss.on('error', (err: Error) => logger.error({ err: { message: err.message } }, 'ai job queue error'));
  await boss.start();

  const run: Record<AiJobKind, typeof generateSummary> = {
    summary: generateSummary,
    related: generateRelated,
    function: generateFunction,
  };
  for (const kind of Object.keys(QUEUES) as AiJobKind[]) {
    // The runner already retries a bad answer once and records a failed insight, so queue retries cover an
    // unreachable model (a local model can take minutes to download on first start) and unexpected errors:
    // 30s, 1m, 2m, 4m, 8m, 16m.
    await boss.createQueue(QUEUES[kind], { retryLimit: 6, retryDelay: 30, retryBackoff: true });
    await boss.work<JobData>(QUEUES[kind], { batchSize: 5 }, async (jobs) => {
      for (const job of jobs) {
        // Queued before an admin switched this off, or before the budget ran out: finish it without a model call.
        // Nothing is lost: opening the request, an edit, or the next start fills it in once AI is back.
        if (!gate.allows(kind)) {
          logger.info({ kind, requestId: job.data.requestId }, 'ai job skipped: switched off or over budget');
          continue;
        }
        const outcome = await run[kind](ctx, job.data.requestId, { force: job.data.force });
        logger.info({ kind, requestId: job.data.requestId, outcome }, 'ai job finished');
      }
    });
  }

  const recently = new Map<string, number>();
  async function enqueue(kinds: AiJobKind | AiJobKind[], requestId: string, opts?: { force?: boolean }) {
    for (const kind of [kinds].flat()) {
      if (!gate.allows(kind)) continue;
      try {
        await boss.send(QUEUES[kind], { requestId, force: opts?.force } satisfies JobData);
      } catch (err) {
        logger.error(
          { kind, requestId, err: { message: (err as Error).message } },
          'could not enqueue ai job',
        );
      }
    }
  }

  return {
    get enabled() {
      return gate.enabled;
    },
    get disabledKinds() {
      return gate.disabledKinds;
    },
    refreshSettings: () => gate.refresh(),
    async suggestFunction(request) {
      if (!gate.allows('function')) return { status: 'off' };
      return suggestFunctionForDraft(ctx, request);
    },
    enqueue,
    async ensure(requestId) {
      try {
        const last = recently.get(requestId);
        if (last !== undefined && Date.now() - last < ENSURE_COOLDOWN_MS) return;
        const row = await prisma.request.findFirst({
          where: { id: requestId, deletedAt: null, status: { not: 'draft' } },
          select: staleSelect,
        });
        if (!row) return;
        const kinds = staleKindsFor(row, provider.model).filter((k) => gate.allows(k));
        if (kinds.length === 0) return;
        recently.set(requestId, Date.now());
        await enqueue(kinds, requestId);
      } catch (err) {
        logger.error({ requestId, err: { message: (err as Error).message } }, 'could not check ai insights');
      }
    },
    stop: async () => {
      gate.stop();
      await boss.stop({ graceful: true, timeout: 5000 });
    },
  };
}

/**
 * At start, queue AI for the newest open portal requests that lack current insights (first start with AI on, demo
 * data, a provider or prompt change), up to `limit`. Everything else (older requests, legacy imports, closed history)
 * is filled in when a PM opens it, or on submit and edit, so a deploy never queues hundreds of model calls.
 */
export async function enqueueMissingInsights(
  prisma: PrismaClient,
  jobs: AiJobs,
  current: { model: string; limit: number },
): Promise<number> {
  if (!jobs.enabled || current.limit <= 0) return 0;
  const rows = await prisma.request.findMany({
    where: { deletedAt: null, source: 'portal', status: { in: [...ACTIVE_STATUSES] } },
    orderBy: [{ submittedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    take: current.limit,
    select: { id: true, ...staleSelect },
  });
  let queued = 0;
  for (const row of rows) {
    const kinds = staleKindsFor(row, current.model);
    if (kinds.length === 0) continue;
    await jobs.enqueue(kinds, row.id);
    queued += kinds.length;
  }
  return queued;
}
