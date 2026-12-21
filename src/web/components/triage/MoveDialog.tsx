/**
 * The dialog for a status move (BUILD_SPEC "Request lifecycle"). Opened by the board after a drag or a
 * "Move to…" pick, and by the decision bar for every move. Moves that need input ask for it here; the others
 * are a one-line confirm. The server decides: its message is shown as it is when it refuses.
 */
import { useState, type FormEvent } from 'react';
import type { RequestStatus } from '../../../lib/schema/request';
import { NOT_SURE_LABEL, STATUS_LABELS } from '../../../lib/schema/request';
import {
  TICKET_KEY,
  PUBLIC_REASON_MAX,
  QUESTION_MAX,
  type RequestPick,
  type TriageDetail,
  type TriageOption,
} from '../../../lib/schema/triage';
import { useTriageAction, useTriageDetail, useTriageOptions, type TriageAction } from '@/hooks/useTriage';
import { Dialog, DialogBody, DialogClose, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Counter, Field, Select, TextArea, TextInput } from '@/components/form/fields';
import { RequestPicker } from './RequestPicker';
import { ActionError } from './decisions/ActionError';
import { CycleSelect } from './decisions/CycleSelect';
import { announce } from './decisions/announce';
import { CONFIRM_ONLY, moveDoneMessage, moveTitle, submitLabel } from './decisions/labels';

export type MoveDialogProps = {
  refCode: string;
  /** The column the PM is moving the request to; null = closed. */
  to: RequestStatus | null;
  onClose: () => void;
};

const REASON_TEXT_MAX = 1000;
const INPUT_MOVES: readonly RequestStatus[] = [
  'needs_info',
  'approved',
  'rejected',
  'cancelled',
  'duplicate',
  'planned',
  'delivered',
];
const tooLong = (max: number) => `Keep this to ${max} characters or fewer.`;

