import { useEffect, useId, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  GAP_LABELS,
  NOT_SURE_LABEL,
  REQUEST_TYPE_LABELS,
  REQUEST_TYPES,
  STATUS_LABELS,
  TIMING_KINDS,
  TIMING_LABELS,
} from '../../../lib/schema/request';
import type { TriageOptions } from '../../../lib/schema/triage';
import { TRIAGE_GROUPS, TRIAGE_STATUSES } from '../../../lib/schema/triage';
import { inputClass, Select } from '@/components/form/fields';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { GROUP_LABELS, hasFilters, parseGroup } from './boardGroups';
import { formatDate } from '@/lib/format';
import type { GapKind } from '../../../lib/schema/request';

const SEARCH_MIN = 3;

export type BoardViewId = 'all' | 'mine' | 'needs_review' | 'untitled';

const VIEWS: Array<{ id: BoardViewId; label: string }> = [
  { id: 'all', label: 'All requests' },
  { id: 'mine', label: 'My queue' },
  { id: 'needs_review', label: 'Needs review' },
  { id: 'untitled', label: 'Untitled' },
];

const SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'votes', label: 'Most votes' },
];

/** The view switcher choice from the URL (view + queue). */
export function boardView(params: URLSearchParams): BoardViewId {
  const view = params.get('view');
  if (view === 'needs_review' || view === 'untitled') return view;
  return params.get('queue') === 'mine' ? 'mine' : 'all';
}

type Option = { value: string; label: string };

type Props = {
  params: URLSearchParams;
  /** Set (string) or remove (null) URL parameters in one functional update. */
  update: (changes: Record<string, string | null>) => void;
  total: number | null;
  options: TriageOptions | undefined;
};

/** Workbench toolbar: view, search, filters, grouping and sort. Every value lives in the URL. */
export function BoardToolbar({ params, update, total, options }: Props) {
  const view = boardView(params);
  const searchId = useId();

  // Search box: debounced into ?q= (3+ characters, like the server's search).
  const urlQ = params.get('q') ?? '';
  const [text, setText] = useState(urlQ);
  const effective = (t: string) => (t.trim().length >= SEARCH_MIN ? t.trim() : '');
  const updateRef = useRef(update);
  updateRef.current = update;
  useEffect(() => {
    const value = effective(text);
    if (value === urlQ) return;
    const t = setTimeout(() => updateRef.current({ q: value || null }), 300);
    return () => clearTimeout(t);
  }, [text]);
  // The address changed without the box (back button, Clear filters): show what is applied.
  useEffect(() => {
    if (effective(text) !== urlQ) setText(urlQ);
  }, [urlQ]);

  const selects: Array<{ key: string; label: string; options: Option[] }> = [
    {
      key: 'status',
      label: 'Status',
      options: TRIAGE_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] })),
    },
    {
      key: 'type',
      label: 'Type',
      options: REQUEST_TYPES.map((t) => ({ value: t, label: REQUEST_TYPE_LABELS[t] })),
    },
    {
      key: 'timing',
      label: 'Timing',
      options: TIMING_KINDS.map((t) => ({ value: t, label: TIMING_LABELS[t] })),
    },
    {
      key: 'functionId',
      label: 'Function',
      options: [
        ...(options?.functions ?? []).map((f) => ({ value: f.id, label: f.label })),
        { value: 'not_sure', label: NOT_SURE_LABEL },
      ],
    },
    {
      key: 'businessUnitId',
      label: 'Business',
      options: (options?.businessUnits ?? []).map((b) => ({ value: b.id, label: b.label })),
    },
    {
      key: 'regionId',
      label: 'Region',
      options: (options?.regions ?? []).map((r) => ({ value: r.id, label: r.label })),
    },
  ];

  const setView = (id: BoardViewId) =>
    update({
      view: id === 'needs_review' || id === 'untitled' ? id : null,
      queue: id === 'mine' ? 'mine' : null,
    });

  const clearFilters = () => {
    setText('');
    update({
      q: null,
      type: null,
      timing: null,
      functionId: null,
      businessUnitId: null,
      regionId: null,
      status: null,
      gap: null,
      from: null,
      to: null,
    });
  };

  const selectClass = 'h-8 w-40 py-1 text-ink';
  const gapParam = params.get('gap');
  const gap = gapParam && gapParam in GAP_LABELS ? (gapParam as GapKind) : null;
  const from = params.get('from');
  const to = params.get('to');

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="View" className="flex gap-1 rounded-lg bg-lane p-1">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={view === v.id}
              onClick={() => setView(v.id)}
              className={cn(
                'min-h-9 rounded-md px-4 text-sm font-medium transition-colors',
                view === v.id
                  ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(25,21,19,.08)]'
                  : 'text-muted-lane hover:text-ink',
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
        <p className="text-sm text-text-2 tabular-nums" aria-live="polite">
          {total !== null && `${total} ${total === 1 ? 'request' : 'requests'}`}
        </p>
      </div>

      <div role="search" aria-label="Search and filter requests" className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1 text-xs text-muted">
          <label htmlFor={searchId}>Search</label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted" aria-hidden />
            <input
              id={searchId}
              type="search"
              value={text}
              maxLength={300}
              onChange={(e) => setText(e.target.value)}
              placeholder="Title, answers or IS-REQ-…"
              className={cn(inputClass, 'h-8 w-64 py-1 pl-8')}
            />
          </div>
        </div>
        {selects.map((s) => (
          <label key={s.key} className="flex flex-col gap-1 text-xs text-muted">
            {s.label}
            <Select
              value={params.get(s.key) ?? ''}
              onChange={(e) => update({ [s.key]: e.target.value || null })}
              className={selectClass}
            >
              <option value="">All</option>
              {s.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </label>
        ))}
        <label className="flex flex-col gap-1 text-xs text-muted">
          Group by
          <Select
            value={parseGroup(params.get('group'))}
            onChange={(e) => update({ group: e.target.value === 'status' ? null : e.target.value })}
            className={selectClass}
          >
            {TRIAGE_GROUPS.map((g) => (
              <option key={g} value={g}>
                {GROUP_LABELS[g]}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Sort
          <Select
            value={params.get('sort') ?? 'newest'}
            onChange={(e) => update({ sort: e.target.value === 'newest' ? null : e.target.value })}
            className={selectClass}
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={params.get('closed') === 'true'}
            onChange={(e) => update({ closed: e.target.checked ? 'true' : null })}
            className="size-4 accent-ink"
          />
          Show closed
        </label>
        {hasFilters(params) && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        )}
      </div>

      {/* Filters that arrive from the dashboard have no dropdown here, so show each one and let it be removed. */}
      {(gap || from || to) && (
        <ul aria-label="Filters from the dashboard" className="flex flex-wrap gap-2">
          {gap && (
            <FilterChip
              label={`Missing information: ${GAP_LABELS[gap]}`}
              onRemove={() => update({ gap: null })}
            />
          )}
          {(from || to) && (
            <FilterChip
              label={`Submitted ${from ? formatDate(from) : 'any time'} to ${to ? formatDate(to) : 'today'}`}
              onRemove={() => update({ from: null, to: null })}
            />
          )}
        </ul>
      )}
    </div>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <li className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-xs">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove filter: ${label}`}
        className="rounded p-0.5 text-muted hover:text-ink"
      >
        <X className="size-3" aria-hidden />
      </button>
    </li>
  );
}
