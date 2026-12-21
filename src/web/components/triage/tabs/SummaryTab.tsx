/**
 * Summary tab: AI summary (labelled AI; an off, pending or failed note when there is none), what is missing, the Function to assign,
 * the PM fields and the key facts.
 */
import { useId, type ReactNode } from 'react';
import { Link } from 'react-router';
import { RefreshCw } from 'lucide-react';
import { GAP_LABELS, NOT_SURE_LABEL, REQUEST_TYPE_LABELS } from '../../../../lib/schema/request';
import type { TriageDetail } from '../../../../lib/schema/triage';
import { actionError, useTriageAction } from '@/hooks/useTriage';
import { formatDate, timingText } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PmFieldsEditor } from '../PmFieldsEditor';
import { AiBadge, useAiRefresh } from '../ai';
import { ActionError } from '../decisions/ActionError';
import { announce } from '../decisions/announce';

export function SummaryTab({ detail }: { detail: TriageDetail }) {
  return (
    <div className="flex flex-col gap-7">
      <AiSummary detail={detail} />
      <Attention detail={detail} />
      <FunctionBlock detail={detail} />
      <Section title="PM fields">
        <PmFieldsEditor detail={detail} />
      </Section>
      <KeyFacts detail={detail} />
    </div>
  );
}

function Heading({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h3 id={id} className="text-sm font-semibold">
      {children}
    </h3>
  );
}

/** A titled block; the heading names the region for screen readers. */
function Section({
  title,
  aside,
  className,
  children,
}: {
  title: string;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn('flex flex-col gap-2', className)}>
      <div className="flex items-center gap-2">
        <Heading id={id}>{title}</Heading>
        {aside}
      </div>
      {children}
    </section>
  );
}

const AI_GAP_FIELDS: Record<string, string> = {
  title: 'Title',
  problem: 'Problem',
  desired_outcome: 'Desired outcome',
  expected_benefit: 'Expected benefit',
  timing: 'Timing',
  existing_work: 'Existing work',
};

