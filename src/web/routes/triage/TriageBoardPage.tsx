import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { statusColor } from '@/lib/statusColor';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  DndContext,
  DragOverlay,
  KeyboardCode,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import { GripVertical } from 'lucide-react';
import type { PmCard, RequestStatus } from '../../../lib/schema/request';
import {
  GAP_KINDS,
  REQUEST_STATUSES,
  REQUEST_TYPES,
  STATUS_LABELS,
  TIMING_KINDS,
} from '../../../lib/schema/request';
import type { TriageGroup } from '../../../lib/schema/triage';
import { pmMoves, TRIAGE_SORTS, TRIAGE_VIEWS } from '../../../lib/schema/triage';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { actionError, useTriageList, useTriageMove, useTriageOptions } from '@/hooks/useTriage';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/states/StatePanel';
import { BoardToolbar, boardView, type BoardViewId } from '@/components/triage/BoardToolbar';
import { TriageCard } from '@/components/triage/TriageCard';
import { MoveMenu } from '@/components/triage/MoveMenu';
import { MoveDialog } from '@/components/triage/MoveDialog';
import { RequestDrawer } from '@/components/triage/RequestDrawer';
import {
  buildColumns,
  cardTitle,
  FILTER_PARAM_KEYS,
  hasFilters,
  listSearch,
  parseGroup,
  type BoardColumn,
} from '@/components/triage/boardGroups';

/** URL values the server only accepts from a fixed list; anything else is dropped instead of failing. */
const ENUM_PARAMS: Record<string, readonly string[]> = {
  view: TRIAGE_VIEWS,
  queue: ['all', 'mine'],
  sort: TRIAGE_SORTS,
  closed: ['true', 'false'],
  type: REQUEST_TYPES,
  timing: TIMING_KINDS,
  status: REQUEST_STATUSES,
  gap: GAP_KINDS,
};
const DATE_PARAMS = ['from', 'to'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Picklist filters the server only accepts as ids (Function may also be not_sure). */
const ID_PARAMS: Record<string, (value: string) => boolean> = {
  functionId: (v) => v === 'not_sure' || UUID.test(v),
  businessUnitId: (v) => UUID.test(v),
  regionId: (v) => UUID.test(v),
};
const Q_MAX = 300;

function sanitized(params: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(params);
  for (const [key, allowed] of Object.entries(ENUM_PARAMS)) {
    const value = out.get(key);
    if (value && !allowed.includes(value)) out.delete(key);
  }
  for (const [key, valid] of Object.entries(ID_PARAMS)) {
    const value = out.get(key);
    if (value && !valid(value)) out.delete(key);
  }
  for (const key of DATE_PARAMS) {
    const value = out.get(key);
    if (value && !DATE.test(value)) out.delete(key);
  }
  const q = out.get('q');
  if (q && q.length > Q_MAX) out.set('q', q.slice(0, Q_MAX));
  // Reference codes are upper case; the drawer's cached detail (and its version) is keyed by them.
  const open = out.get('open')?.trim().toUpperCase();
  if (open) out.set('open', open);
  else out.delete('open');
  return out;
}

type Notice = { text: string; tone: 'info' | 'error'; stale?: boolean };
type MoveTarget = { refCode: string; to: RequestStatus };

function allowedText(from: RequestStatus): string {
  const moves = pmMoves(from);
  return moves.length
    ? `From ${STATUS_LABELS[from]} it can move to ${moves.map((s) => STATUS_LABELS[s]).join(', ')}.`
    : `${STATUS_LABELS[from]} requests can't be moved.`;
}

/** Pointer drops use the pointer (letting go outside every column cancels); keyboard drops use the card. */
const collision: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args);

/** Left and right arrows jump to the next column; up and down do nothing (columns are the targets). */
const columnKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
  const { collisionRect, droppableRects, droppableContainers } = context;
  const key = event.code;
  if (key === KeyboardCode.Up || key === KeyboardCode.Down) {
    event.preventDefault();
    return undefined;
  }
  if (key !== KeyboardCode.Left && key !== KeyboardCode.Right) return undefined;
  event.preventDefault();
  if (!collisionRect) return undefined;
  const right = key === KeyboardCode.Right;
  // Step from the column the card is over (else its own column), not from the card's edge: the card sits
  // a little inside its column, so the first Left press would otherwise land on its own column again.
  const ownStatus = cardOf(context.active?.data.current)?.status;
  const currentId = context.over?.id ?? ownStatus;
  const from =
    (currentId !== undefined ? droppableRects.get(currentId)?.left : undefined) ?? collisionRect.left;
  let best: { left: number; top: number } | null = null;
  for (const container of droppableContainers.getEnabled()) {
    const rect = droppableRects.get(container.id);
    if (!rect) continue;
    const ahead = right ? rect.left > from + 1 : rect.left < from - 1;
    if (!ahead) continue;
    if (!best || (right ? rect.left < best.left : rect.left > best.left)) best = rect;
  }
  return best ? { x: best.left, y: best.top } : undefined;
};

