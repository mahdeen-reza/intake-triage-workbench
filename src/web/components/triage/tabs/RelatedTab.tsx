/**
 * Related tab: suggested matches to confirm or dismiss, confirmed duplicates and related requests, and a picker
 * to link another request. Nothing is linked or marked automatically; the PM decides each one.
 */
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { STATUS_LABELS } from '../../../../lib/schema/request';
import type { RelatedItem, RequestPick, TriageDetail } from '../../../../lib/schema/triage';
import { useTriageAction } from '@/hooks/useTriage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { RequestPicker } from '../RequestPicker';
import { ActionError } from '../decisions/ActionError';
import { announce } from '../decisions/announce';
import { moveDoneMessage } from '../decisions/labels';

const METHOD_LABELS: Record<RelatedItem['method'], string> = {
  search: 'Search',
  ai: 'AI',
  ticket_link: 'Ticket link',
  legacy: 'Legacy',
};

type RelationAction = 'related' | 'dismiss';

export function RelatedTab({ detail }: { detail: TriageDetail }) {
  const ref = detail.card.refCode;
  const action = useTriageAction(ref);
  const [busyRef, setBusyRef] = useState<string | null>(null);
  const [confirmDup, setConfirmDup] = useState<{ refCode: string; title: string | null } | null>(null);
  const [pick, setPick] = useState<RequestPick | null>(null);
  // Confirming a duplicate is the duplicate move, so it is offered only when that move is (never on archived
  // requests). Mark related / Dismiss stay available everywhere, archived included (D20).
  const canDuplicate = detail.moves.includes('duplicate');

  const groups = {
    suggested: detail.related.filter((r) => r.relation === 'suggested'),
    duplicates: detail.related.filter((r) => r.relation === 'confirmed_duplicate'),
    related: detail.related.filter((r) => r.relation === 'confirmed_related'),
    dismissed: detail.related.filter((r) => r.relation === 'dismissed'),
  };

  function decide(other: string, kind: RelationAction, onDone?: () => void) {
    setBusyRef(other);
    action.mutate(
      { kind: 'relation', body: { relatedRef: other, action: kind } },
      {
        onSuccess: () => {
          announce(kind === 'related' ? `Linked ${other} as related.` : `Dismissed ${other}.`);
          onDone?.();
        },
        onSettled: () => setBusyRef(null),
      },
    );
  }

  const buttons = (item: RelatedItem): ReactNode => {
    const busy = action.isPending && busyRef === item.refCode;
    const sr = <span className="sr-only"> {item.refCode}</span>;
    return (
      <>
        {item.relation === 'suggested' && canDuplicate && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={action.isPending}
            onClick={() => {
              action.reset();
              setConfirmDup({ refCode: item.refCode, title: item.title });
            }}
          >
            Merge into this{sr}
          </Button>
        )}
        {(item.relation === 'suggested' || item.relation === 'dismissed') && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={action.isPending}
            aria-busy={busy}
            onClick={() => decide(item.refCode, 'related')}
          >
            Mark related{sr}
          </Button>
        )}
        {(item.relation === 'suggested' || item.relation === 'confirmed_related') && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={action.isPending}
            aria-busy={busy}
            onClick={() => decide(item.refCode, 'dismiss')}
          >
            {item.relation === 'suggested' ? 'Dismiss' : 'Remove link'}
            {sr}
          </Button>
        )}
      </>
    );
  };

  const empty = detail.related.length === 0;

  return (
    <div className="flex flex-col gap-6">
      {!confirmDup && <ActionError refCode={ref} error={action.error} onReloaded={() => action.reset()} />}

      {empty && (
        <p className="text-sm text-muted">
          {detail.ai.enabled
            ? detail.ai.relatedStatus === 'pending'
              ? 'AI is looking for related requests. You can also link one below.'
              : detail.ai.relatedStatus === 'off'
                ? 'AI related-request suggestions are switched off. You can link one below.'
                : 'No related requests found. You can link one below.'
            : 'No related requests yet. You can link one below.'}
        </p>
      )}

      {groups.suggested.length > 0 && (
        <Group title="Suggested" hint="Possible matches. Confirm or dismiss each one.">
          {groups.suggested.map((item) => (
            <RelatedRow key={item.refCode} item={item} actions={buttons(item)} />
          ))}
        </Group>
      )}
      {groups.duplicates.length > 0 && (
        <Group title="Merged requests">
          {groups.duplicates.map((item) => (
            <RelatedRow
              key={item.refCode}
              item={item}
              note={
                detail.pm.duplicateOf?.refCode === item.refCode
                  ? `${ref} was merged into this request.`
                  : `This request was merged into ${ref}.`
              }
            />
          ))}
        </Group>
      )}
      {groups.related.length > 0 && (
        <Group title="Related">
          {groups.related.map((item) => (
            <RelatedRow key={item.refCode} item={item} actions={buttons(item)} />
          ))}
        </Group>
      )}
      {groups.dismissed.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold">Dismissed ({groups.dismissed.length})</summary>
          <ul className="mt-2 flex flex-col divide-y divide-line">
            {groups.dismissed.map((item) => (
              <RelatedRow key={item.refCode} item={item} actions={buttons(item)} />
            ))}
          </ul>
        </details>
      )}

      <LinkAnother
        refCode={ref}
        canDuplicate={canDuplicate}
        pick={pick}
        onPick={setPick}
        pending={action.isPending}
        onRelated={(other) => decide(other.refCode, 'related', () => setPick(null))}
        onDuplicate={(other) => {
          action.reset();
          setConfirmDup({ refCode: other.refCode, title: other.title });
        }}
      />

      <Dialog open={confirmDup !== null} onOpenChange={(next) => !next && setConfirmDup(null)}>
        {confirmDup && (
          <DialogContent title={`Merge ${ref} into another request`}>
            <DialogBody className="flex flex-col gap-3">
              <p className="text-sm">
                {ref} will be merged into {confirmDup.refCode}
                {confirmDup.title ? ` (${confirmDup.title})` : ''}. Its votes are kept. It stays on the
                Request board under Merged if it is published.
              </p>
              <ActionError refCode={ref} error={action.error} onReloaded={() => action.reset()} />
            </DialogBody>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="button"
                autoFocus
                disabled={action.isPending}
                aria-busy={action.isPending}
                onClick={() => {
                  const original = confirmDup.refCode;
                  action.mutate(
                    { kind: 'relation', body: { relatedRef: original, action: 'confirm_duplicate' } },
                    {
                      onSuccess: () => {
                        announce(moveDoneMessage('duplicate', original));
                        setConfirmDup(null);
                        setPick(null);
                      },
                    },
                  );
                }}
              >
                Merge
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="text-sm font-semibold">
        {title}
      </h3>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      <ul className="mt-1 flex flex-col divide-y divide-line">{children}</ul>
    </section>
  );
}