/** AI summary and unclear details. Always labelled AI; the original answers stay the source of truth. */
function AiSummary({ detail }: { detail: TriageDetail }) {
  const { ai } = detail;
  const { busy, error, refresh } = useAiRefresh(detail);
  const rerun = (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="ml-auto"
      disabled={busy}
      aria-busy={busy}
      onClick={refresh}
    >
      <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} aria-hidden />
      {busy ? 'Working…' : 'Re-run AI'}
    </Button>
  );

  return (
    <Section
      title="AI summary"
      className="gap-2 rounded-md border border-dashed border-line px-4 py-3"
      aside={
        <>
          <AiBadge />
          {ai.enabled && ai.summaryStatus !== 'pending' && ai.summaryStatus !== 'off' && rerun}
        </>
      }
    >
      {!ai.enabled && (
        <p className="text-sm text-muted">
          AI is switched off. Read the original answers to triage this request.
        </p>
      )}
      {ai.enabled && ai.summaryStatus === 'pending' && (
        <p className="text-sm text-muted" role="status">
          AI is preparing a summary. Read the original answers in the meantime.
        </p>
      )}
      {ai.enabled && ai.summaryStatus === 'failed' && (
        <p className="text-sm text-muted">
          AI could not summarise this request. Read the original answers, or re-run AI.
        </p>
      )}
      {ai.summary && (
        <div className="flex flex-col gap-3">
          <dl className="flex flex-col gap-2 text-sm">
            <AiLine label="Ask" value={ai.summary.oneLineAsk} />
            <AiLine label="Outcome" value={ai.summary.oneLineOutcome} />
          </dl>
          {ai.summary.lines.length > 0 && (
            <ul className="list-disc pl-5 text-sm">
              {ai.summary.lines.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          )}
          {ai.gaps.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium">Missing or unclear details</p>
              <ul className="flex flex-col gap-1.5 text-sm">
                {ai.gaps.map((gap, i) => (
                  <li key={i}>
                    <Badge className="mr-2 border-gap/60 text-gap">
                      {AI_GAP_FIELDS[gap.field] ?? gap.field}
                    </Badge>
                    {gap.issue}
                    {gap.quote && <q className="ml-1 text-muted">{gap.quote}</q>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {ai.summary.draftPublicSummary && (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">Draft public summary</p>
              <p className="text-sm">{ai.summary.draftPublicSummary}</p>
              <p className="text-xs text-muted">Not saved. Copy it into the public summary if it is right.</p>
            </div>
          )}
          <p className="text-xs text-muted">
            Written by AI{ai.model ? ` (${ai.model})` : ''}. It can be wrong: check it against the original
            answers.
          </p>
        </div>
      )}
      {ai.enabled && ai.functionEligible && <FunctionSuggestion detail={detail} />}
      {error && <p className="text-sm text-gap">{actionError(error)}</p>}
    </Section>
  );
}

/** AI Function routing help: two verified quotes per suggestion, applied only by a PM's own click. */
function FunctionSuggestion({ detail }: { detail: TriageDetail }) {
  const { ai, card } = detail;
  const action = useTriageAction(card.refCode);
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3">
      <p className="text-sm font-medium">Suggested Function</p>
      {ai.functionStatus === 'pending' && (
        <p className="text-sm text-muted" role="status">
          AI is checking which Function fits.
        </p>
      )}
      {ai.functionStatus === 'failed' && (
        <p className="text-sm text-muted">AI could not suggest a Function. Re-run AI to try again.</p>
      )}
      {ai.functionStatus === 'ready' && ai.functionSuggestions.length === 0 && (
        <p className="text-sm text-muted">
          AI found no clear match, so it is not guessing. Choose the Function from the definitions.
        </p>
      )}
      {ai.functionSuggestions.length > 0 && (
        <ol className="flex flex-col gap-3">
          {ai.functionSuggestions.map((s, i) => (
            <li
              key={s.functionId}
              className="flex flex-col gap-1 rounded-md border border-line px-3 py-2 text-sm"
            >
              <div className="flex items-center gap-2">
                <span className="font-medium">{s.label}</span>
                <Badge>{i === 0 ? 'Best match' : 'Runner-up'}</Badge>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="ml-auto"
                  disabled={action.isPending}
                  onClick={() =>
                    action.mutate(
                      { kind: 'edit', body: { confirmedFunctionId: s.functionId } },
                      { onSuccess: () => announce(`Function set to ${s.label}.`) },
                    )
                  }
                >
                  Set as Function<span className="sr-only">: {s.label}</span>
                </Button>
              </div>
              <p>{s.reason}</p>
              <p className="text-xs text-muted">
                In this request: <q>{s.requestQuote}</q>
              </p>
              <p className="text-xs text-muted">
                In the {s.label} definition: <q>{s.definitionQuote}</q>
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function AiLine({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex gap-2">
      <dt className="w-16 shrink-0 text-muted">{label}</dt>
      <dd>{value ?? <span className="text-muted">Not stated</span>}</dd>
    </div>
  );
}

/** Rule-based gaps and, for legacy requests, why the import flagged it for review. */
function Attention({ detail }: { detail: TriageDetail }) {
  const { card } = detail;
  const action = useTriageAction(card.refCode);
  const isLegacy = card.source === 'legacy';
  const showReview = isLegacy && (card.needsReview || detail.pm.legacyReviewedAt);
  if (card.gaps.length === 0 && !showReview) return null;

  return (
    <Section title="Needs attention" className="gap-3">
      {card.gaps.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm text-muted">Missing information</p>
          <ul className="flex flex-wrap gap-1.5">
            {card.gaps.map((gap) => (
              <li key={gap}>
                <Badge className="border-gap/60 text-gap">{GAP_LABELS[gap]}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
      {showReview && (
        <div className="flex flex-col gap-2 rounded-md border border-line px-3 py-2.5">
          <p className="text-sm font-medium">Legacy review</p>
          {card.needsReview ? (
            <>
              {card.reviewReasons.length > 0 ? (
                <ul className="list-disc pl-5 text-sm">
                  {card.reviewReasons.map((reason) => (
                    <li key={reason} className="text-gap">
                      <span className="text-ink">{reason}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm">The import flagged this request for a PM to check.</p>
              )}
              <p className="text-xs text-muted">
                Check it, fix what you can, then mark it reviewed. It leaves the Needs review view.
              </p>
              <ActionError refCode={card.refCode} error={action.error} onReloaded={() => action.reset()} />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="self-start"
                disabled={action.isPending}
                aria-busy={action.isPending}
                onClick={() =>
                  action.mutate(
                    { kind: 'review' },
                    { onSuccess: () => announce('Marked reviewed. It has left the Needs review view.') },
                  )
                }
              >
                Mark reviewed
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted">Reviewed on {formatDate(detail.pm.legacyReviewedAt)}.</p>
          )}
        </div>
      )}
    </Section>
  );
}

function FunctionBlock({ detail }: { detail: TriageDetail }) {
  const submitted = detail.answers.submittedFunction || NOT_SURE_LABEL;
  const submittedNotSure = submitted === NOT_SURE_LABEL;
  const confirmed = detail.pm.confirmedFunctionId
    ? (detail.pm.confirmedFunction ?? 'No longer available')
    : null;
  return (
    <Section title="Function">
      <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[11rem_1fr]">
        <dt className="text-muted">Requester chose</dt>
        <dd className={cn(submittedNotSure && 'font-medium text-gap')}>{submitted}</dd>
        <dt className="text-muted">Confirmed by a PM</dt>
        <dd>
          {confirmed ?? (
            <>
              <span className="font-medium text-gap">Not confirmed</span>
              <span className="text-muted"> · Assign it under PM fields.</span>
            </>
          )}
        </dd>
      </dl>
    </Section>
  );
}

function KeyFacts({ detail }: { detail: TriageDetail }) {
  const { card, answers, pm } = detail;
  const timing = card.source === 'legacy' && card.timingRaw ? card.timingRaw : timingText(answers.timing);
  const none = <span className="text-muted">None</span>;
  const list = (values: string[]) => (values.length ? values.join(', ') : none);

  const facts: Array<[string, ReactNode] | null> = [
    [
      'Requester',
      <>
        {card.requesterName && <span>{card.requesterName}, </span>}
        <a href={`mailto:${card.requesterEmail}`} className="underline underline-offset-4">
          {card.requesterEmail}
        </a>
      </>,
    ],
    ['Department', answers.department ?? <span className="text-muted">Not given</span>],
    [
      'Submitted',
      card.submittedAt ? formatDate(card.submittedAt) : <span className="text-muted">Unknown</span>,
    ],
    ['Type', REQUEST_TYPE_LABELS[card.type]],
    card.type !== 'new'
      ? [
          'Existing work',
          answers.existingWorkUnknown ? (
            <span className="font-medium text-gap">Unknown</span>
          ) : (
            (answers.existingWorkRef ?? <span className="text-muted">Not given</span>)
          ),
        ]
      : null,
    [
      'Timing',
      <>
        <span className={cn(answers.timing.kind === 'unknown' && 'font-medium text-gap')}>{timing}</span>
        {answers.timingReason && (
          <span className="mt-0.5 block whitespace-pre-wrap text-muted">{answers.timingReason}</span>
        )}
      </>,
    ],
    ['Business units', list(answers.businessUnits)],
    ['Regions', list(answers.regions)],
    ['Votes', <span className="tabular-nums">{card.voteCount}</span>],
    [
      'Request board',
      pm.isPublished ? (
        <>
          Published{pm.publishedAt ? ` on ${formatDate(pm.publishedAt)}` : ''}
          {pm.publicSummary && (
            <span className="mt-0.5 block whitespace-pre-wrap text-muted">{pm.publicSummary}</span>
          )}
        </>
      ) : (
        'Not published'
      ),
    ],
    ['Ticket keys', list(pm.ticketKeys)],
    ['Planned quarter', pm.plannedQuarter ?? <span className="text-muted">Not set</span>],
    ['Assigned PM', pm.assignedPm ?? <span className="text-muted">Nobody yet</span>],
    card.status === 'rejected' || card.status === 'cancelled'
      ? [
          'Reason',
          pm.decisionReason ? <span className="whitespace-pre-wrap">{pm.decisionReason}</span> : none,
        ]
      : null,
    pm.publicReason
      ? ['Public reason', <span className="whitespace-pre-wrap">{pm.publicReason}</span>]
      : null,
    pm.duplicateOf
      ? [
          'Merged into',
          <Link to={`/triage/${pm.duplicateOf.refCode}`} className="underline underline-offset-4">
            {pm.duplicateOf.refCode}
            {pm.duplicateOf.title ? `: ${pm.duplicateOf.title}` : ''}
          </Link>,
        ]
      : null,
    card.status === 'needs_info'
      ? [
          'Open question',
          pm.openQuestion ? (
            <span className="whitespace-pre-wrap">{pm.openQuestion}</span>
          ) : (
            <span className="text-muted">No question recorded</span>
          ),
        ]
      : null,
  ];

  return (
    <Section title="Key facts">
      <dl className="flex flex-col divide-y divide-line text-sm">
        {facts
          .filter((f): f is [string, ReactNode] => f !== null)
          .map(([label, value]) => (
            <div key={label} className="grid gap-1 py-2 sm:grid-cols-[11rem_1fr] sm:gap-4">
              <dt className="text-muted">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
      </dl>
    </Section>
  );
}
