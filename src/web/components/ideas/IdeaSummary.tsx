import { Link } from 'react-router';
import type { BoardIdea } from '../../../lib/schema/request';
import { REQUEST_TYPE_LABELS, boardStatusLabel } from '../../../lib/schema/request';
import { Badge } from '@/components/ui/badge';
import { timingText } from '@/lib/format';
import { ClosedNote, duplicateVotesText, ideaTitle, isClosedStatus, NeedsInfoBadge } from './IdeaCard';
import { VoteButton } from './VoteButton';

/**
 * Compact published request (board projection only), used by the search-first step: Upvote it instead of
 * submitting a duplicate, or Open it.
 */
export function IdeaSummary({ idea }: { idea: BoardIdea }) {
  return (
    <article className="flex gap-3 rounded-lg border border-line bg-surface px-4 py-3.5">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted">{idea.refCode}</p>
            <h3 className="mt-0.5 font-semibold leading-snug">{ideaTitle(idea)}</h3>
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            <Badge className="text-ink">{boardStatusLabel(idea.status)}</Badge>
            <NeedsInfoBadge idea={idea} />
          </div>
        </header>
        {idea.publicSummary && <p className="text-sm">{idea.publicSummary}</p>}
        <ClosedNote idea={idea} />
        <p className="text-xs text-muted">
          {[
            REQUEST_TYPE_LABELS[idea.type],
            idea.functionLabel,
            timingText(idea.timing),
            duplicateVotesText(idea),
          ]
            .filter(Boolean)
            .join(', ')}
        </p>
        <div>
          <Link
            to={`/ideas/${idea.refCode}`}
            className="text-sm font-medium underline decoration-line underline-offset-4 hover:decoration-ink"
          >
            Open {idea.refCode}
          </Link>
        </div>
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
