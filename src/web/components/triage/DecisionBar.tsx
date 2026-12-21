/**
 * The sticky decision bar at the bottom of the request detail (BUILD_SPEC "PM detail drawer"). One button per
 * move this PM can make now, plus Publish / Unpublish. Every move opens MoveDialog (inputs or a confirm), so
 * nothing changes on a single click. Claim (approved work nobody owns, such as imported legacy rows) is the one
 * direct action: it only assigns the request to the signed-in PM. The server re-checks every rule.
 */
import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { RequestStatus } from '../../../lib/schema/request';
import { STATUS_LABELS } from '../../../lib/schema/request';
import { CLAIMABLE, type TriageDetail } from '../../../lib/schema/triage';
import { useTriageAction } from '@/hooks/useTriage';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { MoveDialog } from './MoveDialog';
import { PublishDialog } from './PublishDialog';
import { ActionError } from './decisions/ActionError';
import { announce } from './decisions/announce';
import { UnpublishDialog } from './decisions/UnpublishDialog';
import { MOVE_ORDER, moveLabel } from './decisions/labels';

/** Statuses that can never be on the Request board (CLAUDE.md "Publishing"). */
const UNPUBLISHABLE: readonly RequestStatus[] = ['rejected', 'cancelled', 'duplicate', 'archived'];
/** When Approve is not offered, the next forward step is the primary button. */
const FORWARD: readonly RequestStatus[] = ['approved', 'in_triage', 'planned', 'in_progress', 'delivered'];
/** Most buttons shown inline; the less common ones go into "More". */
const MAX_INLINE = 4;
/** Moved into "More" first, in this order. */
const OVERFLOW_FIRST = ['edit_summary', 'duplicate', 'rejected'];

type BarAction = { key: string; label: string; primary?: boolean; busy?: boolean; run: () => void };

export function DecisionBar({ detail }: { detail: TriageDetail }) {
  const [moveTo, setMoveTo] = useState<RequestStatus | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const claim = useTriageAction(detail.card.refCode);

  const { status } = detail.card;
  const ref = detail.card.refCode;
  const published = detail.pm.isPublished;

  if (status === 'archived') {
    return (
      <Bar>
        <p className="text-sm text-muted">
          Archived requests are read-only. You can still add notes and decide matches.
        </p>
      </Bar>
    );
  }

  const moves = MOVE_ORDER.filter((m) => detail.moves.includes(m));
  const primary = FORWARD.find((m) => moves.includes(m));
  const actions: BarAction[] = moves.map((to) => ({
    key: to,
    label: moveLabel(to),
    primary: to === primary,
    run: () => setMoveTo(to),
  }));

  const claimable = CLAIMABLE.includes(status) && !detail.pm.assignedPm;
  if (claimable) {
    actions.unshift({
      key: 'claim',
      label: claim.isPending ? 'Claiming…' : 'Claim',
      primary: primary === undefined,
      busy: claim.isPending,
      run: () => {
        if (claim.isPending) return;
        claim.mutate({ kind: 'claim' }, { onSuccess: () => announce("Claimed. It's in your queue.") });
      },
    });
  }

  const canPublish = !UNPUBLISHABLE.includes(status);
  if (published) {
    actions.push({ key: 'unpublish', label: 'Unpublish', run: () => setUnpublishOpen(true) });
    if (canPublish) {
      actions.push({ key: 'edit_summary', label: 'Edit public summary', run: () => setPublishOpen(true) });
    }
  } else if (canPublish) {
    actions.push({ key: 'publish', label: 'Publish', run: () => setPublishOpen(true) });
  }

  const overflowKeys = new Set<string>();
  for (const key of OVERFLOW_FIRST) {
    if (actions.length - overflowKeys.size <= MAX_INLINE) break;
    if (actions.some((a) => a.key === key)) overflowKeys.add(key);
  }
  const inline = actions.filter((a) => !overflowKeys.has(a.key));
  const overflow = actions.filter((a) => overflowKeys.has(a.key));

  return (
    <Bar>
      <div className="min-w-0 text-sm">
        <p className="font-medium">{STATUS_LABELS[status]}</p>
        <p className="text-xs text-muted">
          {published ? 'Published on the Request board' : 'Not published'}
          {detail.pm.assignedPm ? (
            <> · Assigned to {detail.pm.assignedPm}</>
          ) : (
            CLAIMABLE.includes(status) && <> · Not assigned</>
          )}
        </p>
        {!canPublish && !published && (
          <p className="text-xs text-muted">{STATUS_LABELS[status]} requests can&apos;t be published.</p>
        )}
      </div>

      {actions.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2" role="group" aria-label="Decisions">
          {inline.map((a) => (
            <Button
              key={a.key}
              type="button"
              size="sm"
              variant={a.primary ? 'primary' : 'secondary'}
              disabled={a.busy}
              aria-busy={a.busy}
              onClick={a.run}
            >
              {a.label}
            </Button>
          ))}
          {overflow.length > 0 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="sm" variant="secondary">
                  More
                  <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {overflow.map((a) => (
                  <DropdownMenuItem key={a.key} onSelect={a.run}>
                    {a.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}

      <ActionError refCode={ref} error={claim.error} onReloaded={() => claim.reset()} className="w-full" />

      <MoveDialog refCode={ref} to={moveTo} onClose={() => setMoveTo(null)} />
      <PublishDialog detail={detail} open={publishOpen} onClose={() => setPublishOpen(false)} />
      <UnpublishDialog detail={detail} open={unpublishOpen} onClose={() => setUnpublishOpen(false)} />
    </Bar>
  );
}

function Bar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-5 py-3',
        className,
      )}
    >
      {children}
    </div>
  );
}
