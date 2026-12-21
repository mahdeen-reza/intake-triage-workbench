import { MoreHorizontal } from 'lucide-react';
import type { PmCard, RequestStatus } from '../../../lib/schema/request';
import { STATUS_LABELS } from '../../../lib/schema/request';
import { pmMoves } from '../../../lib/schema/triage';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

type Props = {
  card: PmCard;
  onOpen: () => void;
  /** The page decides: moving into triage happens straight away; every other move opens the move dialog. */
  onMove: (to: RequestStatus) => void;
};

/** Card menu: the keyboard and pointer alternative to dragging, in every grouping. */
export function MoveMenu({ card, onOpen, onMove }: Props) {
  const moves = pmMoves(card.status);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Actions for ${card.refCode}`}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-line/60 hover:text-ink data-[state=open]:bg-line/60 data-[state=open]:text-ink"
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onOpen}>Open</DropdownMenuItem>
        {moves.length > 0 && <DropdownMenuSeparator />}
        {moves.map((to) => (
          <DropdownMenuItem key={to} onSelect={() => onMove(to)}>
            Move to {STATUS_LABELS[to]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
