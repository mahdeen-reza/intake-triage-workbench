/**
 * PM-owned fields of a request (Summary tab). Each field has an Edit button that opens an inline form, one field
 * at a time; saving sends only that field. Edits are logged in field_changes and the original answers never
 * change, so an edited field is marked "Edited" with who and when.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { NOT_SURE_LABEL } from '../../../lib/schema/request';
import { LIMITS } from '../../../lib/schema/submit';
import {
  TICKET_KEY,
  PUBLIC_REASON_MAX,
  PUBLIC_SUMMARY_MAX,
  type EditBody,
  type TriageDetail,
  type TriageOption,
} from '../../../lib/schema/triage';
import { useTriageAction, useTriageOptions } from '@/hooks/useTriage';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ChipGroup, Counter, Field, Select, TextArea, TextInput } from '@/components/form/fields';
import { formatDate } from '@/lib/format';
import { ActionError } from './decisions/ActionError';
import { announce } from './decisions/announce';
import { CycleSelect } from './decisions/CycleSelect';

type FieldKey =
  | 'function'
  | 'title'
  | 'business_units'
  | 'regions'
  | 'ticket_keys'
  | 'public_summary'
  | 'public_reason'
  | 'planned_quarter'
  | 'released_on';

const LABELS: Record<FieldKey, string> = {
  function: 'Function',
  title: 'Title',
  business_units: 'Business units',
  regions: 'Regions',
  ticket_keys: 'Ticket keys',
  public_summary: 'Public summary',
  public_reason: 'Public reason',
  planned_quarter: 'Planned quarter',
  released_on: 'Release date',
};

const PLANNED_OR_LATER = ['planned', 'in_progress', 'delivered'];
const TICKET_KEYS_MAX = 10;

type Changes = Omit<EditBody, 'version'>;
type SaveFn = (changes: Changes | null) => void;
/** Error + Save / Cancel. Pass `blocked` (a short reason) to disable Save and show why. */
type Footer = (blocked?: string) => ReactNode;
type FormProps = { detail: TriageDetail; onSave: SaveFn; onCancel: () => void; footer: Footer };

