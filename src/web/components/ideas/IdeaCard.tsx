import { Link } from 'react-router';
import type { BoardIdea } from '../../../lib/schema/request';
import type { RequestStatus } from '../../../lib/schema/request';
import { BOARD_CLOSED_STATUSES, UNKNOWN_LABEL } from '../../../lib/schema/request';
import { Badge } from '@/components/ui/badge';
import { cardFacts } from './cardFacts';
import { VoteButton } from './VoteButton';

export const ideaTitle = (idea: BoardIdea) => idea.title ?? `Untitled request (${idea.refCode})`;

export const isClosedStatus = (status: RequestStatus) =>
  (BOARD_CLOSED_STATUSES as readonly RequestStatus[]).includes(status);

export const NeedsInfoBadge = ({ idea }: { idea: BoardIdea }) =>
  idea.status === 'needs_info' ? <Badge className="text-ink">Needs info</Badge> : null;

/** Closed requests: the public reason (rejected/cancelled) or the original a duplicate was merged into. */
export function ClosedNote({ idea }: { idea: BoardIdea }) {
  if (idea.mergedInto) {
    const { refCode, title } = idea.mergedInto;
    return (
      <p className="text-sm">
        Merged into{' '}
        {title === null ? (
          refCode
        ) : (
          <Link
            to={`/ideas/${refCode}`}
            className="underline decoration-line underline-offset-4 hover:decoration-ink"
          >
            {refCode}
          </Link>
        )}
      </p>
    );
  }
  return idea.publicReason ? <p className="text-sm">Reason: {idea.publicReason}</p> : null;
}

export function requestedBy(idea: BoardIdea) {
  return idea.requesterDepartment === UNKNOWN_LABEL
    ? 'An employee'
    : `Someone in ${idea.requesterDepartment}`;
}

export function duplicateVotesText(idea: BoardIdea) {
  const n = idea.duplicateVoteCount;
  return n > 0 ? `+${n} ${n === 1 ? 'vote' : 'votes'} on merged requests` : null;
}

/** Request board card (board projection only): the public summary, chips and the vote tally. */
export function IdeaCard({ idea }: { idea: BoardIdea }) {
  const facts = cardFacts(idea);
  const dupes = duplicateVotesText(idea);
  return (
    <article className="flex gap-3 rounded-lg border border-line bg-surface p-3.5">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 className="font-semibold leading-snug">
          <Link
            to={`/ideas/${idea.refCode}`}
            className="underline decoration-transparent underline-offset-4 hover:decoration-ink"
          >
            {ideaTitle(idea)}
          </Link>
        </h3>
        <NeedsInfoBadge idea={idea} />
        {idea.publicSummary && <p className="line-clamp-3 text-sm">{idea.publicSummary}</p>}
        <ClosedNote idea={idea} />
        <ul className="flex flex-wrap gap-1" aria-label="Details">
          {facts.map((f, i) => (
            <li key={`${i}-${f}`} className="rounded border border-line px-1.5 py-0.5 text-xs text-muted">
              {f}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">
          {requestedBy(idea)}, {idea.refCode}
          {dupes && <span>. {dupes}</span>}
        </p>
      </div>
      <VoteButton
        refCode={idea.refCode}
        title={ideaTitle(idea)}
        voteCount={idea.voteCount}
        viewerHasVoted={idea.viewerHasVoted}
        closed={isClosedStatus(idea.status)}
      />
    </article>
  );
}
