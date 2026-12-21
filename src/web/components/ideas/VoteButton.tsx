import { useEffect, useState } from 'react';
import { ArrowBigUp } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { useVote } from '@/hooks/useVote';
import { cn } from '@/lib/utils';

const votes = (n: number) => `${n} ${n === 1 ? 'vote' : 'votes'}`;

/**
 * The tally: an upvote toggle with the count. One active vote per person per idea (the server enforces it).
 * A toggle button: the label stays "Upvote …" and aria-pressed carries the state (WAI-ARIA button pattern).
 * While saving it is aria-disabled, not disabled, so keyboard focus stays on it. A polite live region
 * confirms each change.
 */
export function VoteButton({
  refCode,
  title,
  voteCount,
  viewerHasVoted,
  size = 'md',
  closed = false,
}: {
  refCode: string;
  title: string;
  voteCount: number;
  viewerHasVoted: boolean;
  size?: 'md' | 'lg';
  /** Rejected, cancelled and merged requests: the count stays, voting does not. */
  closed?: boolean;
}) {
  const vote = useVote(refCode);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    if (vote.isSuccess) {
      setAnnouncement(
        `${vote.data.viewerHasVoted ? 'Vote added' : 'Vote removed'}. ${votes(vote.data.voteCount)}.`,
      );
    }
  }, [vote.isSuccess, vote.data]);

  if (closed) {
    return (
      <div
        role="img"
        aria-label={`${votes(voteCount)}, voting closed`}
        className={cn(
          'flex flex-col items-center justify-center rounded-md border border-line text-muted tabular-nums',
          size === 'lg' ? 'h-16 w-16' : 'h-14 w-12',
        )}
      >
        <span className={cn('font-semibold leading-none', size === 'lg' ? 'text-lg' : 'text-sm')}>
          {voteCount}
        </span>
        <span className="mt-0.5 text-[10px]" aria-hidden>
          Closed
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        aria-pressed={viewerHasVoted}
        aria-label={`Upvote ${title}, ${votes(voteCount)}`}
        aria-disabled={vote.isPending}
        onClick={() => {
          if (!vote.isPending) vote.mutate(!viewerHasVoted);
        }}
        className={cn(
          'flex flex-col items-center justify-center rounded-md border tabular-nums transition-colors',
          'aria-disabled:cursor-progress aria-disabled:opacity-70',
          size === 'lg' ? 'h-16 w-16 gap-0.5' : 'h-14 w-12',
          viewerHasVoted
            ? 'border-ink bg-ink text-bg hover:bg-ink/85'
            : 'border-line bg-surface text-ink hover:border-ink/50',
        )}
      >
        <ArrowBigUp
          aria-hidden
          className={cn(size === 'lg' ? 'size-6' : 'size-5', viewerHasVoted && 'fill-current')}
        />
        <span className={cn('font-semibold leading-none', size === 'lg' ? 'text-lg' : 'text-sm')}>
          {voteCount}
        </span>
      </button>
      {size === 'lg' && (
        <span className="text-xs text-muted" aria-hidden>
          {viewerHasVoted ? 'You voted' : 'Upvote'}
        </span>
      )}
      {vote.isError && (
        <span role="alert" className="max-w-28 text-center text-xs font-medium text-gap">
          {vote.error instanceof ApiError && vote.error.status === 429
            ? 'Too many votes. Wait a minute.'
            : vote.error instanceof ApiError && vote.error.status === 404
              ? 'This request is no longer on the board.'
              : vote.error instanceof ApiError && vote.error.status === 409
                ? 'Voting is closed on this request.'
                : 'Your vote wasn’t saved. Try again.'}
        </span>
      )}
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
