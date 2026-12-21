/**
 * PM dashboard (BUILD_SPEC "PM dashboard"): three tiles counted from request fields and PM decisions, never from AI,
 * so it is correct with AI off. Each count clicks through to the Review queue with the matching filters, and every chart
 * has a table with the same numbers for keyboard and screen reader users.
 */
import { useId, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  GAP_KINDS,
  GAP_LABELS,
  REQUEST_TYPE_LABELS,
  REQUEST_TYPES,
  STATUS_LABELS,
  TIMING_KINDS,
  TIMING_LABELS,
  type GapKind,
  type RequestStatus,
} from '../../../lib/schema/request';
import type { DashboardData } from '../../../lib/schema/dashboard';
import { inputClass, Select } from '@/components/form/fields';
import { StatePanel } from '@/components/states/StatePanel';
import { Button } from '@/components/ui/button';
import { useDashboard } from '@/hooks/useDashboard';
import { useTriageOptions } from '@/hooks/useTriage';
import { cn } from '@/lib/utils';

/** One colour per status; the legend and the table carry the same information for anyone who cannot tell them apart. */
const STATUS_COLORS: Record<RequestStatus, string> = {
  draft: '#9ca3af',
  submitted: '#94a3b8',
  in_triage: '#3b82f6',
  needs_info: '#f59e0b',
  approved: '#10b981',
  planned: '#14b8a6',
  in_progress: '#6366f1',
  delivered: '#22c55e',
  rejected: '#ef4444',
  cancelled: '#f97316',
  duplicate: '#a855f7',
  archived: '#6b7280',
};

const FILTER_KEYS = ['from', 'to', 'type', 'timing', 'businessUnitId', 'regionId', 'closed'] as const;
const GAP_BAR = '#b7791f';

/** The URL filters as a Review queue query, plus whatever this click-through adds. */
function workbenchLink(params: URLSearchParams, extra: Record<string, string>): string {
  const out = new URLSearchParams();
  for (const key of ['from', 'to', 'type', 'timing', 'businessUnitId', 'regionId'] as const) {
    const value = params.get(key);
    if (value) out.set(key, value);
  }
  for (const [k, v] of Object.entries(extra)) out.set(k, v);
  return `/triage?${out.toString()}`;
}

