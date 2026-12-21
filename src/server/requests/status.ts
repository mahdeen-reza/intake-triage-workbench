/**
 * The status machine (CLAUDE.md "Status machine"). Pure: decides whether a transition is allowed and which
 * fields it sets. The service layer writes the row, the status_events entry and any needs-info comment.
 * Votes and AI never move a request; only the submitter (draft -> submitted, answering needs-info) and PMs do.
 */
import { STATUS_LABELS, type RequestStatus } from '../../lib/schema/request';
import type { Role } from '../../lib/schema/auth';
import { PUBLIC_REASON_MAX, PUBLIC_SUMMARY_MAX, STATUS_EDGES as EDGES } from '../../lib/schema/triage';

export { PUBLIC_SUMMARY_MAX };

export type TransitionActor = { role: Role; isRequester: boolean; userId: string };

export type TransitionRequest = {
  status: RequestStatus;
  functionId: string | null;
  confirmedFunctionId: string | null;
  isPublished: boolean;
};

export type TransitionInput = {
  question?: string;
  answer?: string;
  confirmedFunctionId?: string;
  reason?: string;
  duplicateOfId?: string;
  plannedCycleId?: string;
  publicReason?: string;
  /** YYYY-MM-DD */
  releasedOn?: string;
};

export type TransitionUpdates = {
  status: RequestStatus;
  confirmedFunctionId?: string;
  assignedPmId?: string;
  decisionReason?: string;
  duplicateOfId?: string;
  plannedCycleId?: string;
  publicReason?: string;
  releasedOn?: string;
};

export type TransitionResult = { ok: true; updates: TransitionUpdates } | { ok: false; error: string };

const isPm = (role: Role) => role === 'pm' || role === 'admin';
const filled = (value: string | undefined): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export function allowedTransitions(from: RequestStatus): RequestStatus[] {
  return Object.keys(EDGES[from]) as RequestStatus[];
}

export function checkTransition(
  request: TransitionRequest,
  to: RequestStatus,
  actor: TransitionActor,
  input: TransitionInput,
): TransitionResult {
  const who = EDGES[request.status][to];
  if (!who) return { ok: false, error: `A request cannot move from ${request.status} to ${to}.` };

  const actingAsPm = isPm(actor.role) && who !== 'requester';
  const actingAsRequester = actor.isRequester && who !== 'pm';
  if (!actingAsPm && !actingAsRequester) {
    return { ok: false, error: 'You are not allowed to make this status change.' };
  }

  switch (to) {
    case 'needs_info':
      if (!filled(input.question))
        return { ok: false, error: 'Add the question the requester needs to answer.' };
      return { ok: true, updates: { status: to } };
    case 'in_triage':
      // The requester leaves needs_info by answering; a PM can move it back without an answer.
      if (request.status === 'needs_info' && !actingAsPm && !filled(input.answer)) {
        return { ok: false, error: 'Answer the open question to send the request back to triage.' };
      }
      return { ok: true, updates: { status: to } };
    case 'approved': {
      const functionId = input.confirmedFunctionId ?? request.confirmedFunctionId;
      if (!functionId) return { ok: false, error: 'Confirm the Function before approving.' };
      return {
        ok: true,
        updates: { status: to, confirmedFunctionId: functionId, assignedPmId: actor.userId },
      };
    }
    case 'rejected':
    case 'cancelled': {
      if (!filled(input.reason))
        return { ok: false, error: `Give a reason for ${to === 'rejected' ? 'rejecting' : 'cancelling'}.` };
      const updates: TransitionUpdates = { status: to, decisionReason: input.reason.trim() };
      if (request.isPublished) {
        const publicReason = input.publicReason?.trim() ?? '';
        if (publicReason.length < 1 || publicReason.length > PUBLIC_REASON_MAX) {
          return {
            ok: false,
            error: 'Write a public reason; everyone sees it on the Request board.',
          };
        }
        updates.publicReason = publicReason;
      }
      return { ok: true, updates };
    }
    case 'duplicate':
      if (!filled(input.duplicateOfId)) return { ok: false, error: 'Choose the original request.' };
      return { ok: true, updates: { status: to, duplicateOfId: input.duplicateOfId } };
    case 'delivered':
      if (!filled(input.releasedOn)) return { ok: false, error: 'Enter the release date.' };
      return { ok: true, updates: { status: to, releasedOn: input.releasedOn.trim() } };
    case 'planned':
      if (!filled(input.plannedCycleId)) return { ok: false, error: 'Choose the planned quarter.' };
      return { ok: true, updates: { status: to, plannedCycleId: input.plannedCycleId } };
    default:
      return { ok: true, updates: { status: to } };
  }
}

const UNPUBLISHABLE: ReadonlySet<RequestStatus> = new Set([
  'draft',
  'rejected',
  'duplicate',
  'cancelled',
  'archived',
]);

/** Publishing is independent of status (CLAUDE.md "Publishing"). */
export function canPublish(request: {
  status: RequestStatus;
  publicSummary: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (UNPUBLISHABLE.has(request.status)) {
    return { ok: false, error: `A ${STATUS_LABELS[request.status]} request cannot be published.` };
  }
  const summary = request.publicSummary?.trim() ?? '';
  if (!summary) return { ok: false, error: 'Write a public summary before publishing.' };
  if (summary.length > PUBLIC_SUMMARY_MAX) {
    return { ok: false, error: `The public summary must be ${PUBLIC_SUMMARY_MAX} characters or fewer.` };
  }
  return { ok: true };
}