const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    'To move a request, press Space or Enter. Use the left and right arrow keys to choose a column, then press Space or Enter to drop it there. Press Escape to cancel. The card menu offers the same moves.',
};

const cardOf = (data: unknown) => (data as { card?: PmCard } | undefined)?.card ?? null;
const statusOf = (id: unknown): RequestStatus | null =>
  REQUEST_STATUSES.includes(id as RequestStatus) ? (id as RequestStatus) : null;

const announcements: Announcements = {
  onDragStart: ({ active }) => {
    const card = cardOf(active.data.current);
    return card
      ? `Picked up ${cardTitle(card)}, in ${STATUS_LABELS[card.status]}. ${allowedText(card.status)}`
      : 'Picked up a request.';
  },
  onDragOver: ({ active, over }) => {
    const card = cardOf(active.data.current);
    const to = statusOf(over?.id);
    if (!card) return undefined;
    if (!to) return `${cardTitle(card)} is not over a column.`;
    if (to === card.status) return `${cardTitle(card)} is over its own column, ${STATUS_LABELS[to]}.`;
    return pmMoves(card.status).includes(to)
      ? `${cardTitle(card)} is over ${STATUS_LABELS[to]}.`
      : `${cardTitle(card)} is over ${STATUS_LABELS[to]}. It can't move there.`;
  },
  onDragEnd: ({ active, over }) => {
    const card = cardOf(active.data.current);
    const to = statusOf(over?.id);
    if (!card) return undefined;
    if (!to || to === card.status) return `${cardTitle(card)} was not moved.`;
    return `${cardTitle(card)} dropped on ${STATUS_LABELS[to]}.`;
  },
  onDragCancel: ({ active }) => {
    const card = cardOf(active.data.current);
    return card
      ? `Moving ${cardTitle(card)} was cancelled. It stays in ${STATUS_LABELS[card.status]}.`
      : 'Move cancelled.';
  },
};

/**
 * PM review queue (BUILD_SPEC "/triage"): every request as a Kanban. All board state lives in the URL.
 * PMs decide every move; dragging and the card menu only ask the server, which checks the rules.
 */
