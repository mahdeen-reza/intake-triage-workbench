import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { BoardIdea } from '../../../lib/schema/request';
import { REQUEST_TYPE_LABELS, boardStatusLabel } from '../../../lib/schema/request';
import { api, ApiError } from '@/lib/api';
import { formatDate, timingText } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/states/StatePanel';
import { VoteButton } from '@/components/ideas/VoteButton';
import {
  ClosedNote,
  duplicateVotesText,
  ideaTitle,
  isClosedStatus,
  NeedsInfoBadge,
  requestedBy,
} from '@/components/ideas/IdeaCard';

/** Public view of a published idea: exactly what every employee may see (idea-board projection). */
export function IdeaPage() {
  // The server accepts any case; the cache key must match the canonical ref votes are written under.
  const ref = useParams().ref?.toUpperCase();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ['idea', ref],
    queryFn: () => api<{ idea: BoardIdea }>(`/api/ideas/${ref}`),
    retry: false,
  });

  const back = (
    <button
      type="button"
      onClick={() => void navigate(-1)}
      className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"
    >
      <ArrowLeft className="size-4" aria-hidden /> Back
    </button>
  );

  if (query.isPending) return <p className="text-sm text-muted">Loading the request…</p>;
  if (query.isError) {
    const missing = query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className="flex flex-col gap-4">
        {back}
        <StatePanel
          tone={missing ? 'neutral' : 'error'}
          title={missing ? 'This request isn’t on the Request board' : 'The request couldn’t load'}
          action={
            <Button asChild variant="secondary">
              <Link to="/">Go to the Request board</Link>
            </Button>
          }
        >
          {missing ? 'It may not be published yet, or it was removed from the board.' : query.error.message}
        </StatePanel>
      </div>
    );
  }

  const idea = query.data.idea;
  const answers: Array<[string, string | null]> = [
    ['Problem', idea.problem],
    ['Desired outcome', idea.desiredOutcome],
    ['Expected benefit', idea.expectedBenefit],
  ];
  const shown = answers.filter(([, v]) => v);
  return (
    <article className="flex max-w-3xl flex-col gap-5">
      {back}
      <header className="flex items-start gap-5">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-sm text-muted">{idea.refCode}</p>
          <h1 className="text-2xl font-semibold">{ideaTitle(idea)}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <Badge className="text-ink">{boardStatusLabel(idea.status)}</Badge>
            <NeedsInfoBadge idea={idea} />
            {idea.status === 'planned' && idea.plannedQuarter && (
              <Badge>Planned for {idea.plannedQuarter}</Badge>
            )}
            {idea.releasedOn && <Badge>Released {formatDate(idea.releasedOn)}</Badge>}
            {duplicateVotesText(idea) && (
              <span className="text-sm text-muted">{duplicateVotesText(idea)}</span>
            )}
          </div>
        </div>
        <VoteButton
          refCode={idea.refCode}
          title={ideaTitle(idea)}
          voteCount={idea.voteCount}
          viewerHasVoted={idea.viewerHasVoted}
          size="lg"
          closed={isClosedStatus(idea.status)}
        />
      </header>

      {idea.publicSummary && <p className="text-base leading-relaxed">{idea.publicSummary}</p>}
      <ClosedNote idea={idea} />

      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
        <dt className="text-muted">Type</dt>
        <dd>{REQUEST_TYPE_LABELS[idea.type]}</dd>
        <dt className="text-muted">Function</dt>
        <dd>{idea.functionLabel}</dd>
        <dt className="text-muted">Business</dt>
        <dd>{idea.businessUnits.join(', ') || 'Unknown'}</dd>
        <dt className="text-muted">Region</dt>
        <dd>{idea.regions.join(', ') || 'Unknown'}</dd>
        <dt className="text-muted">Timing</dt>
        <dd>{timingText(idea.timing)}</dd>
        {idea.ticketKeys.length > 0 && (
          <>
            <dt className="text-muted">Ticket</dt>
            <dd>{idea.ticketKeys.join(', ')}</dd>
          </>
        )}
        <dt className="text-muted">Requested by</dt>
        <dd>{requestedBy(idea)}</dd>
      </dl>

      {shown.length > 0 && (
        <section className="flex flex-col gap-3 border-t border-line pt-4">
          {shown.map(([label, value]) => (
            <div key={label}>
              <h2 className="text-sm font-medium">{label}</h2>
              <p className="mt-0.5 whitespace-pre-wrap text-sm">{value}</p>
            </div>
          ))}
        </section>
      )}
    </article>
  );
}