function RelatedRow({ item, actions, note }: { item: RelatedItem; actions?: ReactNode; note?: string }) {
  return (
    <li className="flex flex-col gap-2 py-3 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <Link
          to={`/triage/${item.refCode}`}
          className="font-medium tabular-nums underline underline-offset-4"
        >
          {item.refCode}
        </Link>
        <span className={item.title ? 'min-w-0 break-words' : 'text-muted italic'}>
          {item.title ?? 'Untitled'}
        </span>
        <Badge>{STATUS_LABELS[item.status]}</Badge>
      </div>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span>Found by: {METHOD_LABELS[item.method]}</span>
        {item.reason && <span className="whitespace-pre-wrap">· {item.reason}</span>}
        {item.decidedBy && item.relation !== 'suggested' && <span>· Decided by {item.decidedBy}</span>}
      </p>
      {note && <p className="text-xs">{note}</p>}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </li>
  );
}

function LinkAnother({
  refCode,
  canDuplicate,
  pick,
  onPick,
  pending,
  onRelated,
  onDuplicate,
}: {
  refCode: string;
  canDuplicate: boolean;
  pick: RequestPick | null;
  onPick: (pick: RequestPick | null) => void;
  pending: boolean;
  onRelated: (pick: RequestPick) => void;
  onDuplicate: (pick: RequestPick) => void;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-md border border-line px-4 py-3">
      <h3 id={id} className="text-sm font-semibold">
        Link another request
      </h3>
      <RequestPicker label="Find a request" excludeRef={refCode} selected={pick} onSelect={onPick} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!pick || pending}
          aria-busy={pending}
          onClick={() => pick && onRelated(pick)}
        >
          Link as related
        </Button>
        {canDuplicate && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!pick || pending}
            onClick={() => pick && onDuplicate(pick)}
          >
            Merge into it
          </Button>
        )}
      </div>
    </section>
  );
}
