/**
 * Publish a request to the Request board, or update the public summary of one that is already published
 * (CLAUDE.md "Publishing": independent of status; public summary of at most 280 characters required).
 */
import { useState, type FormEvent } from 'react';
import { PUBLIC_SUMMARY_MAX, type TriageDetail } from '../../../lib/schema/triage';
import { useTriageAction } from '@/hooks/useTriage';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Counter, Field, TextArea } from '@/components/form/fields';
import { ActionError } from './decisions/ActionError';
import { announce } from './decisions/announce';

type Props = {
  detail: TriageDetail;
  open: boolean;
  onClose: () => void;
};

export function PublishDialog({ detail, open, onClose }: Props) {
  const ref = detail.card.refCode;
  const published = detail.pm.isPublished;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && (
        <DialogContent title={published ? `Edit the public summary of ${ref}` : `Publish ${ref}`}>
          <PublishForm detail={detail} onDone={onClose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function PublishForm({ detail, onDone }: { detail: TriageDetail; onDone: () => void }) {
  const ref = detail.card.refCode;
  const published = detail.pm.isPublished;
  const action = useTriageAction(ref);
  const [summary, setSummary] = useState(detail.pm.publicSummary ?? '');
  const [error, setError] = useState<string | undefined>();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (action.isPending) return;
    const text = summary.trim();
    if (!text) return setError('Write a public summary before publishing.');
    if (text.length > PUBLIC_SUMMARY_MAX)
      return setError(`The public summary must be ${PUBLIC_SUMMARY_MAX} characters or fewer.`);
    setError(undefined);
    if (published && text === (detail.pm.publicSummary ?? '')) return onDone();
    action.mutate(
      { kind: 'publish', body: { publicSummary: text } },
      {
        onSuccess: () => {
          announce(published ? 'Public summary saved.' : "Published. It's on the Request board.");
          onDone();
        },
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogBody className="flex flex-col gap-4">
        <Field
          label="Public summary"
          hint="Employees see this summary and the non-private answers on the Request board."
          error={error}
          aside={<Counter value={summary} max={PUBLIC_SUMMARY_MAX} />}
        >
          {({ id, describedBy, invalid }) => (
            <TextArea
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              aria-required
              autoFocus
              rows={4}
              maxLength={PUBLIC_SUMMARY_MAX}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          )}
        </Field>
        <ActionError refCode={ref} error={action.error} onReloaded={() => action.reset()} />
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="secondary">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={action.isPending} aria-busy={action.isPending}>
          {published ? 'Save summary' : 'Publish'}
        </Button>
      </DialogFooter>
    </form>
  );
}
