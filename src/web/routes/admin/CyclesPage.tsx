/**
 * Admin › Planning cycles (BUILD_SPEC "Admin console pages"): quarters and their planning cutoff dates. Open quarters
 * feed the Timing dropdown on the form and the cutoff banner. Quarters are closed, never deleted, so old requests keep
 * their timing.
 */
import { useId, useState, type FormEvent } from 'react';
import type { AdminCycle } from '../../../lib/schema/admin';
import { AdminPage, ErrorLine } from '@/components/admin/AdminPage';
import { announce } from '@/components/triage/decisions/announce';
import { inputClass } from '@/components/form/fields';
import { StatePanel } from '@/components/states/StatePanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { useAdminCycles, useCreateCycle, useUpdateCycle } from '@/hooks/useAdmin';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

type Draft = { label: string; cutoffDate: string; quarterStart: string; quarterEnd: string };
const EMPTY: Draft = { label: '', cutoffDate: '', quarterStart: '', quarterEnd: '' };

export function CyclesPage() {
  const { data, isPending, isError, refetch } = useAdminCycles();
  const update = useUpdateCycle();
  const [editing, setEditing] = useState<AdminCycle | null>(null);

  return (
    <AdminPage
      title="Planning cycles"
      intro="Quarters and their planning cutoff dates. Open quarters appear in the Timing dropdown on the request form, and the next open cutoff shows in the top bar. Close a quarter instead of deleting it."
    >
      <AddCycle />

      {isPending && <p className="text-sm text-muted">Loading quarters…</p>}
      {isError && (
        <StatePanel
          tone="error"
          title="The quarters did not load"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        >
          Nothing was changed. Try again in a moment.
        </StatePanel>
      )}
      {data && data.cycles.length === 0 && (
        <StatePanel title="No quarters yet">
          Add the next quarter above so people can pick it as their timing.
        </StatePanel>
      )}
      {update.error && !editing && <ErrorLine error={update.error} />}
      {data && data.cycles.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
            <caption className="sr-only">Planning cycles</caption>
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th scope="col" className="px-4 py-2 font-medium">
                  Quarter
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Cutoff
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Dates
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  In use
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.cycles.map((c) => (
                <tr key={c.id} className="border-b border-line/60 last:border-b-0">
                  <th scope="row" className="px-4 py-2.5 font-normal">
                    <p className="font-medium">{c.label}</p>
                    <Badge className={cn('mt-1', !c.isOpen && 'text-signal')}>
                      {c.isOpen ? 'Open' : 'Closed'}
                    </Badge>
                  </th>
                  <td className="px-3 py-2.5 tabular-nums">{formatDate(c.cutoffDate)}</td>
                  <td className="px-3 py-2.5 text-muted tabular-nums">
                    {formatDate(c.quarterStart)} to {formatDate(c.quarterEnd)}
                  </td>
                  <td className="px-3 py-2.5 text-muted tabular-nums">
                    {c.targetedBy + c.plannedIn === 0
                      ? 'Not used yet'
                      : `${c.targetedBy} targeting, ${c.plannedIn} planned`}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={update.isPending}
                        onClick={() => {
                          update.reset();
                          update.mutate(
                            { id: c.id, body: { isOpen: !c.isOpen } },
                            { onSuccess: () => announce(`${c.label} is ${c.isOpen ? 'closed' : 'open'}.`) },
                          );
                        }}
                      >
                        {c.isOpen ? 'Close' : 'Reopen'}
                        <span className="sr-only"> {c.label}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          update.reset();
                          setEditing(c);
                        }}
                      >
                        Edit<span className="sr-only"> {c.label}</span>
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        {editing && (
          <EditCycle
            key={editing.id}
            cycle={editing}
            busy={update.isPending}
            error={update.error}
            onSave={(draft) =>
              update.mutate(
                { id: editing.id, body: draft },
                {
                  onSuccess: () => {
                    announce(`${draft.label} saved.`);
                    setEditing(null);
                  },
                },
              )
            }
          />
        )}
      </Dialog>
    </AdminPage>
  );
}

function CycleFields({
  draft,
  onChange,
  idPrefix,
}: {
  draft: Draft;
  onChange: (next: Draft) => void;
  idPrefix: string;
}) {
  const field = (key: keyof Draft, label: string, type: 'text' | 'date', hint?: string) => (
    <div className="flex flex-col gap-1 text-xs text-muted">
      <label htmlFor={`${idPrefix}-${key}`}>{label}</label>
      <input
        id={`${idPrefix}-${key}`}
        type={type}
        required
        maxLength={type === 'text' ? 40 : undefined}
        value={draft[key]}
        onChange={(e) => onChange({ ...draft, [key]: e.target.value })}
        placeholder={type === 'text' ? 'FY28 Q2' : undefined}
        aria-describedby={hint ? `${idPrefix}-${key}-hint` : undefined}
        className={cn(inputClass, 'h-8 py-1 text-ink', type === 'text' ? 'w-40' : 'w-44')}
      />
      {hint && (
        <span id={`${idPrefix}-${key}-hint`} className="max-w-44">
          {hint}
        </span>
      )}
    </div>
  );
  return (
    <>
      {field('label', 'Name', 'text')}
      {field('cutoffDate', 'Planning cutoff', 'date', 'Last day to submit for this quarter.')}
      {field('quarterStart', 'Quarter starts', 'date')}
      {field('quarterEnd', 'Quarter ends', 'date')}
    </>
  );
}

function AddCycle() {
  const id = useId();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const create = useCreateCycle();

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(draft, {
      onSuccess: (cycle) => {
        announce(`${cycle.label} added.`);
        setDraft(EMPTY);
      },
    });
  }

  return (
    <form
      aria-label="Add a quarter"
      onSubmit={submit}
      className="flex flex-col gap-2 rounded-lg border border-line px-5 py-4"
    >
      <h2 className="text-sm font-semibold">Add a quarter</h2>
      <div className="flex flex-wrap items-start gap-3">
        <CycleFields
          draft={draft}
          idPrefix={id}
          onChange={(next) => {
            create.reset();
            setDraft(next);
          }}
        />
        <Button
          type="submit"
          size="sm"
          className="mt-[1.15rem]"
          disabled={create.isPending}
          aria-busy={create.isPending}
        >
          Add
        </Button>
      </div>
      <ErrorLine error={create.error} />
    </form>
  );
}

function EditCycle({
  cycle,
  busy,
  error,
  onSave,
}: {
  cycle: AdminCycle;
  busy: boolean;
  error: unknown;
  onSave: (draft: Draft) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<Draft>({
    label: cycle.label,
    cutoffDate: cycle.cutoffDate,
    quarterStart: cycle.quarterStart,
    quarterEnd: cycle.quarterEnd,
  });
  return (
    <DialogContent
      title={`Edit ${cycle.label}`}
      description="Renaming changes how the quarter is shown everywhere, including on existing requests."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft);
        }}
      >
        <DialogBody className="flex flex-wrap items-start gap-3">
          <CycleFields draft={draft} idPrefix={id} onChange={setDraft} />
          <div className="w-full">
            <ErrorLine error={error} />
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" disabled={busy} aria-busy={busy}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
