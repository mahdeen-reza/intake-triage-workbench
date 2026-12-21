/** Confirm before taking a request off the Request board (votes are kept). */
import type { TriageDetail } from '../../../../lib/schema/triage';
import { useTriageAction } from '@/hooks/useTriage';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ActionError } from './ActionError';
import { announce } from './announce';

export function UnpublishDialog({
  detail,
  open,
  onClose,
}: {
  detail: TriageDetail;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open && (
        <DialogContent title={`Unpublish ${detail.card.refCode}`}>
          <UnpublishConfirm refCode={detail.card.refCode} onDone={onClose} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function UnpublishConfirm({ refCode, onDone }: { refCode: string; onDone: () => void }) {
  const action = useTriageAction(refCode);
  return (
    <>
      <DialogBody className="flex flex-col gap-3">
        <p className="text-sm">It leaves the Request board. Votes are kept.</p>
        <ActionError refCode={refCode} error={action.error} onReloaded={() => action.reset()} />
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="secondary">
            Cancel
          </Button>
        </DialogClose>
        <Button
          type="button"
          autoFocus
          disabled={action.isPending}
          aria-busy={action.isPending}
          onClick={() =>
            action.mutate(
              { kind: 'unpublish' },
              {
                onSuccess: () => {
                  announce('Unpublished. It is no longer on the Request board.');
                  onDone();
                },
              },
            )
          }
        >
          Unpublish
        </Button>
      </DialogFooter>
    </>
  );
}
