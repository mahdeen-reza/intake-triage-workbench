/**
 * Activity tab: one timeline, oldest first, of status changes, PM edits and comments (the needs-info questions
 * and the requester's answers read as a conversation), then a form for internal notes.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { STATUS_LABELS } from '../../../../lib/schema/request';
import { NOTE_MAX, type ActivityItem, type TriageDetail } from '../../../../lib/schema/triage';
import { useTriageAction } from '@/hooks/useTriage';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Counter, Field, TextArea } from '@/components/form/fields';
import { ActionError } from '../decisions/ActionError';
import { announce } from '../decisions/announce';

const FIELD_NAMES: Record<string, string> = {
  title: 'the title',
  business_units: 'the business units',
  regions: 'the regions',
  function: 'the Function',
  public_summary: 'the public summary',
  public_reason: 'the public reason',
  released_on: 'the release date',
  ticket_keys: 'the ticket keys',
  planned_quarter: 'the planned quarter',
  is_published: 'publishing',
  legacy_reviewed: 'the legacy review',
};

const TIME = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : TIME.format(d);
}

export function ActivityTab({ detail }: { detail: TriageDetail }) {
  return (
    <div className="flex flex-col gap-6">
      {detail.activity.length === 0 ? (
        <p className="text-sm text-muted">No activity yet.</p>
      ) : (
        <ol className="flex flex-col" aria-label="Activity, oldest first">
          {detail.activity.map((item, i) => (
            <li key={i} className="relative border-l border-line pb-4 pl-4 last:pb-0">
              <span
                className="absolute top-1.5 -left-[4.5px] size-2 rounded-full border border-line bg-surface"
                aria-hidden
              />
              <Entry item={item} />
            </li>
          ))}
        </ol>
      )}
      {/* Archived requests are read-only, but PMs can still add notes (D20). */}
      <NoteForm refCode={detail.card.refCode} />
    </div>
  );
}

function Meta({ actor, at }: { actor: string | null; at: string }) {
  return (
    <p className="text-xs text-muted">
      {actor ?? 'Someone'} · <time dateTime={at}>{when(at)}</time>
    </p>
  );
}

function Entry({ item }: { item: ActivityItem }) {
  switch (item.kind) {
    case 'status': {
      const text =
        item.from === 'draft' && item.to === 'submitted'
          ? 'Submitted the request'
          : item.from === null
            ? `Created in ${STATUS_LABELS[item.to]}`
            : `Moved from ${STATUS_LABELS[item.from]} to ${STATUS_LABELS[item.to]}`;
      return (
        <div className="flex flex-col gap-0.5 text-sm">
          <p>{text}</p>
          {item.reason && <p className="whitespace-pre-wrap text-muted">Reason: {item.reason}</p>}
          <Meta actor={item.actor} at={item.at} />
        </div>
      );
    }
    case 'edit':
      return (
        <div className="flex flex-col gap-0.5 text-sm">
          <p className="break-words">{editText(item)}</p>
          <Meta actor={item.actor} at={item.at} />
        </div>
      );
    case 'comment': {
      const label = item.byRequester
        ? 'Requester’s answer'
        : item.visibility === 'requester'
          ? 'Sent to requester'
          : 'Internal note';
      return (
        <div
          className={cn(
            'flex flex-col gap-1 rounded-md border border-line px-3 py-2 text-sm',
            // The requester's replies sit indented under the question so the thread reads as a conversation.
            item.byRequester && 'ml-6',
            item.visibility === 'internal' && 'border-dashed',
          )}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge className={cn(item.visibility === 'requester' && 'text-ink')}>{label}</Badge>
          </div>
          <p className="break-words whitespace-pre-wrap">{item.body}</p>
          <Meta actor={item.actor} at={item.at} />
        </div>
      );
    }
  }
}

function editText(item: Extract<ActivityItem, { kind: 'edit' }>): ReactNode {
  if (item.field === 'is_published') {
    return item.to === 'Yes' ? 'Published on the Request board' : 'Took it off the Request board';
  }
  if (item.field === 'legacy_reviewed') return item.to === 'Yes' ? 'Marked reviewed' : 'Marked for review';
  const name = FIELD_NAMES[item.field] ?? item.field.replaceAll('_', ' ');
  const fmt = (v: string | null) => (item.field === 'released_on' && v ? formatDate(v) : (v ?? 'None'));
  return (
    <>
      Changed {name}: {fmt(item.from)} <span aria-hidden>→</span>
      <span className="sr-only">to</span> {fmt(item.to)}
    </>
  );
}

function NoteForm({ refCode }: { refCode: string }) {
  const action = useTriageAction(refCode);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | undefined>();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (action.isPending) return;
    const text = body.trim();
    if (!text) return setError('Write the note.');
    if (text.length > NOTE_MAX) return setError(`Keep this to ${NOTE_MAX} characters or fewer.`);
    setError(undefined);
    action.mutate(
      { kind: 'note', body: { body: text } },
      {
        onSuccess: () => {
          setBody('');
          announce('Note added.');
        },
      },
    );
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-2 border-t border-line pt-5">
      <Field
        label="Add internal note"
        hint="Visible to PMs and admins only. The requester never sees it."
        error={error}
        aside={<Counter value={body} max={NOTE_MAX} />}
      >
        {({ id, describedBy, invalid }) => (
          <TextArea
            id={id}
            rows={3}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            maxLength={NOTE_MAX}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (error) setError(undefined);
            }}
          />
        )}
      </Field>
      <ActionError refCode={refCode} error={action.error} onReloaded={() => action.reset()} />
      <Button
        type="submit"
        size="sm"
        className="self-start"
        disabled={action.isPending}
        aria-busy={action.isPending}
      >
        {action.isPending ? 'Adding…' : 'Add note'}
      </Button>
    </form>
  );
}