export function DashboardPage() {
  const [params, setParams] = useSearchParams();
  const search = FILTER_KEYS.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : []))
    .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
    .join('&');
  const { data, isPending, isError, refetch, isFetching } = useDashboard(search);
  const { data: options } = useTriageOptions();
  const closed = params.get('closed') === 'true';

  const set = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const hasFilters = FILTER_KEYS.some((k) => k !== 'closed' && params.get(k));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Reports</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Counted from request answers and PM decisions, not from AI. Select a bar or a number to open those
          requests in the Review queue.
        </p>
      </div>

      <form
        role="search"
        aria-label="Reports filters"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => e.preventDefault()}
      >
        <DateField label="Submitted from" value={params.get('from')} onChange={(v) => set('from', v)} />
        <DateField label="Submitted to" value={params.get('to')} onChange={(v) => set('to', v)} />
        <FilterSelect
          label="Type"
          value={params.get('type')}
          onChange={(v) => set('type', v)}
          options={REQUEST_TYPES.map((t) => ({ value: t, label: REQUEST_TYPE_LABELS[t] }))}
        />
        <FilterSelect
          label="Timing"
          value={params.get('timing')}
          onChange={(v) => set('timing', v)}
          options={TIMING_KINDS.map((t) => ({ value: t, label: TIMING_LABELS[t] }))}
        />
        <FilterSelect
          label="Business"
          value={params.get('businessUnitId')}
          onChange={(v) => set('businessUnitId', v)}
          options={(options?.businessUnits ?? []).map((b) => ({ value: b.id, label: b.label }))}
        />
        <FilterSelect
          label="Region"
          value={params.get('regionId')}
          onChange={(v) => set('regionId', v)}
          options={(options?.regions ?? []).map((r) => ({ value: r.id, label: r.label }))}
        />
        <label className="flex h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={closed}
            onChange={(e) => set('closed', e.target.checked ? 'true' : null)}
            className="size-4 accent-ink"
          />
          Include closed in the status chart
        </label>
        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setParams((prev) => {
                const next = new URLSearchParams(prev);
                for (const k of FILTER_KEYS) if (k !== 'closed') next.delete(k);
                return next;
              })
            }
          >
            Clear filters
          </Button>
        )}
      </form>

      {isPending && <p className="text-sm text-muted">Loading the dashboard…</p>}
      {isError && (
        <StatePanel
          tone="error"
          title="The dashboard did not load"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        >
          Nothing was changed. Try again in a moment.
        </StatePanel>
      )}
      {data && (
        <div className={cn('flex flex-col gap-6', isFetching && 'opacity-70')} aria-busy={isFetching}>
          <StatusByFunctionTile data={data} params={params} />
          <div className="grid gap-6 lg:grid-cols-2">
            <MissingInfoTile data={data} params={params} />
            <DuplicatesTile data={data} params={params} />
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Tiles
// ------------------------------------------------------------------------------------------------

function Tile({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface px-5 py-4"
    >
      <div>
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {hint && <p className="text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function StatusByFunctionTile({ data, params }: { data: DashboardData; params: URLSearchParams }) {
  const navigate = useNavigate();
  const { rows, total } = data.statusByFunction;
  const closed = params.get('closed') === 'true';
  const go = (status: RequestStatus, functionId: string) =>
    navigate(
      workbenchLink(params, {
        status,
        functionId,
        ...(closed || isClosed(status) ? { closed: 'true' } : {}),
      }),
    );
  // Only statuses that have a count get a legend entry and a column.
  const used = data.statuses.filter((s) => rows.some((r) => (r.byStatus[s] ?? 0) > 0));

  return (
    <Tile
      title="Requests by status and Function"
      hint={`${total} ${total === 1 ? 'request' : 'requests'}. "Not sure" is its own row. A Function is the PM-confirmed one, else the one the requester chose.`}
    >
      {total === 0 ? (
        <p className="text-sm text-muted">No requests match these filters.</p>
      ) : (
        <>
          <div
            role="img"
            aria-label={`Stacked bar chart of ${total} requests by status for each of ${rows.length} Functions. The table below has the same numbers.`}
            style={{ height: Math.max(220, rows.length * 34 + 80) }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={rows.map((r) => ({ label: r.label, functionId: r.functionId, ...r.byStatus }))}
                layout="vertical"
                margin={{ left: 8, right: 16 }}
              >
                <CartesianGrid stroke="var(--line)" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={170}
                  tick={{ fill: 'var(--ink)', fontSize: 12 }}
                  interval={0}
                />
                <Tooltip
                  cursor={{ fill: 'var(--line)', opacity: 0.4 }}
                  contentStyle={{
                    background: 'var(--surface)',
                    border: '1px solid var(--line)',
                    color: 'var(--ink)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {used.map((status) => (
                  <Bar
                    key={status}
                    dataKey={status}
                    name={STATUS_LABELS[status]}
                    stackId="status"
                    fill={STATUS_COLORS[status]}
                    cursor="pointer"
                    onClick={(entry: unknown) => {
                      const id = (entry as { payload?: { functionId?: string } }).payload?.functionId;
                      if (id) go(status, id);
                    }}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted hover:text-ink">View as a table</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[32rem] border-collapse text-left">
                <caption className="sr-only">
                  Requests by Function and status. Each number opens those requests.
                </caption>
                <thead>
                  <tr className="border-b border-line text-xs text-muted">
                    <th scope="col" className="py-1.5 pr-3 font-medium">
                      Function
                    </th>
                    {used.map((s) => (
                      <th key={s} scope="col" className="px-2 py-1.5 text-right font-medium">
                        {STATUS_LABELS[s]}
                      </th>
                    ))}
                    <th scope="col" className="px-2 py-1.5 text-right font-medium">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.functionId} className="border-b border-line/60">
                      <th scope="row" className="py-1.5 pr-3 font-normal">
                        {r.label}
                      </th>
                      {used.map((s) => (
                        <td key={s} className="px-2 py-1.5 text-right tabular-nums">
                          {(r.byStatus[s] ?? 0) > 0 ? (
                            <Link
                              to={workbenchLink(params, {
                                status: s,
                                functionId: r.functionId,
                                ...(closed || isClosed(s) ? { closed: 'true' } : {}),
                              })}
                              className="underline underline-offset-2"
                            >
                              {r.byStatus[s]}
                              <span className="sr-only">
                                {' '}
                                {STATUS_LABELS[s]} requests for {r.label}
                              </span>
                            </Link>
                          ) : (
                            <span className="text-muted">0</span>
                          )}
                        </td>
                      ))}
                      <td className="px-2 py-1.5 text-right font-medium tabular-nums">{r.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </Tile>
  );
}

const isClosed = (s: RequestStatus) =>
  s === 'rejected' || s === 'cancelled' || s === 'duplicate' || s === 'archived';

function MissingInfoTile({ data, params }: { data: DashboardData; params: URLSearchParams }) {
  const navigate = useNavigate();
  const { open, withGaps, byGap } = data.missingInfo;
  const bars = GAP_KINDS.map((kind) => ({ kind, label: GAP_LABELS[kind], count: byGap[kind] }));

  return (
    <Tile
      title="Missing key information"
      hint="Requests still waiting on someone (not closed or delivered) with at least one gap. These are rules, not AI."
    >
      <p className="flex items-baseline gap-2">
        <span className="text-4xl font-semibold tabular-nums">{withGaps}</span>
        <span className="text-sm text-muted">
          of {open} open {open === 1 ? 'request' : 'requests'}
        </span>
      </p>
      {open === 0 ? (
        <p className="text-sm text-muted">No open requests match these filters.</p>
      ) : (
        <>
          <div
            role="img"
            aria-label={`Bar chart of gaps: ${bars.map((b) => `${b.label} ${b.count}`).join(', ')}. The list below has the same numbers.`}
            style={{ height: 180 }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bars} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid stroke="var(--line)" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={150}
                  tick={{ fill: 'var(--ink)', fontSize: 12 }}
                  interval={0}
                />
                <Tooltip
                  cursor={{ fill: 'var(--line)', opacity: 0.4 }}
                  contentStyle={{
                    background: 'var(--surface)',
                    border: '1px solid var(--line)',
                    color: 'var(--ink)',
                  }}
                />
                <Bar
                  dataKey="count"
                  name="Requests"
                  fill={GAP_BAR}
                  cursor="pointer"
                  onClick={(entry: unknown) => {
                    const kind = (entry as { payload?: { kind?: GapKind } }).payload?.kind;
                    if (kind) navigate(workbenchLink(params, { gap: kind }));
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="divide-y divide-line/60 text-sm">
            {bars.map((b) => (
              <li key={b.kind} className="flex items-center justify-between py-1.5">
                <span>{b.label}</span>
                {b.count > 0 ? (
                  <Link
                    to={workbenchLink(params, { gap: b.kind })}
                    className="underline underline-offset-2 tabular-nums"
                  >
                    {b.count}
                    <span className="sr-only"> requests: {b.label}</span>
                  </Link>
                ) : (
                  <span className="text-muted tabular-nums">0</span>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">
            A request with two gaps counts once above and once in each row.
          </p>
        </>
      )}
    </Tile>
  );
}

function DuplicatesTile({ data, params }: { data: DashboardData; params: URLSearchParams }) {
  const { allTime, thisQuarter, quarterLabel } = data.duplicates;
  const link = workbenchLink(params, { status: 'duplicate', closed: 'true' });
  return (
    <Tile title="Merged requests" hint="Pairs a PM merged. Suggestions nobody confirmed are not counted.">
      <dl className="grid grid-cols-2 gap-4">
        <div>
          <dt className="text-sm text-muted">This quarter{quarterLabel ? ` (${quarterLabel})` : ''}</dt>
          <dd className="text-4xl font-semibold tabular-nums">{thisQuarter}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">All time</dt>
          <dd className="text-4xl font-semibold tabular-nums">{allTime}</dd>
        </div>
      </dl>
      <Link to={link} className="text-sm underline underline-offset-2">
        Open the merged requests in the Review queue
      </Link>
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------------
// Filter controls
// ------------------------------------------------------------------------------------------------

function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      <input
        type="date"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        className={cn(inputClass, 'h-8 w-40 py-1 text-ink')}
      />
    </label>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      <Select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        className="h-8 w-40 py-1 text-ink"
      >
        <option value="">All</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </label>
  );
}
