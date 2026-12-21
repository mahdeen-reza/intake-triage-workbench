import { useId, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import type { ImportErrorResponse, ImportReport, ImportResponse } from '../../../lib/schema/admin';
import { STATUS_LABELS, type RequestStatus } from '../../../lib/schema/request';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/states/StatePanel';

type Loaded = { name: string; records: unknown };

/**
 * Admin › Data import. The file is read in the browser and sent as JSON; nothing is stored until
 * "Import" (commit). Reruns update rows by legacy ID (BUILD_SPEC "Legacy data migration").
 */
/** Matches the admin route's body limit (src/server/admin/routes.ts). */
const MAX_BYTES = 5 * 1024 * 1024;

export function DataImportPage() {
  const inputId = useId();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<Loaded | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  // Kept outside the mutation: TanStack clears mutation data while a new call is pending, and the report
  // (with its Import button) must stay on screen while the commit runs and after it fails.
  const [result, setResult] = useState<ImportResponse | null>(null);

  const run = useMutation({
    mutationFn: ({ mode, records }: { mode: 'dry-run' | 'commit'; records: unknown }) =>
      api<ImportResponse>(`/api/admin/import/legacy/${mode}`, {
        method: 'POST',
        body: JSON.stringify(records),
      }),
    onSuccess: (data) => {
      setResult(data);
      if (data.mode === 'commit') void queryClient.invalidateQueries({ queryKey: ['triage'] });
    },
  });

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const chosen = input.files?.[0];
    // Clear the input so choosing the same file again (e.g. after editing it) fires again.
    input.value = '';
    run.reset();
    setResult(null);
    setFile(null);
    setReadError(null);
    if (!chosen) return;
    if (chosen.size > MAX_BYTES) {
      setReadError(
        `${chosen.name} is larger than 5 MB. The mock dataset is about 75 KB; check you chose mock_requests.json.`,
      );
      return;
    }
    try {
      const records = JSON.parse(await chosen.text()) as unknown;
      setFile({ name: chosen.name, records });
      run.mutate({ mode: 'dry-run', records });
    } catch {
      setReadError(`${chosen.name} is not a JSON file. Choose seed/mock/mock_requests.json.`);
    }
  }

  const committing = run.isPending && run.variables?.mode === 'commit';
  const failedMode = run.isError ? run.variables?.mode : undefined;
  const committed = result?.mode === 'commit';
  const serverError = run.error instanceof ApiError ? (run.error.body as ImportErrorResponse | null) : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <Link to="/admin" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Admin
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">Data import</h1>
        <p className="mt-1 text-sm text-muted">
          Load the mock dataset, <code className="text-ink">seed/mock/mock_requests.json</code> (invented
          requests in the legacy format). A dry run shows what will change; nothing is saved until you import.
          Every legacy request arrives unpublished, and running the import again updates requests by legacy ID
          instead of duplicating them.
        </p>
      </div>

      <div className="rounded-lg border border-line bg-surface px-5 py-4">
        <label htmlFor={inputId} className="text-sm font-medium">
          Legacy-format file
        </label>
        <input
          id={inputId}
          type="file"
          accept="application/json,.json"
          onChange={onFile}
          disabled={run.isPending}
          className="mt-2 block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-bg file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-ink"
        />
        <p className="mt-2 text-xs text-muted">
          The file contains employee data. It is read by this page and sent only to IS Intake; keep it out of
          shared drives and git.
        </p>
      </div>

      {readError && (
        <StatePanel tone="error" title="Can't read this file">
          {readError}
        </StatePanel>
      )}

      <p className="text-sm text-muted" aria-live="polite">
        {run.isPending ? (committing ? 'Importing…' : 'Checking the file…') : ''}
      </p>

      {run.isError && (
        <StatePanel
          tone="error"
          title={
            serverError?.issues
              ? 'This file has problems'
              : failedMode === 'commit'
                ? 'The import failed'
                : 'The dry run failed'
          }
          action={
            failedMode === 'commit' && file ? (
              <Button
                variant="secondary"
                onClick={() => run.mutate({ mode: 'commit', records: file.records })}
              >
                Try the import again
              </Button>
            ) : undefined
          }
        >
          <p>{run.error.message}</p>
          {serverError?.issues && (
            <ul className="mt-2 list-disc pl-5">
              {serverError.issues.map((i) => (
                <li key={`${i.path}-${i.message}`}>
                  Record {i.path || '(file)'}: {i.message}
                </li>
              ))}
            </ul>
          )}
        </StatePanel>
      )}

      {result && file && (
        <section
          aria-labelledby="report-title"
          className="rounded-lg border border-line bg-surface px-5 py-4"
        >
          <h2 id="report-title" className="font-semibold">
            {committed ? `Imported ${result.report.total} legacy requests` : `Dry run: ${file.name}`}
          </h2>
          <Report report={result.report} committed={committed} />
          <div className="mt-5 flex flex-wrap gap-3">
            {committed ? (
              <Button asChild>
                <Link to="/triage?view=needs_review">
                  Open the review queue ({result.report.needsReview})
                </Link>
              </Button>
            ) : (
              <Button
                disabled={run.isPending}
                onClick={() => run.mutate({ mode: 'commit', records: file.records })}
              >
                {committing ? 'Importing…' : `Import ${result.report.total} requests`}
              </Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function Report({ report, committed }: { report: ImportReport; committed: boolean }) {
  const verb = committed ? '' : 'will be ';
  const statuses = Object.entries(report.byStatus) as Array<[RequestStatus, number]>;
  return (
    <div className="mt-3 flex flex-col gap-4 text-sm">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-3">
        <Stat label={`New requests ${verb}created`} value={report.toCreate} />
        <Stat label={`Existing requests ${verb}updated`} value={report.toUpdate} />
        <Stat label="Kept as PMs left them" value={report.keptPmEdited.length} />
        <Stat label="Need PM review" value={report.needsReview} />
        <Stat label="Untitled" value={report.untitled} />
        <Stat label="Suggested matches" value={report.suggestedRelations} />
        <Stat label="New requester accounts" value={report.newRequesters} />
      </dl>

      <div>
        <h3 className="font-medium">By status</h3>
        <p className="mt-1 text-muted">
          {statuses.map(([status, count]) => `${STATUS_LABELS[status]} ${count}`).join(', ')}
        </p>
      </div>

      {report.newInactivePicklistItems.length > 0 && (
        <div>
          <h3 className="font-medium">Values not in the picklists</h3>
          <p className="mt-1 text-muted">
            {committed ? 'Added' : 'Will be added'} as inactive items: they stay on the old requests and never
            appear in new forms.
          </p>
          <ul className="mt-1 list-disc pl-5">
            {report.newInactivePicklistItems.map((item) => (
              <li key={`${item.list}-${item.label}`}>
                {item.label} ({item.list.replace('_', ' ')}, {item.rows}{' '}
                {item.rows === 1 ? 'request' : 'requests'})
              </li>
            ))}
          </ul>
        </div>
      )}

      {report.unknownRequesterRows.length > 0 && (
        <div>
          <h3 className="font-medium">Requester not an email</h3>
          <p className="mt-1 text-muted">
            {report.unknownRequesterRows.join(', ')} {committed ? 'were' : 'will be'} filed under “Unknown
            requester”. The original value stays in the request’s original answers.
          </p>
        </div>
      )}

      {report.keptPmEdited.length > 0 && (
        <div>
          <h3 className="font-medium">Already worked on by a PM</h3>
          <p className="mt-1 text-muted">
            {report.keptPmEdited.join(', ')}: the PM’s version is kept; only the stored sheet row is
            refreshed.
          </p>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}
