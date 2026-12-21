import type { MouseEvent, ReactNode, Ref } from 'react';
import { Check, Globe, Sparkles } from 'lucide-react';
import type { PmCard, RequestStatus } from '../../../lib/schema/request';
import { GAP_LABELS, NOT_SURE_LABEL, REQUEST_TYPE_LABELS } from '../../../lib/schema/request';
import { timingText } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { cardTitle, timeInColumn } from './boardGroups';

/** Statuses where the approving PM owns the request (their queue). */
const ASSIGNED_STATUSES: readonly RequestStatus[] = ['approved', 'planned', 'in_progress', 'delivered'];

const chip = 'inline-flex items-center gap-1 rounded border border-line px-1.5 py-px text-xs text-muted';

type Props = {
  card: PmCard;
  onOpen: () => void;
  /** The card menu (MoveMenu). */
  menu?: ReactNode;
  /** The drag handle, only when the board is grouped by status and the card can move. */
  handle?: ReactNode;
  cardRef?: Ref<HTMLElement>;
  /** The original stays in place, faded, while its copy is dragged. */
  dragging?: boolean;
  /** Rendered in the drag overlay: no interactive parts. */
  overlay?: boolean;
};

/** Compact PM card (BUILD_SPEC "One card, two projections", PM workbench column). Presentational. */
export function TriageCard({ card, onOpen, menu, handle, cardRef, dragging, overlay }: Props) {
  const aiGaps = card.aiGaps ?? 0;
  const title = cardTitle(card);
  const notSure = card.functionLabel === NOT_SURE_LABEL;
  const timing = card.source === 'legacy' && card.timingRaw ? card.timingRaw : timingText(card.timing);
  const age = timeInColumn(card.statusSince);
  const showAssigned = card.assignedPmName && ASSIGNED_STATUSES.includes(card.status);

  // The whole card opens the drawer; its buttons (title, handle, menu) handle their own clicks.
  const openFromCard = (e: MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (!e.currentTarget.contains(target)) return; // clicks inside the menu portal
    if (target.closest('button, a, input, select, textarea, [role="menuitem"]')) return;
    if (window.getSelection()?.toString()) return; // the PM is selecting text
    onOpen();
  };

  return (
    <article
      ref={cardRef}
      onClick={overlay ? undefined : openFromCard}
      aria-label={`${card.refCode}: ${title}`}
      className={cn(
        'flex cursor-pointer flex-col gap-1.5 rounded-md border border-line bg-surface px-2.5 py-2 text-sm transition-colors hover:border-ink/30',
        card.showstopper && 'border-l-4 border-l-signal',
        dragging && 'opacity-40',
        overlay && 'cursor-grabbing border-accent',
      )}
    >
      <div className="flex items-start gap-1">
        {handle}
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted tabular-nums">
            {card.refCode}
            {card.legacyId && <span> ({card.legacyId})</span>}
          </p>
          <h3 className="leading-snug font-semibold">
            {overlay ? (
              <span className={cn(card.untitled && 'text-muted italic')}>{title}</span>
            ) : (
              <button
                type="button"
                onClick={onOpen}
                // The board puts focus back here after a move redraws the card.
                data-card-ref={card.refCode}
                className={cn(
                  'text-left underline decoration-transparent underline-offset-4 hover:decoration-ink',
                  card.untitled && 'text-muted italic',
                )}
              >
                {title}
              </button>
            )}
          </h3>
        </div>
        {!overlay && menu}
      </div>

      {(card.showstopper || card.untitled || card.needsReview || card.source === 'legacy') && (
        <ul className="flex flex-wrap gap-1" aria-label="Flags">
          {card.showstopper && (
            <li>
              <Badge className="border-signal/60 text-signal">Showstopper: {card.showstopper}</Badge>
            </li>
          )}
          {card.untitled && (
            <li>
              <Badge>Untitled</Badge>
            </li>
          )}
          {card.needsReview && (
            <li>
              <Badge title={card.reviewReasons.join('; ')}>
                Needs review
                {card.reviewReasons.length > 0 && (
                  <span className="sr-only">: {card.reviewReasons.join('; ')}</span>
                )}
              </Badge>
            </li>
          )}
          {card.source === 'legacy' && (
            <li>
              <Badge>Legacy</Badge>
            </li>
          )}
        </ul>
      )}

      {card.ask && (
        <p className="line-clamp-2 text-xs">
          <span className="text-muted">Ask: </span>
          {card.ask}
        </p>
      )}
      {card.outcome && (
        <p className="line-clamp-2 text-xs">
          <span className="text-muted">Outcome: </span>
          {card.outcome}
        </p>
      )}

      <ul className="flex flex-wrap gap-1" aria-label="Details">
        <li className={cn(chip, notSure && 'border-gap text-gap')}>
          {card.functionLabel || NOT_SURE_LABEL}
          {card.functionConfirmed && !notSure && (
            <>
              <Check className="size-3" aria-hidden />
              <span className="sr-only">(confirmed)</span>
            </>
          )}
        </li>
        <li className={chip}>{REQUEST_TYPE_LABELS[card.type]}</li>
        <li className={cn(chip, 'max-w-full')}>
          <span className="truncate" title={timing}>
            {timing}
          </span>
        </li>
        {card.businessUnits.length > 0 && <li className={chip}>{card.businessUnits.join(', ')}</li>}
        {card.regions.length > 0 && <li className={chip}>{card.regions.join(', ')}</li>}
        {card.ticketKeys.map((key) => (
          <li key={key} className={chip}>
            {key}
          </li>
        ))}
      </ul>

      {(card.gaps.length > 0 || aiGaps > 0) && (
        <ul className="flex flex-wrap gap-1" aria-label="Missing information">
          {card.gaps.map((gap) => (
            <li key={gap}>
              <Badge className="border-gap/60 text-gap">{GAP_LABELS[gap]}</Badge>
            </li>
          ))}
          {aiGaps > 0 && (
            <li>
              {/* AI output is always labelled, and kept apart from the rule-based gaps beside it. */}
              <Badge
                className="gap-1 border-gap/60 text-gap"
                title="AI flagged missing or unclear details. Open the request to read them."
              >
                <Sparkles className="size-3" aria-hidden />
                <span className="sr-only">AI flagged </span>
                {aiGaps} unclear
              </Badge>
            </li>
          )}
        </ul>
      )}

      <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted">
        <span>{card.requesterName ?? card.requesterEmail}</span>
        {age && <span>{age}</span>}
        {(card.isPublished || card.voteCount > 0) && (
          <span className="tabular-nums">
            {card.voteCount} {card.voteCount === 1 ? 'vote' : 'votes'}
          </span>
        )}
        {card.relatedCount > 0 && <span className="tabular-nums">{card.relatedCount} related</span>}
        {card.isPublished && (
          <span className="inline-flex items-center gap-1">
            <Globe className="size-3" aria-hidden />
            Published
          </span>
        )}
        {showAssigned && <span>Assigned to {card.assignedToMe ? 'you' : card.assignedPmName}</span>}
      </p>
    </article>
  );
}
