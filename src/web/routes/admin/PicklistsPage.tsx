/**
 * Admin › Picklists (BUILD_SPEC "Admin console pages"): the lists behind the request form. Add, rename, reorder and
 * deactivate items; deactivated items stay on old requests and drop out of new forms. For the 17 Functions an admin
 * edits what each one means (definition, examples), never which ones exist.
 */
import { useId, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { EDITABLE_LISTS, FUNCTION_LIST, type PicklistItem } from '../../../lib/schema/admin';
import { AdminPage, ErrorLine } from '@/components/admin/AdminPage';
import { announce } from '@/components/triage/decisions/announce';
import { inputClass, TextArea } from '@/components/form/fields';
import { StatePanel } from '@/components/states/StatePanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter } from '@/components/ui/dialog';
import {
  useAdminPicklist,
  useAdminPicklists,
  useCreateItem,
  useReorderItems,
  useUpdateItem,
} from '@/hooks/useAdmin';
import { cn } from '@/lib/utils';

const DEFAULT_LIST = EDITABLE_LISTS[0].key;

export function PicklistsPage() {
  const [params, setParams] = useSearchParams();
  const { data: lists } = useAdminPicklists();
  const known = [...EDITABLE_LISTS.map((l) => l.key), FUNCTION_LIST] as string[];
  const requested = params.get('list') ?? '';
  const list = known.includes(requested) ? requested : DEFAULT_LIST;

  return (
    <AdminPage
      title="Picklists"
      intro="The lists behind the request form. Deactivate an item instead of deleting it: it disappears from new forms and stays on the requests that already use it."
    >
      <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
        <nav aria-label="Lists">
          <ul className="flex flex-col gap-1">
            {(lists?.lists ?? []).map((l) => (
              <li key={l.key}>
                <button
                  type="button"
                  aria-current={l.key === list ? 'page' : undefined}
                  onClick={() => setParams({ list: l.key }, { replace: true })}
                  className={cn(
                    'flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm transition-colors',
                    l.key === list ? 'bg-line/70 font-medium' : 'text-muted hover:bg-line/40 hover:text-ink',
                  )}
                >
                  <span>{l.label}</span>
                  <span className="text-xs tabular-nums text-muted">
                    {l.active}
                    {l.active !== l.total && ` of ${l.total}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0">
          {list === FUNCTION_LIST ? <FunctionEditor /> : <ListEditor list={list} />}
        </div>
      </div>
    </AdminPage>
  );
}

// ------------------------------------------------------------------------------------------------
// Managed lists
// ------------------------------------------------------------------------------------------------

function ListEditor({ list }: { list: string }) {
  const meta = EDITABLE_LISTS.find((l) => l.key === list)!;
  const { data, isPending, isError, refetch } = useAdminPicklist(list);
  const update = useUpdateItem(list);
  const reorder = useReorderItems(list);
  const [editing, setEditing] = useState<PicklistItem | null>(null);
  const items = data?.items ?? [];

  function move(index: number, by: -1 | 1) {
    const ids = items.map((i) => i.id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    reorder.mutate(ids, {
      onSuccess: () => announce(`Moved ${items[index]!.label} ${by < 0 ? 'up' : 'down'}.`),
    });
  }

  return (
    <section aria-labelledby="list-title" className="flex flex-col gap-4">
      <h2 id="list-title" className="text-lg font-semibold">
        {meta.label}
      </h2>
      <AddItem list={list} one={meta.one} />

      {isPending && <p className="text-sm text-muted">Loading…</p>}
      {isError && (
        <StatePanel
          tone="error"
          title="The list did not load"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        >
          Nothing was changed. Try again in a moment.
        </StatePanel>
      )}
      {data && items.length === 0 && (
        <StatePanel title="Nothing here yet">Add the first {meta.one} above.</StatePanel>
      )}
      {(update.error || reorder.error) && !editing && <ErrorLine error={update.error ?? reorder.error} />}
      {items.length > 0 && (
        <ul
          className={cn(
            'divide-y divide-line rounded-lg border border-line',
            reorder.isPending && 'opacity-70',
          )}
        >
          {items.map((item, index) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className={cn('font-medium', !item.isActive && 'text-muted line-through')}>{item.label}</p>
                {item.description && <p className="truncate text-sm text-muted">{item.description}</p>}
              </div>
              {!item.isActive && <Badge className="text-signal">Deactivated</Badge>}
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={reorder.isPending || index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp aria-hidden />
                  <span className="sr-only">Move {item.label} up</span>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={reorder.isPending || index === items.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown aria-hidden />
                  <span className="sr-only">Move {item.label} down</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={update.isPending}
                  onClick={() => {
                    update.reset();
                    update.mutate(
                      { id: item.id, body: { isActive: !item.isActive } },
                      {
                        onSuccess: () =>
                          announce(`${item.label} is ${item.isActive ? 'deactivated' : 'active again'}.`),
                      },
                    );
                  }}
                >
                  {item.isActive ? 'Deactivate' : 'Reactivate'}
                  <span className="sr-only"> {item.label}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    update.reset();
                    setEditing(item);
                  }}
                >
                  Edit<span className="sr-only"> {item.label}</span>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">
        Renaming an item changes how it is shown everywhere, including on existing requests.
        {meta.required && ` At least one ${meta.one} must stay active: the request form needs it.`}
      </p>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        {editing && (
          <EditItem
            key={editing.id}
            item={editing}
            one={meta.one}
            busy={update.isPending}
            error={update.error}
            onSave={(body) =>
              update.mutate(
                { id: editing.id, body },
                {
                  onSuccess: () => {
                    announce(`${body.label} saved.`);
                    setEditing(null);
                  },
                },
              )
            }
          />
        )}
      </Dialog>
    </section>
  );
}

function AddItem({ list, one }: { list: string; one: string }) {
  const id = useId();
  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  const create = useCreateItem(list);

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(
      { label, description: description.trim() || null },
      {
        onSuccess: (item) => {
          announce(`${item.label} added.`);
          setLabel('');
          setDescription('');
        },
      },
    );
  }

  return (
    <form
      aria-label={`Add a ${one}`}
      onSubmit={submit}
      className="flex flex-col gap-2 rounded-lg border border-line px-4 py-3"
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1 text-xs text-muted">
          <label htmlFor={`${id}-label`}>New {one}</label>
          <input
            id={`${id}-label`}
            required
            maxLength={120}
            value={label}
            onChange={(e) => {
              create.reset();
              setLabel(e.target.value);
            }}
            className={cn(inputClass, 'h-8 w-64 py-1 text-ink')}
          />
        </div>
        <div className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-muted">
          <label htmlFor={`${id}-description`}>Description (optional)</label>
          <input
            id={`${id}-description`}
            maxLength={600}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={cn(inputClass, 'h-8 py-1 text-ink')}
          />
        </div>
        <Button
          type="submit"
          size="sm"
          disabled={create.isPending || !label.trim()}
          aria-busy={create.isPending}
        >
          Add
        </Button>
      </div>
      <ErrorLine error={create.error} />
    </form>
  );
}

function EditItem({
  item,
  one,
  busy,
  error,
  onSave,
}: {
  item: PicklistItem;
  one: string;
  busy: boolean;
  error: unknown;
  onSave: (body: { label: string; description: string | null }) => void;
}) {
  const id = useId();
  const [label, setLabel] = useState(item.label);
  const [description, setDescription] = useState(item.description ?? '');
  return (
    <DialogContent
      title={`Edit ${item.label}`}
      description={`Renaming this ${one} changes how it is shown everywhere, including on existing requests.`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ label, description: description.trim() || null });
        }}
      >
        <DialogBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-1 text-xs text-muted">
            <label htmlFor={`${id}-label`}>Name</label>
            <input
              id={`${id}-label`}
              required
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className={cn(inputClass, 'text-ink')}
            />
          </div>
          <div className="flex flex-col gap-1 text-xs text-muted">
            <label htmlFor={`${id}-description`}>Description (optional)</label>
            <TextArea
              id={`${id}-description`}
              rows={3}
              maxLength={600}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="text-ink"
            />
          </div>
          <ErrorLine error={error} />
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" disabled={busy || !label.trim()} aria-busy={busy}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

// ------------------------------------------------------------------------------------------------
// The 17 Functions
// ------------------------------------------------------------------------------------------------

function FunctionEditor() {
  const { data, isPending, isError, refetch } = useAdminPicklist(FUNCTION_LIST);
  return (
    <section aria-labelledby="functions-title" className="flex flex-col gap-4">
      <h2 id="functions-title" className="text-lg font-semibold">
        Functions
      </h2>
      <p className="max-w-2xl text-sm text-muted">
        What each Function means. The request form shows the definition and the first two examples. The AI
        reads all of it when it suggests a Function, so clear wording and real examples make its suggestions
        better. The 17 Functions themselves are fixed.
      </p>
      {isPending && <p className="text-sm text-muted">Loading…</p>}
      {isError && (
        <StatePanel
          tone="error"
          title="The Functions did not load"
          action={
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        >
          Nothing was changed. Try again in a moment.
        </StatePanel>
      )}
      <ul className="flex flex-col gap-2">
        {(data?.items ?? []).map((fn) => (
          <li key={fn.id}>
            <FunctionRow fn={fn} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function FunctionRow({ fn }: { fn: PicklistItem }) {
  const id = useId();
  const update = useUpdateItem(FUNCTION_LIST);
  const [description, setDescription] = useState(fn.description ?? '');
  const [examples, setExamples] = useState((fn.examples ?? []).join('\n'));
  const [confused, setConfused] = useState(fn.confusedWith ?? '');
  const [saved, setSaved] = useState(false);

  const exampleList = examples
    .split('\n')
    .map((e) => e.trim())
    .filter(Boolean);
  const dirty =
    description !== (fn.description ?? '') ||
    exampleList.join('\n') !== (fn.examples ?? []).join('\n') ||
    confused !== (fn.confusedWith ?? '');

  function submit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    update.mutate(
      {
        id: fn.id,
        body: {
          description,
          examples: exampleList,
          confusedWith: confused.trim() || null,
        },
      },
      {
        onSuccess: () => {
          setSaved(true);
          announce(`${fn.label} saved.`);
        },
      },
    );
  }

  const field = (name: string, label: string, children: React.ReactNode) => (
    <div className="flex flex-col gap-1 text-xs text-muted">
      <label htmlFor={`${id}-${name}`}>{label}</label>
      {children}
    </div>
  );

  return (
    <details className="group rounded-lg border border-line">
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5">
        <span className="font-medium">{fn.label}</span>
        <span className="truncate text-sm text-muted">{fn.description || 'No definition yet'}</span>
      </summary>
      <form onSubmit={submit} className="flex flex-col gap-3 border-t border-line px-4 py-3">
        {field(
          'description',
          'Definition (shown on the request form)',
          <TextArea
            id={`${id}-description`}
            rows={3}
            required
            maxLength={600}
            value={description}
            onChange={(e) => {
              setSaved(false);
              setDescription(e.target.value);
            }}
            className="text-ink"
          />,
        )}
        {field(
          'examples',
          'Examples (one per line, up to five; the form shows the first two)',
          <TextArea
            id={`${id}-examples`}
            rows={3}
            value={examples}
            onChange={(e) => {
              setSaved(false);
              setExamples(e.target.value);
            }}
            className="text-ink"
          />,
        )}
        {field(
          'confused',
          'Often confused with (helps people and the AI tell look-alikes apart)',
          <TextArea
            id={`${id}-confused`}
            rows={2}
            maxLength={400}
            value={confused}
            onChange={(e) => {
              setSaved(false);
              setConfused(e.target.value);
            }}
            className="text-ink"
          />,
        )}
        <ErrorLine error={update.error} />
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={!dirty || update.isPending} aria-busy={update.isPending}>
            Save {fn.label}
          </Button>
          {saved && !dirty && (
            <p role="status" className="text-sm text-muted">
              Saved.
            </p>
          )}
        </div>
      </form>
    </details>
  );
}
