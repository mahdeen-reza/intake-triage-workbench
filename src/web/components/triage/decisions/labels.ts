/** Wording for PM moves: button labels, dialog titles and the announcement after each move. */
import type { RequestStatus } from '../../../../lib/schema/request';

/** Order of the move buttons in the decision bar. */
export const MOVE_ORDER: readonly RequestStatus[] = [
  'in_triage',
  'needs_info',
  'approved',
  'planned',
  'in_progress',
  'delivered',
  'cancelled',
  'rejected',
  'duplicate',
];

/** Moves the decision bar offers with a one-line confirm (no inputs). */
export const CONFIRM_ONLY: readonly RequestStatus[] = ['in_triage', 'in_progress'];

export function moveLabel(to: RequestStatus): string {
  switch (to) {
    case 'in_triage':
      return 'Move to review';
    case 'needs_info':
      return 'Needs info';
    case 'approved':
      return 'Accept';
    case 'rejected':
      return 'Reject';
    case 'cancelled':
      return 'Cancel request';
    case 'duplicate':
      return 'Merge into…';
    case 'planned':
      return 'Plan';
    case 'in_progress':
      return 'Start work';
    case 'delivered':
      return 'Mark delivered';
    default:
      return 'Move';
  }
}

/** The dialog's submit button. */
export function submitLabel(to: RequestStatus): string {
  return to === 'needs_info' ? 'Send question' : moveLabel(to);
}

export function moveTitle(to: RequestStatus, ref: string): string {
  switch (to) {
    case 'in_triage':
      return `Move ${ref} to review`;
    case 'needs_info':
      return `Ask the requester about ${ref}`;
    case 'approved':
      return `Accept ${ref}`;
    case 'rejected':
      return `Reject ${ref}`;
    case 'cancelled':
      return `Cancel ${ref}`;
    case 'duplicate':
      return `Merge ${ref} into another request`;
    case 'planned':
      return `Plan ${ref}`;
    case 'in_progress':
      return `Start work on ${ref}`;
    case 'delivered':
      return `Mark ${ref} delivered`;
    default:
      return `Move ${ref}`;
  }
}

export function moveDoneMessage(to: RequestStatus, extra?: string | null): string {
  switch (to) {
    case 'in_triage':
      return 'Moved to Under review.';
    case 'needs_info':
      return 'Question sent. The request is in Needs info.';
    case 'approved':
      return "Accepted. It's in your queue.";
    case 'rejected':
      return 'Rejected. The requester sees the reason.';
    case 'cancelled':
      return 'Cancelled. The requester sees the reason.';
    case 'duplicate':
      return extra ? `Merged into ${extra}.` : 'Merged.';
    case 'planned':
      return extra ? `Planned for ${extra}.` : 'Planned.';
    case 'in_progress':
      return 'Work started.';
    case 'delivered':
      return 'Marked delivered.';
    default:
      return 'Moved.';
  }
}
