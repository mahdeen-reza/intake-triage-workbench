import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Lock, X } from 'lucide-react';
import type { OwnerHistoryStep, OwnerRequest } from '../../../lib/schema/request';
import { OWNER_STATUS_LABELS, REQUEST_TYPE_LABELS } from '../../../lib/schema/request';
import { QUESTION_MAX } from '../../../lib/schema/triage';
import { api, ApiError } from '@/lib/api';
import { useAnswerQuestion } from '@/hooks/useTriage';
import { formatDate, timingText } from '@/lib/format';
import { statusColor } from '@/lib/statusColor';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/states/StatePanel';
import { Counter, TextArea } from '@/components/form/fields';
import { announce } from '@/components/triage/decisions/announce';

const CLOSED = new Set(['delivered', 'rejected', 'cancelled', 'duplicate', 'archived']);
type Tab = 'all' | 'open' | 'closed';

/** What each status means to the person who asked (the legend beside the list). */
const LEGEND: Array<[string, string, string]> = [
  ['in_triage', 'Under review', 'A PM is reviewing it. They may ask you for more information.'],
  ['needs_info', 'Needs info', 'A PM asked you a question. Answer it to move forward.'],
  ['approved', 'Accepted', 'IS said yes. No quarter yet.'],
  ['planned', 'Planned', 'Scheduled for a quarter.'],
  ['in_progress', 'In progress', 'Being built.'],
  ['delivered', 'Delivered', 'Shipped.'],
  ['rejected', 'Rejected or merged', 'Closed during review, with a reason.'],
  ['cancelled', 'Cancelled', 'Stopped after a yes, with a reason.'],
];