export function TriageBoardPage() {
  const [rawParams, setParams] = useSearchParams();
  const params = useMemo(() => sanitized(rawParams), [rawParams]);
  const group: TriageGroup = parseGroup(params.get('group'));
  const open = params.get('open') || null;
  const location = useLocation();
  const navigate = useNavigate();

  const list = useTriageList(listSearch(params));
  const options = useTriageOptions();
  const move = useTriageMove();

  const [notice, setNotice] = useState<Notice | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);
  const [activeCard, setActiveCard] = useState<PmCard | null>(null);
  /** The card to focus once the board has its fresh list (after a move, or when the move dialog closes). */
  const [focusRef, setFocusRef] = useState<string | null>(null);

  // Functional updates: a pending search and a quick filter change never overwrite each other.
  const update = useCallback(
    (changes: Record<string, string | null>, push = false) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(changes)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        // A pushed entry is marked so closing the drawer can step back instead of stacking entries.
        push ? { state: { drawerPushed: true } } : { replace: true },
      ),
    [setParams],
  );

  // Opening a card adds a history entry, so Back closes the drawer; closing it from the drawer goes back too.
  const openCard = useCallback((ref: string) => update({ open: ref }, true), [update]);
  const drawerPushed = (location.state as { drawerPushed?: boolean } | null)?.drawerPushed === true;
  const closeDrawer = useCallback(() => {
    if (drawerPushed) void navigate(-1);
    else update({ open: null });
  }, [drawerPushed, navigate, update]);
  const clearFilters = () => update(Object.fromEntries(FILTER_PARAM_KEYS.map((k) => [k, null])));

  const { mutateAsync } = move;
  const requestMove = useCallback(
    async (card: PmCard, to: RequestStatus) => {
      const title = cardTitle(card);
      if (to === card.status) return;
      if (!pmMoves(card.status).includes(to)) {
        setNotice({
          tone: 'error',
          text: `${title} can't move to ${STATUS_LABELS[to]}. ${allowedText(card.status)}`,
        });
        return;
      }
      // Only moving into triage is instant (it can be undone). Every other move asks first: for input, or a
      // one-line confirm for moves with no way back (in progress, delivered).
      if (to !== 'in_triage') {
        setNotice(null);
        setMoveTarget({ refCode: card.refCode, to });
        return;
      }
      setNotice({ tone: 'info', text: `Moving ${title} to ${STATUS_LABELS[to]}…` });
      try {
        await mutateAsync({ refCode: card.refCode, to, version: card.version });
        setNotice({ tone: 'info', text: `${title} moved to ${STATUS_LABELS[to]}.` });
      } catch (error) {
        const stale = error instanceof ApiError && error.status === 409;
        setNotice({ tone: 'error', text: `${card.refCode} was not moved. ${actionError(error)}`, stale });
      }
      setFocusRef(card.refCode);
    },
    [mutateAsync],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: columnKeyboardCoordinates }),
  );

  const onDragStart = ({ active }: DragStartEvent) => setActiveCard(cardOf(active.data.current));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveCard(null);
    const card = cardOf(active.data.current);
    const to = statusOf(over?.id);
    if (card && to && to !== card.status) void requestMove(card, to);
  };

  const closeMoveDialog = useCallback(() => {
    if (moveTarget) setFocusRef(moveTarget.refCode);
    setMoveTarget(null);
  }, [moveTarget]);

  // A moved card is redrawn in its new column, which drops focus to the page. Put it back on the card once
  // the refetched list is on screen (a successful move starts that refetch before the dialog closes).
  const listFetching = list.isFetching;
  const listData = list.data;
  useEffect(() => {
    if (!focusRef) return;
    // A frame and a tick later: after the dialog or menu has handed focus back to whatever opened it.
    let timer = 0;
    const frame = window.requestAnimationFrame(() => {
      timer = window.setTimeout(() => {
        document.querySelector<HTMLElement>(`[data-card-ref="${CSS.escape(focusRef)}"]`)?.focus();
        if (!listFetching) setFocusRef(null);
      }, 0);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [focusRef, listFetching, listData]);

  const cards = list.data?.cards ?? [];
  const columns = buildColumns(cards, group, {
    showClosed: params.get('closed') === 'true',
    options: options.data,
  });
  const allowedTargets = activeCard ? pmMoves(activeCard.status) : null;
  const highlightOf = (column: BoardColumn): ColumnHighlight => {
    if (!allowedTargets || !column.status || column.status === activeCard?.status) return 'none';
    return allowedTargets.includes(column.status) ? 'allowed' : 'blocked';
  };

  const renderCard = (card: PmCard) => {
    const props = {
      card,
      onOpen: () => openCard(card.refCode),
      menu: (
        <MoveMenu
          card={card}
          onOpen={() => openCard(card.refCode)}
          onMove={(to) => void requestMove(card, to)}
        />
      ),
    };
    return group === 'status' && pmMoves(card.status).length > 0 ? (
      <DraggableCard {...props} />
    ) : (
      <TriageCard {...props} />
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Review queue</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Every request, newest first unless you sort otherwise. Open a card to review it; drag it or use its
          menu to move it.
        </p>
      </div>

      <BoardToolbar params={params} update={update} total={list.data?.total ?? null} options={options.data} />

      <div aria-live="polite" role="status">
        {notice && (
          <div
            className={cn(
              'flex flex-wrap items-center gap-3 rounded-md border bg-surface px-3 py-2 text-sm',
              notice.tone === 'error' ? 'border-gap/60' : 'border-line',
            )}
          >
            <span className="min-w-0 flex-1">{notice.text}</span>
            {notice.stale && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setNotice(null);
                  void list.refetch();
                }}
              >
                Reload
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>
              Dismiss
            </Button>
          </div>
        )}
      </div>

      {list.isPending && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted" aria-live="polite">
            Loading requests…
          </p>
          <div aria-hidden className="flex gap-3 overflow-hidden">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex w-72 shrink-0 flex-col gap-2 border-t-2 border-line pt-2.5">
                <div className="h-4 w-24 rounded bg-line/60" />
                <div className="h-24 rounded-md bg-line/40" />
                <div className="h-24 rounded-md bg-line/40" />
              </div>
            ))}
          </div>
        </div>
      )}

      {list.isError &&
        (list.error instanceof ApiError && list.error.status === 400 ? (
          <StatePanel
            tone="error"
            title="Requests couldn't load"
            action={
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            }
          >
            The filters in this link aren&apos;t valid. Clear them to see the board.
          </StatePanel>
        ) : (
          <StatePanel
            tone="error"
            title="Requests couldn't load"
            action={
              <Button variant="secondary" onClick={() => void list.refetch()}>
                Retry
              </Button>
            }
          >
            {list.error.message} Check your connection and retry.
          </StatePanel>
        ))}

      {list.isSuccess && cards.length === 0 && (
        <EmptyBoard view={boardView(params)} filtered={hasFilters(params)} onClear={clearFilters} />
      )}

      {list.isSuccess && cards.length > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={collision}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragCancel={() => setActiveCard(null)}
          accessibility={{ announcements, screenReaderInstructions: SCREEN_READER_INSTRUCTIONS }}
        >
          <div
            role="region"
            aria-label="Review queue board"
            aria-busy={list.isFetching}
            className="relative flex min-h-[24rem] flex-1 gap-3 overflow-x-auto pb-2"
          >
            {columns.map((column) => (
              <ColumnView
                key={column.id}
                column={column}
                droppable={group === 'status'}
                highlight={highlightOf(column)}
              >
                {column.cards.map((card) => (
                  <li key={card.id}>{renderCard(card)}</li>
                ))}
              </ColumnView>
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {activeCard && (
              <div className="w-70">
                <TriageCard card={activeCard} onOpen={() => undefined} overlay />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}

      <RequestDrawer refCode={open} onClose={closeDrawer} />
      <MoveDialog refCode={moveTarget?.refCode ?? ''} to={moveTarget?.to ?? null} onClose={closeMoveDialog} />
    </div>
  );
}

type ColumnHighlight = 'none' | 'allowed' | 'blocked';

function ColumnView({
  column,
  droppable,
  highlight,
  children,
}: {
  column: BoardColumn;
  droppable: boolean;
  highlight: ColumnHighlight;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id, disabled: !droppable });
  const headingId = `triage-column-${column.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={headingId}
      className={cn(
        'flex min-h-0 w-72 shrink-0 flex-col rounded-lg border-2 border-transparent bg-lane transition-opacity',
        highlight === 'allowed' && 'border-dashed border-ink/40 bg-surface/50',
        highlight === 'allowed' && isOver && 'border-solid border-ink bg-surface',
        highlight === 'blocked' && 'opacity-40',
      )}
    >
      <h2
        id={headingId}
        className="mx-2 flex items-center justify-between gap-2 pt-3 pb-2 text-[15px] font-semibold"
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: statusColor(column.id) }}
          />
          <span className="truncate">{column.label}</span>
        </span>
        <span className="rounded-full bg-surface px-2 text-xs font-semibold text-text-2 tabular-nums">
          {column.cards.length}
        </span>
      </h2>
      {column.cards.length === 0 ? (
        <p className="px-3 text-sm text-muted-lane">No requests</p>
      ) : (
        <ul className="relative flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">{children}</ul>
      )}
    </section>
  );
}

function DraggableCard(props: { card: PmCard; onOpen: () => void; menu: ReactNode }) {
  const { card } = props;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useDraggable({
    id: card.id,
    data: { card },
  });
  return (
    <TriageCard
      {...props}
      cardRef={setNodeRef}
      dragging={isDragging}
      handle={
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Move ${card.refCode}`}
          className="-ml-1 inline-flex h-7 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted hover:text-ink active:cursor-grabbing"
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
      }
    />
  );
}

const EMPTY_COPY: Record<BoardViewId, { title: string; text: string }> = {
  all: {
    title: 'No requests yet',
    text: 'Requests appear here when they are submitted or imported in Admin, Data import.',
  },
  mine: { title: 'Your queue is empty', text: 'Requests you approve land here.' },
  needs_review: {
    title: 'Nothing to review',
    text: 'No imported request is missing a business unit, region or Function, or carries a review flag.',
  },
  untitled: {
    title: 'Every request has a title',
    text: 'Untitled legacy requests show up here until a PM gives them a title.',
  },
};

function EmptyBoard({
  view,
  filtered,
  onClear,
}: {
  view: BoardViewId;
  filtered: boolean;
  onClear: () => void;
}) {
  if (filtered) {
    return (
      <StatePanel
        title="No requests match these filters"
        action={
          <Button variant="secondary" onClick={onClear}>
            Clear filters
          </Button>
        }
      >
        Try fewer filters or other words.
      </StatePanel>
    );
  }
  return <StatePanel title={EMPTY_COPY[view].title}>{EMPTY_COPY[view].text}</StatePanel>;
}
