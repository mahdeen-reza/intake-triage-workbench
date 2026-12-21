/**
 * The request drawer on the workbench (BUILD_SPEC "PM detail drawer"): a right-hand sheet over the board.
 * The board opens it with ?open=REF; closing it (Escape, the close button, Back) clears that.
 */
import { useTriageDetail } from '@/hooks/useTriage';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { RequestDetail, RequestMeta, detailTitle } from './RequestDetail';

export type RequestDrawerProps = {
  /** The open request; null = closed. */
  refCode: string | null;
  onClose: () => void;
};

export function RequestDrawer({ refCode, onClose }: RequestDrawerProps) {
  return (
    <Dialog open={refCode !== null} onOpenChange={(next) => !next && onClose()}>
      {refCode && <DrawerContent refCode={refCode} />}
    </Dialog>
  );
}

function DrawerContent({ refCode }: { refCode: string }) {
  const { data: detail } = useTriageDetail(refCode);
  return (
    <DialogContent
      variant="sheet"
      title={detail ? detailTitle(detail) : refCode}
      // Keep a long title clear of the close button in the corner.
      className="[&>div:first-child]:pr-12"
    >
      <div className="border-b border-line px-5 pt-1 pb-3">
        {detail ? (
          <RequestMeta detail={detail} showOpenLink />
        ) : (
          <p className="text-sm text-muted tabular-nums">{refCode}</p>
        )}
      </div>
      <RequestDetail refCode={refCode} layout="drawer" />
    </DialogContent>
  );
}
