import { useEffect, useId, useState } from 'react';
import { statusColor } from '@/lib/statusColor';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { BoardIdea } from '../../lib/schema/request';
import {
  BOARD_COLUMNS,
  NOT_SURE_LABEL,
  REQUEST_TYPE_LABELS,
  REQUEST_TYPES,
  TIMING_KINDS,
  TIMING_LABELS,
} from '../../lib/schema/request';
import { BOARD_FILTER_KEYS, NOT_SURE_FILTER } from '../../lib/schema/board';
import { api } from '@/lib/api';
import { useFormOptions } from '@/hooks/useFormOptions';
import { inputClass, Select } from '@/components/form/fields';
import { IdeaCard } from '@/components/ideas/IdeaCard';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/states/StatePanel';
import { cn } from '@/lib/utils';

const SEARCH_MIN = 3;
const PARAM_KEYS = ['q', ...BOARD_FILTER_KEYS] as const;
const CLOSED_PARAM = 'closed';
type Option = { value: string; label: string };

/**
 * Request board (BUILD_SPEC "/ Request board"): every published request in its decision column, newest first.
 * Read-only for everyone; the only action is the upvote. Search and filters live in the URL.
 */
export function IdeaBoardPage() {
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(
    PARAM_KEYS.map((k) => [k, params.get(k) ?? '']).filter(([, v]) => v),
  ) as Record<string, string>;
  const activeFilters = BOARD_FILTER_KEYS.filter((k) => filters[k]).length + (filters.q ? 1 : 0);

  const showClosed = params.get(CLOSED_PARAM) === 'true';

  const query = useQuery({
    queryKey: ['board', filters, showClosed],
    queryFn: () =>
      api<{ ideas: BoardIdea[] }>(
        `/api/board?${new URLSearchParams(showClosed ? { ...filters, [CLOSED_PARAM]: 'true' } : filters)}`,
      ),
    placeholderData: (previous) => previous,
  });
  const options = useFormOptions();

  // Functional updates: a pending search and a filter change never overwrite each other.
  const set = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  // Search box: debounced into ?q= (3+ characters, like the server).
  const searchId = useId();
  const urlQ = params.get('q') ?? '';
  const [text, setText] = useState(urlQ);
  const effective = (t: string) => (t.trim().length >= SEARCH_MIN ? t.trim() : '');
  useEffect(() => {
    const t = setTimeout(() => set('q', effective(text)), 300);
    return () => clearTimeout(t);
  }, [text]);
  // The address changed without the box (nav link, back button, Clear filters): show what is applied.
  useEffect(() => {
    if (effective(text) !== urlQ) setText(urlQ);
  }, [urlQ]);

  const o = options.data;
  const selects: Array<{ key: (typeof BOARD_FILTER_KEYS)[number]; label: string; options: Option[] }> = [
    {
      key: 'type',
      label: 'Type',
      options: REQUEST_TYPES.map((t) => ({ value: t, label: REQUEST_TYPE_LABELS[t] })),
    },
    {
      key: 'functionId',
      label: 'Function',
      options: [
        ...(o?.functions ?? []).map((f) => ({ value: f.id, label: f.label })),
        { value: NOT_SURE_FILTER, label: NOT_SURE_LABEL },
      ],
    },
    {
      key: 'businessUnitId',
      label: 'Business',
      options: (o?.businessUnits ?? []).map((b) => ({ value: b.id, label: b.label })),
    },
    {
      key: 'regionId',
      label: 'Region',
      options: (o?.regions ?? []).map((r) => ({ value: r.id, label: r.label })),
    },
    {
      key: 'timing',
      label: 'Timing',
      options: TIMING_KINDS.map((t) => ({ value: t, label: TIMING_LABELS[t] })),
    },
  ];

  const ideas = query.data?.ideas ?? [];
  const nothingPublished = query.isSuccess && ideas.length === 0 && activeFilters === 0;
  // The Show closed toggle must stay reachable even when only closed requests exist.
  const showControls = !query.isError;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Request board</h1>
          <p className="mt-1 max-w-2xl text-sm text-text-2">
            Requests IS PMs have published, grouped by where they are in the process. Upvote the ones that
            would help your team. Votes show demand; they don’t decide priority.
          </p>
        </div>
        <p className="text-sm text-text-2" aria-live="polite">
          {query.isSuccess &&
            (activeFilters > 0 ? (
              `${ideas.length} ${ideas.length === 1 ? 'request matches' : 'requests match'}`
            ) : (
              <>
                <strong className="font-semibold text-ink">{ideas.length}</strong> published{' '}
                {ideas.length === 1 ? 'request' : 'requests'}
              </>
            ))}
        </p>
      </div>

      {showControls && (
        <div className="flex flex-col gap-3" role="search" aria-label="Search and filter requests">
          <div className="flex flex-col gap-1">
            <label htmlFor={searchId} className="sr-only">
              Search requests
            </label>
            <div className="relative max-w-xl">
              <Search
                className="pointer-events-none absolute top-3.5 left-3 size-[18px] text-muted"
                aria-hidden
              />
              <input
                id={searchId}
                type="search"
                value={text}
                maxLength={300}
                onChange={(e) => setText(e.target.value)}
                placeholder="Search requests, e.g. compromised accounts"
                className={cn(inputClass, 'pl-9')}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selects.map((s) => (
              <label
                key={s.key}
                className="flex h-11 w-44 items-center gap-1.5 rounded-md border border-line-strong bg-surface pl-3 text-[13px] font-medium text-muted"
              >
                {s.label}
                <Select
                  value={filters[s.key] ?? ''}
                  onChange={(e) => set(s.key, e.target.value)}
                  className="h-full min-h-0 min-w-0 flex-1 border-0 bg-transparent px-1 py-0 font-semibold text-ink"
                >
                  <option value="">All</option>
                  {s.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </label>
            ))}
            <label className="flex h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={showClosed}
                onChange={(e) => set(CLOSED_PARAM, e.target.checked ? 'true' : '')}
                className="size-4 accent-accent"
              />
              Show rejected, cancelled and merged
            </label>
            {activeFilters > 0 && (
              <Button
                variant="ghost"
                onClick={() =>
                  setParams(
                    showClosed ? new URLSearchParams({ [CLOSED_PARAM]: 'true' }) : new URLSearchParams(),
                    {
                      replace: true,
                    },
                  )
                }
              >
                Clear filters
              </Button>
            )}
          </div>
        </div>
      )}

      {query.isPending && <p className="text-sm text-muted">Loading requests…</p>}
      {query.isError && (
        <StatePanel
          tone="error"
          title="The Request board couldn't load"
          action={
            <Button variant="secondary" onClick={() => void query.refetch()}>
              Try again
            </Button>
          }
        >
          {query.error.message}
        </StatePanel>
      )}
      {nothingPublished && (
        <StatePanel title={showClosed ? 'No requests yet.' : 'No open requests yet.'}>
          When an IS PM publishes a request, it shows up here for everyone to see and upvote.
          {!showClosed &&
            ' Closed requests (rejected, cancelled, merged) are hidden: turn on “Show rejected, cancelled and merged” to see them.'}{' '}
          Have something IS should look at? Choose New request.
        </StatePanel>
      )}
      {query.isSuccess && ideas.length === 0 && activeFilters > 0 && (
        <StatePanel title="No requests match">
          Try fewer filters or other words. Not here at all? You can submit it as a new request.
        </StatePanel>
      )}

      {ideas.length > 0 && (
        <div
          role="region"
          aria-label="Request board columns"
          tabIndex={0}
          aria-busy={query.isFetching}
          className="relative -mx-1 flex gap-4 overflow-x-auto px-1 pb-3"
        >
          {BOARD_COLUMNS.filter((c) => showClosed || !c.closed).map((col) => {
            const column = ideas.filter((i) => col.statuses.includes(i.status));
            const headingId = `board-column-${col.id}`;
            return (
              <section
                key={col.id}
                aria-labelledby={headingId}
                className="flex w-80 shrink-0 flex-col gap-3 rounded-lg bg-lane p-3"
              >
                <h2
                  id={headingId}
                  className="flex items-center justify-between gap-2 text-[15px] font-semibold"
                >
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className="size-2.5 rounded-full"
                      style={{ backgroundColor: statusColor(col.id) }}
                    />
                    {col.label}
                  </span>
                  <span className="rounded-full bg-surface px-2 text-xs font-semibold text-text-2 tabular-nums">
                    {column.length}
                  </span>
                </h2>
                <p className="-mt-2 text-xs font-medium text-muted-lane">{col.description}</p>
                {column.length === 0 ? (
                  <p className="text-sm text-muted-lane">No requests here.</p>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {column.map((idea) => (
                      <li key={idea.refCode}>
                        <IdeaCard idea={idea} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
