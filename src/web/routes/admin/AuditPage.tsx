/**
 * Admin › Audit log (BUILD_SPEC "Admin console pages"): role changes, admin actions, status changes and vote removals,
 * filterable by who, what and when, with a CSV export of whatever is filtered.
 */
import { useEffect, useId, useState } from 'react';
import { Download } from 'lucide-react';
import { AUDIT_CATEGORIES } from '../../../lib/schema/admin';
import { AdminPage, ErrorLine } from '@/components/admin/AdminPage';
import { announce } from '@/components/triage/decisions/announce';
import { inputClass, Select } from '@/components/form/fields';
import { StatePanel } from '@/components/states/StatePanel';
import { Button } from '@/components/ui/button';
import { useAuditExport, useAuditLog } from '@/hooks/useAdmin';
import { cn } from '@/lib/utils';

const WHEN = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short' });

export function AuditPage() {
  const actorId = useId();
  const [category, setCategory] = useState('');
  const [action, setAction] = useState('');
  const [actorText, setActorText] = useState('');
  const [actor, setActor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const exportCsv = useAuditExport();

  useEffect(() => {
    const t = setTimeout(() => {
      setActor(actorText.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [actorText]);

  const filters = Object.entries({ category, action, actor, from, to }).filter(([, v]) => v);
  const filterSearch = new URLSearchParams(filters).toString();
  const search = new URLSearchParams([...filters, ...(page > 1 ? [['page', String(page)]] : [])]).toString();
  const { data, isPending, isError, refetch, isFetching } = useAuditLog(search);
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const change = (set: (v: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };
  const hasFilters = filters.length > 0;

  return (
    <AdminPage
      title="Audit log"
      intro="Who changed access, picklists, quarters and settings, who changed a request's status, and who removed a vote. Entries cannot be edited or deleted here."
    >
      <div role="search" aria-label="Filter the audit log" className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted">
          What
          <Select
            value={category}
            onChange={(e) => change(setCategory)(e.target.value)}
            className="h-8 w-52 py-1 text-ink"
          >
            <option value="">Everything</option>
            {AUDIT_CATEGORIES.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Action
          <Select
            value={action}
            onChange={(e) => change(setAction)(e.target.value)}
            className="h-8 w-44 py-1 text-ink"
          >
            <option value="">Any</option>
            {(data?.actions ?? []).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </Select>
        </label>
        <div className="flex flex-col gap-1 text-xs text-muted">
          <label htmlFor={actorId}>Who (name or email)</label>
          <input
            id={actorId}
            type="search"
            maxLength={120}
            value={actorText}
            onChange={(e) => setActorText(e.target.value)}
            className={cn(inputClass, 'h-8 w-52 py-1 text-ink')}
          />
        </div>
        <label className="flex flex-col gap-1 text-xs text-muted">
          From
          <input
            type="date"
            value={from}
            onChange={(e) => change(setFrom)(e.target.value)}
            className={cn(inputClass, 'h-8 w-40 py-1 text-ink')}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          To
          <input
            type="date"
            value={to}
            onChange={(e) => change(setTo)(e.target.value)}
            className={cn(inputClass, 'h-8 w-40 py-1 text-ink')}
          />
        </label>
        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setCategory('');
              setAction('');
              setActorText('');
              setActor('');
              setFrom('');
              setTo('');
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          className="ml-auto"
          disabled={exportCsv.isPending}
          aria-busy={exportCsv.isPending}
          onClick={() =>
            exportCsv.mutate(filterSearch, {
              onSuccess: () => announce('The audit log export was downloaded.'),
            })
          }
        >
          <Download aria-hidden />
          {exportCsv.isPending ? 'Preparing…' : 'Export CSV'}
        </Button>
      </div>
      <ErrorLine error={exportCsv.error} />
      <p className="-mt-3 text-xs text-muted">
        The export covers everything that matches the filters, not just this page, and is recorded in the log.
      </p>

      {isPending && <p className="text-sm text-muted">Loading the log…</p>}
      {isError && (
        <StatePanel
          tone="error"
          title="The log did not load"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        >
          Nothing was changed. Try again in a moment.
        </StatePanel>
      )}
      {data && data.entries.length === 0 && (
        <StatePanel title="Nothing matches">
          {hasFilters ? 'Try different filters, or clear them.' : 'Nothing has been recorded yet.'}
        </StatePanel>
      )}
      {data && data.entries.length > 0 && (
        <div className={cn('overflow-x-auto rounded-lg border border-line', isFetching && 'opacity-70')}>
          <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
            <caption className="sr-only">
              Audit log, {data.total} {data.total === 1 ? 'entry' : 'entries'}, newest first
            </caption>
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th scope="col" className="px-4 py-2 font-medium">
                  When
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Who
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  What happened
                </th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.id} className="border-b border-line/60 align-top last:border-b-0">
                  <td className="px-4 py-2.5 whitespace-nowrap text-muted tabular-nums">
                    <time dateTime={e.at}>{WHEN.format(new Date(e.at))}</time>
                  </td>
                  <td className="px-3 py-2.5">
                    {e.actor ? (
                      <>
                        <p>{e.actor.name ?? e.actor.email}</p>
                        {e.actor.name && <p className="text-xs text-muted">{e.actor.email}</p>}
                      </>
                    ) : (
                      <span className="text-muted">The system</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <p>{e.summary}</p>
                    <p className="text-xs text-muted">{e.action}</p>
                    {e.details !== null && e.details !== undefined && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-muted hover:text-ink">
                          Recorded change
                        </summary>
                        <pre className="mt-1 max-w-full overflow-x-auto rounded bg-line/40 p-2 text-xs">
                          {JSON.stringify(e.details, null, 2)}
                        </pre>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && (
        <nav aria-label="Pages" className="flex items-center gap-3 text-sm">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-muted tabular-nums" aria-live="polite">
            Page {data.page} of {lastPage} ({data.total} {data.total === 1 ? 'entry' : 'entries'})
          </span>
          <Button variant="secondary" size="sm" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}
    </AdminPage>
  );
}