export function PmFieldsEditor({ detail }: { detail: TriageDetail }) {
  const ref = detail.card.refCode;
  const readOnly = detail.card.status === 'archived';
  const action = useTriageAction(ref);
  const [editing, setEditing] = useState<FieldKey | null>(null);
  const editButtons = useRef<Partial<Record<FieldKey, HTMLButtonElement | null>>>({});
  const [returnFocus, setReturnFocus] = useState<FieldKey | null>(null);

  useEffect(() => {
    if (returnFocus && editing === null) {
      editButtons.current[returnFocus]?.focus();
      setReturnFocus(null);
    }
  }, [returnFocus, editing]);

  const fields: FieldKey[] = [
    'function',
    'title',
    'business_units',
    'regions',
    'ticket_keys',
    'public_summary',
  ];
  const { status } = detail.card;
  if ((status === 'rejected' || status === 'cancelled') && detail.pm.isPublished && detail.pm.publicReason)
    fields.push('public_reason');
  if (PLANNED_OR_LATER.includes(status)) fields.push('planned_quarter');
  if (status === 'delivered') fields.push('released_on');

  function open(key: FieldKey) {
    action.reset();
    setEditing(key);
  }

  function close() {
    setReturnFocus(editing);
    setEditing(null);
    action.reset();
  }

  function save(key: FieldKey, changes: Changes | null) {
    if (action.isPending) return;
    if (!changes) return close(); // nothing changed
    action.mutate(
      { kind: 'edit', body: changes },
      {
        onSuccess: () => {
          announce(`${LABELS[key]} saved.`);
          close();
        },
      },
    );
  }

  const footer: Footer = (blocked) => (
    <>
      <ActionError refCode={ref} error={action.error} onReloaded={() => action.reset()} />
      {blocked && (
        <p id={`${ref}-save-blocked`} className="text-xs text-muted">
          {blocked}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={action.isPending || Boolean(blocked)}
          aria-busy={action.isPending}
          aria-describedby={blocked ? `${ref}-save-blocked` : undefined}
        >
          Save
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={close}>
          Cancel
        </Button>
      </div>
    </>
  );

  return (
    <section aria-label="PM fields">
      {readOnly && <p className="mb-2 text-sm text-muted">Archived requests are read-only.</p>}
      <dl className="divide-y divide-line">
        {fields.map((key) => {
          const isEditing = editing === key;
          const formProps: FormProps = {
            detail,
            onSave: (changes) => save(key, changes),
            onCancel: close,
            footer,
          };
          return (
            <div key={key} className="py-3 first:pt-0">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm font-medium">
                  {LABELS[key]}
                  <EditedMarker detail={detail} field={key} />
                </dt>
                {!readOnly && !isEditing && (
                  <Button asChild size="sm" variant="ghost" className="h-7 px-2">
                    <button
                      ref={(el) => {
                        editButtons.current[key] = el;
                      }}
                      type="button"
                      disabled={editing !== null && action.isPending}
                      onClick={() => open(key)}
                    >
                      Edit<span className="sr-only"> {LABELS[key].toLowerCase()}</span>
                    </button>
                  </Button>
                )}
              </div>
              <dd className="mt-1 text-sm">
                {isEditing ? (
                  <EditForm field={key} {...formProps} />
                ) : (
                  <FieldValue detail={detail} field={key} />
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

function EditedMarker({ detail, field }: { detail: TriageDetail; field: FieldKey }) {
  const last = detail.edits[field]?.at(-1);
  if (!last) return null;
  return (
    <span className="inline-flex items-baseline gap-1.5 font-normal">
      <Badge>Edited</Badge>
      <span className="text-xs text-muted">
        {last.actor ?? 'A PM'}, {formatDate(last.at)}
      </span>
    </span>
  );
}

const none = <span className="text-muted">None</span>;

function FieldValue({ detail, field }: { detail: TriageDetail; field: FieldKey }) {
  const { answers, pm } = detail;
  switch (field) {
    case 'function':
      return pm.confirmedFunctionId ? (
        <>{pm.confirmedFunction ?? 'No longer available'}</>
      ) : (
        <>
          <span className="font-medium text-gap">Not confirmed</span>
          <span className="text-muted">
            {' '}
            · Requester chose{' '}
            {answers.submittedFunction === NOT_SURE_LABEL ? `“${NOT_SURE_LABEL}”` : answers.submittedFunction}
          </span>
        </>
      );
    case 'title':
      return answers.title ? <>{answers.title}</> : <span className="text-muted">Untitled</span>;
    case 'business_units':
      return answers.businessUnits.length ? <>{answers.businessUnits.join(', ')}</> : none;
    case 'regions':
      return answers.regions.length ? <>{answers.regions.join(', ')}</> : none;
    case 'ticket_keys':
      return pm.ticketKeys.length ? <>{pm.ticketKeys.join(', ')}</> : none;
    case 'public_summary':
      return (
        <>
          {pm.publicSummary ? <p className="whitespace-pre-line">{pm.publicSummary}</p> : none}
          <p className="text-xs text-muted">
            {pm.isPublished ? 'Published on the Request board' : 'Not published'}
          </p>
        </>
      );
    case 'public_reason':
      return pm.publicReason ? <p className="whitespace-pre-line">{pm.publicReason}</p> : none;
    case 'released_on':
      return pm.releasedOn ? <>{formatDate(pm.releasedOn)}</> : <span className="text-muted">Not set</span>;
    case 'planned_quarter':
      return pm.plannedQuarter ? <>{pm.plannedQuarter}</> : <span className="text-muted">Not set</span>;
  }
}

function EditForm({ field, ...props }: FormProps & { field: FieldKey }) {
  switch (field) {
    case 'function':
      return <FunctionForm {...props} />;
    case 'title':
      return <TitleForm {...props} />;
    case 'business_units':
      return <ChoiceForm {...props} kind="businessUnits" />;
    case 'regions':
      return <ChoiceForm {...props} kind="regions" />;
    case 'ticket_keys':
      return <TicketForm {...props} />;
    case 'public_summary':
      return <SummaryForm {...props} />;
    case 'public_reason':
      return <PublicReasonForm {...props} />;
    case 'planned_quarter':
      return <CycleForm {...props} />;
    case 'released_on':
      return <ReleasedOnForm {...props} />;
  }
}

function InlineForm({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) {
  return (
    <form
      noValidate
      className="mt-1 flex flex-col gap-2"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

/** Loading / error state for the picklists an edit form needs. */
function OptionsState({ onCancel }: { onCancel: () => void }) {
  const options = useTriageOptions();
  if (options.isPending)
    return (
      <p className="text-sm text-muted" aria-live="polite">
        Loading the lists…
      </p>
    );
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <p>The lists did not load. {options.error?.message}</p>
      <Button type="button" size="sm" variant="secondary" onClick={() => void options.refetch()}>
        Try again
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

function FunctionForm({ detail, onSave, onCancel, footer }: FormProps) {
  const options = useTriageOptions();
  const current = detail.pm.confirmedFunctionId ?? '';
  const [value, setValue] = useState(current);
  if (!options.data) return <OptionsState onCancel={onCancel} />;
  const functions = options.data.functions;
  const retired =
    current && !functions.some((f) => f.id === current)
      ? { id: current, label: detail.pm.confirmedFunction ?? 'No longer available' }
      : null;
  const selected = functions.find((f) => f.id === value);
  return (
    <InlineForm onSubmit={() => onSave(value === current ? null : { confirmedFunctionId: value || null })}>
      <Field
        label="Confirmed Function"
        hint={
          selected?.description ||
          (detail.answers.submittedFunction === NOT_SURE_LABEL
            ? 'The requester was not sure. Choose the Function that owns this work.'
            : `The requester chose ${detail.answers.submittedFunction}.`)
        }
      >
        {({ id, describedBy }) => (
          <Select
            id={id}
            aria-describedby={describedBy}
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
          >
            <option value="">Not confirmed</option>
            {functions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
            {retired && <option value={retired.id}>{retired.label}</option>}
          </Select>
        )}
      </Field>
      {footer()}
    </InlineForm>
  );
}

function TitleForm({ detail, onSave, footer }: FormProps) {
  const current = detail.answers.title ?? '';
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string>();
  const { min, max } = LIMITS.title;
  function submit() {
    const text = value.trim();
    if (text.length < min) return setError(`Use at least ${min} characters.`);
    if (text.length > max) return setError(`Keep this to ${max} characters or fewer.`);
    setError(undefined);
    onSave(text === current ? null : { title: text });
  }
  return (
    <InlineForm onSubmit={submit}>
      <Field label="Title" error={error} aside={<Counter value={value} min={min} max={max} />}>
        {({ id, describedBy, invalid }) => (
          <TextInput
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            autoFocus
            maxLength={max}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        )}
      </Field>
      {footer()}
    </InlineForm>
  );
}

function ChoiceForm({
  detail,
  onSave,
  onCancel,
  footer,
  kind,
}: FormProps & { kind: 'businessUnits' | 'regions' }) {
  const options = useTriageOptions();
  const isBu = kind === 'businessUnits';
  const currentIds = isBu ? detail.answers.businessUnitIds : detail.answers.regionIds;
  const currentLabels = isBu ? detail.answers.businessUnits : detail.answers.regions;
  const [value, setValue] = useState<string[]>(currentIds);
  if (!options.data) return <OptionsState onCancel={onCancel} />;
  const active: TriageOption[] = options.data[kind];
  // Values IS has since retired stay selectable under their own name (labels line up with ids when all resolve).
  const retired = currentIds
    .map((id, i) => ({
      id,
      label: currentIds.length === currentLabels.length ? currentLabels[i] : undefined,
    }))
    .filter((o): o is TriageOption => Boolean(o.label) && !active.some((a) => a.id === o.id));
  const unchanged = value.length === currentIds.length && value.every((v) => currentIds.includes(v));
  // The server refuses an empty list, so Save waits for at least one choice.
  const blocked =
    value.length === 0
      ? isBu
        ? 'Choose at least one business unit.'
        : 'Choose at least one region.'
      : undefined;
  return (
    <InlineForm
      onSubmit={() => {
        if (blocked) return;
        onSave(unchanged ? null : isBu ? { businessUnitIds: value } : { regionIds: value });
      }}
    >
      <ChipGroup
        legend={isBu ? 'Choose business units' : 'Choose regions'}
        options={[...active, ...retired]}
        value={value}
        onChange={setValue}
      />
      {footer(blocked)}
    </InlineForm>
  );
}

function TicketForm({ detail, onSave, footer }: FormProps) {
  const current = detail.pm.ticketKeys;
  const [value, setValue] = useState(current.join(', '));
  const [error, setError] = useState<string>();
  function submit() {
    const keys = [
      ...new Set(
        value
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((k) => k.toUpperCase()),
      ),
    ];
    const bad = keys.find((k) => !TICKET_KEY.test(k));
    if (bad) return setError(`${bad} is not a ticket key. Use a ticket key like ABC-123.`);
    if (keys.length > TICKET_KEYS_MAX) return setError(`Add up to ${TICKET_KEYS_MAX} ticket keys.`);
    setError(undefined);
    const unchanged = keys.length === current.length && keys.every((k) => current.includes(k));
    onSave(unchanged ? null : { ticketKeys: keys });
  }
  return (
    <InlineForm onSubmit={submit}>
      <Field
        label="Ticket keys"
        hint="Separate keys with commas or spaces, like ABC-123, ABC-124."
        error={error}
      >
        {({ id, describedBy, invalid }) => (
          <TextInput
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        )}
      </Field>
      {footer()}
    </InlineForm>
  );
}

function SummaryForm({ detail, onSave, footer }: FormProps) {
  const current = detail.pm.publicSummary ?? '';
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string>();
  function submit() {
    const text = value.trim();
    if (text.length > PUBLIC_SUMMARY_MAX)
      return setError(`The public summary must be ${PUBLIC_SUMMARY_MAX} characters or fewer.`);
    setError(undefined);
    // Clearing it while published is refused by the server; its message is shown.
    onSave(text === current ? null : { publicSummary: text || null });
  }
  return (
    <InlineForm onSubmit={submit}>
      <Field
        label="Public summary"
        hint="Employees see this summary and the non-private answers on the Request board once it is published."
        error={error}
        aside={<Counter value={value} max={PUBLIC_SUMMARY_MAX} />}
      >
        {({ id, describedBy, invalid }) => (
          <TextArea
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            autoFocus
            rows={3}
            maxLength={PUBLIC_SUMMARY_MAX}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        )}
      </Field>
      {footer()}
    </InlineForm>
  );
}

function PublicReasonForm({ detail, onSave, footer }: FormProps) {
  const current = detail.pm.publicReason ?? '';
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string>();
  function submit() {
    const text = value.trim();
    if (!text) return setError('Add the public reason. It can be changed but not cleared.');
    if (text.length > PUBLIC_REASON_MAX)
      return setError(`The public reason must be ${PUBLIC_REASON_MAX} characters or fewer.`);
    setError(undefined);
    onSave(text === current ? null : { publicReason: text });
  }
  return (
    <InlineForm onSubmit={submit}>
      <Field
        label="Public reason"
        hint="Shown to everyone on the Request board. Keep private details out."
        error={error}
        aside={<Counter value={value} max={PUBLIC_REASON_MAX} />}
      >
        {({ id, describedBy, invalid }) => (
          <TextArea
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            aria-required
            autoFocus
            rows={3}
            maxLength={PUBLIC_REASON_MAX}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        )}
      </Field>
      {footer()}
    </InlineForm>
  );
}

function ReleasedOnForm({ detail, onSave, footer }: FormProps) {
  const current = detail.pm.releasedOn ?? '';
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string>();
  function submit() {
    if (!value) return setError('Choose the release date.');
    setError(undefined);
    onSave(value === current ? null : { releasedOn: value });
  }
  return (
    <InlineForm onSubmit={submit}>
      <Field label="Release date" error={error}>
        {({ id, describedBy, invalid }) => (
          <TextInput
            id={id}
            type="date"
            aria-describedby={describedBy}
            aria-invalid={invalid}
            aria-required
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        )}
      </Field>
      {footer()}
    </InlineForm>
  );
}

function CycleForm({ detail, onSave, onCancel, footer }: FormProps) {
  const options = useTriageOptions();
  const current = detail.pm.plannedCycleId ?? '';
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string>();
  if (!options.data) return <OptionsState onCancel={onCancel} />;
  const cycles = options.data.cycles;
  function submit() {
    if (!value) return setError('Choose the planned quarter.');
    setError(undefined);
    onSave(value === current ? null : { plannedCycleId: value });
  }
  return (
    <InlineForm onSubmit={submit}>
      <Field label="Planned quarter" error={error}>
        {({ id, describedBy, invalid }) => (
          <CycleSelect
            id={id}
            describedBy={describedBy}
            invalid={invalid}
            cycles={cycles}
            value={value}
            onChange={setValue}
            autoFocus
          />
        )}
      </Field>
      {footer()}
    </InlineForm>
  );
}
