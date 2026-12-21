import type { Prisma, PrismaClient } from '@prisma/client';
import type { AiInsightStatus, AiPanel } from '../../lib/schema/triage';
import type { StoredInsight } from './insights';

type Db = PrismaClient | Prisma.TransactionClient;

type SummaryData = {
  oneLineAsk: string | null;
  oneLineOutcome: string | null;
  summary: string[];
  draftPublicSummary: string | null;
};
type GapsData = { gaps: AiPanel['gaps'] };

const OFF: AiPanel = {
  enabled: false,
  summaryStatus: 'off',
  relatedStatus: 'off',
  summary: null,
  functionStatus: 'off',
  functionEligible: false,
  functionSuggestions: [],
  gaps: [],
  model: null,
  generatedAt: null,
};

/** A call an admin switched off keeps showing what it already made, and says "off" instead of waiting for more. */
const statusOf = (p: StoredInsight<unknown> | undefined, switchedOff = false): AiInsightStatus =>
  !p ? (switchedOff ? 'off' : 'pending') : p.status === 'ok' ? 'ready' : switchedOff ? 'off' : 'failed';

/**
 * The PM drawer's AI panel. With AI off nothing is read, so the drawer looks the same as before AI existed
 * apart from this panel. Only rows the app wrote (validated at write time) are read back.
 */
export async function loadAiPanel(
  db: Db,
  requestId: string,
  enabled: boolean,
  /** True while nobody has picked a Function for this request. */
  functionEligible: boolean,
  /** Calls an admin has switched off. */
  disabledKinds: readonly string[] = [],
): Promise<AiPanel> {
  if (!enabled) return OFF;
  const rows = await db.aiInsight.findMany({
    where: { requestId },
    select: { kind: true, payload: true, model: true, updatedAt: true },
  });
  const byKind = new Map(rows.map((r) => [r.kind, r]));
  const payload = <T>(kind: 'summary' | 'gaps' | 'related' | 'function') =>
    byKind.get(kind)?.payload as StoredInsight<T> | undefined;

  const summary = payload<SummaryData>('summary');
  const gaps = payload<GapsData>('gaps');
  const fn = payload<{ suggestions: AiPanel['functionSuggestions'] }>('function');
  const summaryRow = byKind.get('summary');
  return {
    enabled: true,
    summaryStatus: statusOf(summary, disabledKinds.includes('summary')),
    relatedStatus: statusOf(payload('related'), disabledKinds.includes('related')),
    summary:
      summary?.status === 'ok'
        ? {
            oneLineAsk: summary.data.oneLineAsk,
            oneLineOutcome: summary.data.oneLineOutcome,
            lines: summary.data.summary,
            draftPublicSummary: summary.data.draftPublicSummary,
          }
        : null,
    functionEligible,
    functionStatus: functionEligible ? statusOf(fn, disabledKinds.includes('function')) : 'off',
    functionSuggestions: functionEligible && fn?.status === 'ok' ? fn.data.suggestions : [],
    gaps: gaps?.status === 'ok' ? gaps.data.gaps : [],
    model: summaryRow?.model ?? null,
    generatedAt: summaryRow?.updatedAt.toISOString() ?? null,
  };
}