/** /requests/mine: your requests and drafts, newest first (BUILD_SPEC "Screens"). */
export function MyRequestsPage() {
  const query = useQuery({
    queryKey: ['my-requests'],
    queryFn: () => api<{ requests: OwnerRequest[] }>('/api/requests/mine'),
  });
  const [tab, setTab] = useState<Tab>('all');
  const all = query.data?.requests ?? [];
  const counts = {
    all: all.length,
    closed: all.filter((r) => CLOSED.has(r.status)).length,
    open: all.filter((r) => !CLOSED.has(r.status)).length,
  };
  const shown = all.filter((r) => tab === 'all' || (tab === 'closed') === CLOSED.has(r.status));

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">My requests</h1>
          <p className="mt-1 text-sm text-text-2">Everything you’ve asked IS for, and where it stands.</p>
        </div>
      </div>

      {query.isPending && <p className="text-sm text-muted">Loading your requests…</p>}
      {query.isError && (
        <StatePanel
          tone="error"
          title="Your requests couldn't load"
          action={
            <Button variant="secondary" onClick={() => void query.refetch()}>
              Try again
            </Button>
          }
        >
          {query.error.message}
        </StatePanel>
      )}
      {query.data && query.data.requests.length === 0 && (
        <StatePanel title="You haven’t asked IS for anything yet">
          Choose New request to start. Describe the problem briefly; you’ll see if someone has already asked
          for it.
        </StatePanel>
      )}
      {query.data && query.data.requests.length > 0 && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="flex min-w-0 flex-col gap-3">
            <div role="group" aria-label="Show requests" className="flex w-fit gap-1 rounded-lg bg-lane p-1">
              {(['all', 'open', 'closed'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                  className={cn(
                    'min-h-9 rounded-md px-4 text-sm font-medium capitalize text-muted-lane',
                    tab === t && 'bg-surface text-ink shadow-[0_1px_2px_rgba(25,21,19,.08)]',
                  )}
                >
                  {t} <span className="ml-1 text-text-2">{counts[t]}</span>
                </button>
              ))}
            </div>
            {shown.length === 0 ? (
              <p className="text-sm text-muted">Nothing here.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {shown.map((r) => (
                  <li key={r.refCode}>
                    <RequestRow request={r} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <aside aria-labelledby="legend" className="rounded-lg border border-line bg-surface p-4">
            <h2 id="legend" className="text-[15px] font-semibold">
              What the statuses mean
            </h2>
            <dl className="mt-3 flex flex-col gap-2.5 text-[13px]">
              {LEGEND.map(([id, label, text]) => (
                <div key={id} className="flex gap-2.5">
                  <span
                    aria-hidden
                    className="mt-1.5 size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: statusColor(id) }}
                  />
                  <div>
                    <dt className="font-semibold">{label}</dt>
                    <dd className="text-text-2">{text}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </aside>
        </div>
      )}
    </div>
  );
}

type Step = { label: string; state: 'done' | 'current' | 'todo' | 'stopped' };

/** The progress track: Submitted, then the steps the request has reached. Closed requests stop where they ended. */
function progress(r: OwnerRequest): Step[] {
  const at = r.status;
  const stopped = at === 'rejected' || at === 'cancelled' || at === 'duplicate';
  const accepted = ['approved', 'planned', 'in_progress', 'delivered'].includes(at);
  const planned = ['planned', 'in_progress', 'delivered'].includes(at);
  const done = [
    true,
    !stopped && at !== 'submitted',
    r.isPublished && !stopped,
    !stopped && accepted,
    !stopped && planned,
    at === 'delivered',
  ];
  const labels = ['Submitted', 'In triage', 'Published', 'Accepted', 'Planned', 'Delivered'];
  const steps: Step[] = labels.map((label, i) => ({ label, state: done[i] ? 'done' : 'todo' }));
  if (stopped) {
    steps[1] = { label: OWNER_STATUS_LABELS[at], state: 'stopped' };
    return steps;
  }
  const last = done.lastIndexOf(true);
  steps[last] = { ...steps[last]!, state: 'current' };
  return steps;
}

function ProgressTrack({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
      {steps.map((step, i) => (
        <li key={`${step.label}-${i}`} className="flex items-center gap-1.5">
          {i > 0 && <span aria-hidden className="h-px w-3 bg-line-strong" />}
          <span
            aria-hidden
            className={cn(
              'grid size-4 place-items-center rounded-full border-2 border-line-strong text-white',
              step.state === 'done' && 'border-navy bg-navy',
              step.state === 'current' && 'border-accent bg-surface',
              step.state === 'stopped' && 'border-muted bg-muted',
            )}
          >
            {step.state === 'done' && <Check className="size-2.5" strokeWidth={3} />}
            {step.state === 'stopped' && <X className="size-2.5" strokeWidth={3} />}
            {step.state === 'current' && <span className="size-1.5 rounded-full bg-accent" />}
          </span>
          <span className={cn(step.state === 'todo' ? 'text-muted' : 'font-semibold text-ink')}>
            {step.label}
            {step.state === 'current' && <span className="sr-only"> (current step)</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

const PILL: Partial<Record<OwnerRequest['status'], string>> = {
  submitted: 'bg-blue-tint text-link',
  in_triage: 'bg-blue-tint text-link',
  needs_info: 'bg-accent-tint text-accent-strong',
};

function RequestRow({ request: r }: { request: OwnerRequest }) {
  const isDraft = r.status === 'draft';
  // Lives on the row, not the form: after answering, the question (and the form) go away on refetch.
  const answer = useAnswerQuestion(r.refCode);
  const answers: Array<[string, string | null, string]> = [
    ['Problem', r.problem, 'problem'],
    ['Desired outcome', r.desiredOutcome, 'desired_outcome'],
    ['Expected benefit', r.expectedBenefit, 'expected_benefit'],
  ];
  const tags = isDraft
    ? []
    : [
        r.functionLabel,
        ...r.regions,
        r.timing ? timingText(r.timing) : null,
        r.type ? REQUEST_TYPE_LABELS[r.type] : null,
      ];
  return (
    <article className="flex flex-col gap-3 rounded-lg border border-line bg-surface px-5 py-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted">
            {r.refCode}
            {r.submittedAt
              ? `, submitted ${formatDate(r.submittedAt)}`
              : isDraft
                ? `, saved ${formatDate(r.updatedAt)}`
                : ''}
          </p>
          <h2 className="mt-0.5 text-[17px] font-semibold leading-snug">
            {r.title ?? (isDraft ? 'Untitled draft' : 'Untitled request')}
          </h2>
        </div>
        <span
          className={cn(
            'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold',
            PILL[r.status] ?? 'bg-tag text-text-2',
          )}
        >
          {OWNER_STATUS_LABELS[r.status]}
        </span>
      </header>

      {!isDraft && <ProgressTrack steps={progress(r)} />}

      {r.openQuestion && (
        <div className="flex flex-col gap-2 rounded-md bg-accent-tint px-3.5 py-3 text-sm text-accent-deep">
          <p className="whitespace-pre-wrap">
            <span className="font-semibold">An IS PM asks: </span>
            {r.openQuestion}
          </p>
          {r.status === 'needs_info' && <AnswerForm answer={answer} />}
        </div>
      )}
      {answer.isError && (
        <p role="alert" className="text-sm font-medium text-gap">
          {answerError(answer.error)}
        </p>
      )}
      {answer.isSuccess && !r.openQuestion && (
        <p className="text-sm">Answer sent. The request is back with the IS team.</p>
      )}
      {r.decisionReason && (
        <p className="rounded-md bg-tag px-3.5 py-3 text-sm text-text-2">
          <span className="font-semibold">Reason: </span>
          {r.decisionReason}
        </p>
      )}
      {!isDraft && r.isPublished && (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-blue-tint px-3.5 py-3 text-sm">
          <span>
            On the Request board, {r.voteCount} {r.voteCount === 1 ? 'vote' : 'votes'} so far.
          </span>
          <Link to={`/ideas/${r.refCode}`} className="font-semibold text-link underline">
            View on the board
          </Link>
        </p>
      )}

      {tags.some(Boolean) && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Details">
          {tags.filter(Boolean).map((t) => (
            <li key={t}>
              <Badge>{t}</Badge>
            </li>
          ))}
        </ul>
      )}

      {!isDraft && r.history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted hover:text-ink">Show history</summary>
          <ol className="mt-2 flex flex-col gap-1">
            {r.history.map((step, i) => (
              <li key={i} className="flex flex-wrap gap-x-2">
                <span>{historyLabel(step, r)}</span>
                <span className="text-muted">{formatDate(step.at)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}

      {!isDraft && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted hover:text-ink">Your answers</summary>
          <dl className="mt-2 flex flex-col gap-2">
            <div>
              <dt className="text-xs text-muted">Your department</dt>
              <dd>{r.department ?? <span className="text-muted">Not given</span>}</dd>
            </div>
            {answers.map(([label, value, key]) => (
              <div key={key}>
                <dt className="flex items-center gap-1.5 text-xs text-muted">
                  {label}
                  {r.privateFields.includes(key) && (
                    <span className="flex items-center gap-1 text-ink">
                      <Lock className="size-3" aria-hidden /> Private
                    </span>
                  )}
                </dt>
                <dd className="whitespace-pre-wrap">
                  {value ?? <span className="text-muted">Not given</span>}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      {isDraft && <DraftActions refCode={r.refCode} />}
    </article>
  );
}

function historyLabel(step: OwnerHistoryStep, r: OwnerRequest): string {
  if (step.kind === 'published') return 'Published';
  if (step.kind === 'unpublished') return 'Removed from the Request board';
  const label = OWNER_STATUS_LABELS[step.status];
  if (step.status === 'planned' && r.plannedQuarter) return `${label} (${r.plannedQuarter})`;
  if (step.status === 'delivered' && r.releasedOn) return `${label} (released ${formatDate(r.releasedOn)})`;
  return label;
}

function answerError(error: Error): string {
  if (error instanceof ApiError && error.status === 409)
    return 'This request is no longer waiting for an answer.';
  return error.message || "Your answer couldn't be sent. Try again.";
}

function AnswerForm({ answer }: { answer: ReturnType<typeof useAnswerQuestion> }) {
  const id = useId();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (answer.isPending) return;
    const value = text.trim();
    if (!value) return setError('Write your answer.');
    if (value.length > QUESTION_MAX) return setError(`Keep this to ${QUESTION_MAX} characters or fewer.`);
    setError(null);
    answer.mutate(value, {
      onSuccess: () => {
        setText('');
        announce('Answer sent. The request is back with the IS team.');
      },
    });
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-xs font-medium">
          Your answer
        </label>
        <Counter value={text} max={QUESTION_MAX} />
      </div>
      <TextArea
        id={id}
        rows={3}
        required
        aria-required
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        maxLength={QUESTION_MAX}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (error) setError(null);
        }}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs font-medium text-gap">
          {error}
        </p>
      )}
      <Button
        type="submit"
        size="sm"
        className="self-start"
        disabled={answer.isPending}
        aria-busy={answer.isPending}
      >
        {answer.isPending ? 'Sending…' : 'Send answer'}
      </Button>
    </form>
  );
}

function DraftActions({ refCode }: { refCode: string }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const discard = useMutation({
    mutationFn: () => api(`/api/requests/${refCode}/draft`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['my-requests'] }),
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild size="sm">
        <Link to={`/submit/${refCode}`}>Continue draft</Link>
      </Button>
      {confirming ? (
        <>
          <span className="text-sm">Discard this draft for good?</span>
          <Button size="sm" variant="secondary" onClick={() => discard.mutate()} disabled={discard.isPending}>
            {discard.isPending ? 'Discarding…' : 'Discard'}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
          Discard draft
        </Button>
      )}
      {discard.isError && <span className="text-sm text-gap">{discard.error.message}</span>}
    </div>
  );
}