export function MoveDialog({ refCode, to, onClose }: MoveDialogProps) {
  const detail = useTriageDetail(to ? refCode : null);
  return (
    <Dialog open={to !== null} onOpenChange={(open) => !open && onClose()}>
      {to && (
        <DialogContent title={moveTitle(to, refCode)}>
          {detail.isPending ? (
            <DialogBody>
              <p className="text-sm text-muted" aria-live="polite">
                Loading the request…
              </p>
            </DialogBody>
          ) : detail.isError ? (
            <>
              <DialogBody>
                <div role="alert" className="text-sm">
                  <p>{detail.error.message}</p>
                  <p className="mt-1 text-muted">Try again, or close this and reopen the request.</p>
                </div>
              </DialogBody>
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="secondary">
                    Close
                  </Button>
                </DialogClose>
                <Button type="button" onClick={() => void detail.refetch()}>
                  Try again
                </Button>
              </DialogFooter>
            </>
          ) : (
            <MoveForm key={`${refCode}:${to}`} detail={detail.data} to={to} onDone={onClose} />
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}

type ErrorKey =
  | 'question'
  | 'function'
  | 'ticketKey'
  | 'reason'
  | 'reasonText'
  | 'publicReason'
  | 'original'
  | 'cycle'
  | 'releasedOn';
type Errors = Partial<Record<ErrorKey, string>>;

function MoveForm({ detail, to, onDone }: { detail: TriageDetail; to: RequestStatus; onDone: () => void }) {
  const refCode = detail.card.refCode;
  const from = detail.card.status;
  const closing = to === 'rejected' || to === 'cancelled';
  const showPublicReason = closing && detail.pm.isPublished;
  const options = useTriageOptions();
  const action = useTriageAction(refCode);

  const [question, setQuestion] = useState('');
  /** null = the PM has not touched the select: use the preselected Function. */
  const [functionId, setFunctionId] = useState<string | null>(null);
  const [ticketKey, setTicketKey] = useState('');
  const [reasonId, setReasonId] = useState('');
  const [reasonText, setReasonText] = useState('');
  const [original, setOriginal] = useState<RequestPick | null>(null);
  const [cycleId, setCycleId] = useState(detail.pm.plannedCycleId ?? '');
  const [publicReason, setPublicReason] = useState('');
  const [releasedOn, setReleasedOn] = useState('');
  const [errors, setErrors] = useState<Errors>({});

  const functions = options.data?.functions ?? [];
  const chosenFunctionId = functionId ?? initialFunctionId(detail, functions);
  const reasons = options.data?.rejectReasons ?? [];
  const reasonLabel = reasons.find((r) => r.id === reasonId)?.label;
  const cycles = options.data?.cycles ?? [];

  const confirmOnly = CONFIRM_ONLY.includes(to);
  const knownMove = confirmOnly || INPUT_MOVES.includes(to);
  const needsOptions = to === 'approved' || to === 'rejected' || to === 'cancelled' || to === 'planned';
  const optionsReady = !needsOptions || Boolean(options.data);

  // The request may have moved since the board or drawer was drawn (another PM, or a reload after a 409).
  if (!detail.moves.includes(to) && !action.isPending && !action.isSuccess) {
    return (
      <>
        <DialogBody>
          <p className="text-sm" role="alert">
            {refCode} is {STATUS_LABELS[from]}. It can&apos;t move to {STATUS_LABELS[to]} from there.
          </p>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </>
    );
  }

  function validate(): Errors {
    const e: Errors = {};
    if (to === 'needs_info') {
      if (!question.trim()) e.question = 'Add the question the requester needs to answer.';
      else if (question.trim().length > QUESTION_MAX) e.question = tooLong(QUESTION_MAX);
    }
    if (to === 'approved') {
      if (!chosenFunctionId) e.function = 'Confirm the Function before approving.';
      const key = ticketKey.trim().toUpperCase();
      if (key && !TICKET_KEY.test(key)) e.ticketKey = 'Use a ticket key like ABC-123.';
    }
    if (closing) {
      const text = reasonText.trim();
      if (to === 'cancelled') {
        if (!text) e.reasonText = 'Explain why it is cancelled; the requester sees this.';
      } else if (!reasonId) {
        e.reason = 'Choose a reason for rejecting.';
      } else if (reasonLabel === 'Other' && !text) {
        e.reasonText = 'Explain the reason; the requester sees this.';
      }
      if (!e.reasonText && text.length > REASON_TEXT_MAX) e.reasonText = tooLong(REASON_TEXT_MAX);
      if (showPublicReason) {
        const pub = publicReason.trim();
        if (!pub) e.publicReason = 'Add the public reason; everyone sees it on the Request board.';
        else if (pub.length > PUBLIC_REASON_MAX) e.publicReason = tooLong(PUBLIC_REASON_MAX);
      }
    }
    if (to === 'delivered' && !releasedOn) e.releasedOn = 'Choose the release date.';
    if (to === 'duplicate' && !original) e.original = 'Choose the original request.';
    if (to === 'planned' && !cycleId) e.cycle = 'Choose the planned quarter.';
    return e;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (action.isPending || !knownMove || !optionsReady) return;
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;

    const body: Extract<TriageAction, { kind: 'transition' }>['body'] = { to };
    if (to === 'needs_info') body.question = question.trim();
    if (to === 'approved') {
      // Keeping the already confirmed Function: let the server use it (it may since have been retired).
      if (chosenFunctionId !== detail.pm.confirmedFunctionId) body.confirmedFunctionId = chosenFunctionId;
      if (ticketKey.trim()) body.ticketKey = ticketKey.trim().toUpperCase();
    }
    if (closing) {
      if (reasonId) body.reasonId = reasonId;
      if (reasonText.trim()) body.reasonText = reasonText.trim();
      if (showPublicReason) body.publicReason = publicReason.trim();
    }
    if (to === 'delivered') body.releasedOn = releasedOn;
    if (to === 'duplicate' && original) body.duplicateOfRef = original.refCode;
    if (to === 'planned') body.plannedCycleId = cycleId;

    const extra =
      to === 'duplicate'
        ? (original?.refCode ?? null)
        : to === 'planned'
          ? (cycles.find((c) => c.id === cycleId)?.label ?? null)
          : null;
    action.mutate(
      { kind: 'transition', body },
      {
        onSuccess: () => {
          announce(moveDoneMessage(to, extra));
          onDone();
        },
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogBody className="flex flex-col gap-4">
        {!knownMove && (
          <p className="text-sm" role="alert">
            Requests can&apos;t be moved to {STATUS_LABELS[to]} from here.
          </p>
        )}

        {confirmOnly && (
          <p className="text-sm">
            {refCode} moves from {STATUS_LABELS[from]} to {STATUS_LABELS[to]}.
          </p>
        )}

        {needsOptions && options.isPending && (
          <p className="text-sm text-muted" aria-live="polite">
            Loading the lists…
          </p>
        )}
        {needsOptions && options.isError && (
          <div role="alert" className="text-sm">
            <p>The lists for this form did not load. {options.error.message}</p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="mt-2"
              onClick={() => void options.refetch()}
            >
              Try again
            </Button>
          </div>
        )}

        {to === 'needs_info' && (
          <Field
            label="Question"
            hint="The requester sees this question in My requests and answers there."
            error={errors.question}
            aside={<Counter value={question} max={QUESTION_MAX} />}
          >
            {({ id, describedBy, invalid }) => (
              <TextArea
                id={id}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                aria-required
                autoFocus
                rows={5}
                maxLength={QUESTION_MAX}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
            )}
          </Field>
        )}

        {to === 'approved' && options.data && (
          <ApproveFields
            detail={detail}
            functions={functions}
            functionId={chosenFunctionId}
            onFunction={setFunctionId}
            ticketKey={ticketKey}
            onTicketKey={setTicketKey}
            errors={errors}
          />
        )}

        {closing && options.data && (
          <>
            <p className="text-sm text-muted">The requester sees the reason.</p>
            <Field label="Reason" optional={to === 'cancelled'} error={errors.reason}>
              {({ id, describedBy, invalid }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  aria-required={to === 'rejected'}
                  autoFocus={to === 'rejected'}
                  value={reasonId}
                  onChange={(e) => setReasonId(e.target.value)}
                >
                  <option value="">Choose a reason</option>
                  {reasons.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label={to === 'cancelled' ? 'Why it is cancelled' : 'Explanation'}
              optional={to === 'rejected' && reasonLabel !== 'Other'}
              error={errors.reasonText}
              aside={<Counter value={reasonText} max={REASON_TEXT_MAX} />}
            >
              {({ id, describedBy, invalid }) => (
                <TextArea
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  aria-required={to === 'cancelled' || reasonLabel === 'Other'}
                  autoFocus={to === 'cancelled'}
                  rows={4}
                  maxLength={REASON_TEXT_MAX}
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                />
              )}
            </Field>
            {showPublicReason && (
              <Field
                label="Public reason"
                hint="Shown to everyone on the Request board. Keep private details out."
                error={errors.publicReason}
                aside={<Counter value={publicReason} max={PUBLIC_REASON_MAX} />}
              >
                {({ id, describedBy, invalid }) => (
                  <TextArea
                    id={id}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    aria-required
                    rows={3}
                    maxLength={PUBLIC_REASON_MAX}
                    value={publicReason}
                    onChange={(e) => setPublicReason(e.target.value)}
                  />
                )}
              </Field>
            )}
          </>
        )}

        {to === 'delivered' && (
          <Field label="Release date" error={errors.releasedOn}>
            {({ id, describedBy, invalid }) => (
              <TextInput
                id={id}
                type="date"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                aria-required
                autoFocus
                value={releasedOn}
                onChange={(e) => setReleasedOn(e.target.value)}
              />
            )}
          </Field>
        )}

        {to === 'duplicate' && (
          <>
            <p className="text-sm text-muted">
              Its votes are kept and count on the original. It stays on the Request board under Merged if it
              is published.
            </p>
            <RequestPicker
              label="Original request"
              excludeRef={refCode}
              selected={original}
              onSelect={(pick) => {
                setOriginal(pick);
                if (pick) setErrors((e) => ({ ...e, original: undefined }));
              }}
            />
            {errors.original && (
              <p className="text-xs font-medium text-gap" role="alert">
                {errors.original}
              </p>
            )}
          </>
        )}

        {to === 'planned' && options.data && (
          <Field label="Planned quarter" error={errors.cycle}>
            {({ id, describedBy, invalid }) => (
              <CycleSelect
                id={id}
                describedBy={describedBy}
                invalid={invalid}
                cycles={cycles}
                value={cycleId}
                onChange={setCycleId}
              />
            )}
          </Field>
        )}

        <ActionError refCode={refCode} error={action.error} onReloaded={() => action.reset()} />
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="secondary">
            {to === 'cancelled' ? 'Keep it' : 'Cancel'}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          autoFocus={confirmOnly}
          disabled={!knownMove || !optionsReady || action.isPending}
          aria-busy={action.isPending}
        >
          {submitLabel(to)}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ApproveFields({
  detail,
  functions,
  functionId,
  onFunction,
  ticketKey,
  onTicketKey,
  errors,
}: {
  detail: TriageDetail;
  functions: TriageOption[];
  functionId: string;
  onFunction: (id: string) => void;
  ticketKey: string;
  onTicketKey: (key: string) => void;
  errors: Errors;
}) {
  const selected = functions.find((f) => f.id === functionId);
  // A confirmed Function IS has since retired stays visible so the PM can see it and keep or change it.
  const retired =
    detail.pm.confirmedFunctionId && !functions.some((f) => f.id === detail.pm.confirmedFunctionId)
      ? { id: detail.pm.confirmedFunctionId, label: detail.pm.confirmedFunction ?? 'No longer available' }
      : null;
  const submitted = detail.answers.submittedFunction;
  const hint =
    selected?.description ||
    (submitted === NOT_SURE_LABEL
      ? 'The requester was not sure. Choose the Function that owns this work.'
      : `The requester chose ${submitted}.`);

  return (
    <>
      <p className="text-sm text-muted">Approving assigns the request to you; it appears in My queue.</p>
      <Field label="Confirmed Function" hint={hint} error={errors.function}>
        {({ id, describedBy, invalid }) => (
          <Select
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            aria-required
            autoFocus
            value={functionId}
            onChange={(e) => onFunction(e.target.value)}
          >
            <option value="">Choose a Function</option>
            {functions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
            {retired && <option value={retired.id}>{retired.label}</option>}
          </Select>
        )}
      </Field>
      <Field
        label="Ticket key"
        optional
        hint="The key of the issue-tracker ticket for this work, like ABC-123."
        error={errors.ticketKey}
      >
        {({ id, describedBy, invalid }) => (
          <TextInput
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            autoComplete="off"
            spellCheck={false}
            value={ticketKey}
            onChange={(e) => onTicketKey(e.target.value)}
            onBlur={() => onTicketKey(ticketKey.trim().toUpperCase())}
          />
        )}
      </Field>
    </>
  );
}

/** The confirmed Function, else the submitter's choice when it is still offered (never "Not sure"). */
function initialFunctionId(detail: TriageDetail, functions: TriageOption[]): string {
  if (detail.pm.confirmedFunctionId) return detail.pm.confirmedFunctionId;
  const submitted = detail.answers.submittedFunction;
  if (submitted === NOT_SURE_LABEL) return '';
  return functions.find((f) => f.label === submitted)?.id ?? '';
}
