/**
 * Pure mapping from one cleaned legacy record to request columns (DATA_STANDARD §10, DECISIONS D6, D10,
 * D11, D16). Never guesses: blanks stay null / Unknown / "Not sure"; the full row is kept in legacy_payload.
 */
import { z } from 'zod';
import type { RequestStatus, RequestType, TimingKind } from '../../../lib/schema/request';
import type { LegacyRecord } from './schema';

/** Requester for rows whose email column holds something that is not an email (DECISIONS D16). */
export const UNKNOWN_REQUESTER_EMAIL = 'unknown-requester@legacy.invalid';
export const UNKNOWN_REQUESTER_NAME = 'Unknown requester (legacy)';

export type PicklistKey = { list: 'business_unit' | 'region' | 'system' | 'function'; label: string };
export type PicklistResolver = (key: PicklistKey) => string;

export type MappedLegacy = {
  requesterEmail: string;
  requesterName: string | null;
  requesterValid: boolean;
  request: {
    legacyId: string;
    title: string | null;
    type: RequestType;
    existingWorkRef: null;
    existingWorkUnknown: boolean;
    businessUnitIds: string[];
    regionIds: string[];
    problem: string | null;
    desiredOutcome: string | null;
    expectedBenefit: string | null;
    functionId: string | null;
    timingKind: TimingKind;
    targetDate: Date | null;
    submittedAt: Date;
    status: RequestStatus;
    ticketKeys: string[];
  };
  details: { currentState: string | null; systemIds: string[] };
};

const blankToNull = (v: string | null | undefined) => {
  const t = v?.trim();
  return t ? t : null;
};
const uniq = (values: readonly string[] | null | undefined) => [
  ...new Set((values ?? []).map((v) => v.trim()).filter(Boolean)),
];

const emailSchema = z.email();

/** Every picklist label the record refers to (used to create missing ones as inactive items first). */
export function picklistKeys(r: LegacyRecord): PicklistKey[] {
  const keys: PicklistKey[] = [
    ...uniq(r.business_units).map((label) => ({ list: 'business_unit' as const, label })),
    ...uniq(r.regions).map((label) => ({ list: 'region' as const, label })),
    ...uniq(r.systems_impacted).map((label) => ({ list: 'system' as const, label })),
  ];
  const fn = blankToNull(r.function_primary);
  if (fn) keys.push({ list: 'function', label: fn });
  return keys;
}

export function mapLegacyRecord(r: LegacyRecord, resolve: PicklistResolver): MappedLegacy {
  const email = r.requester_email.trim().toLowerCase();
  const requesterValid = emailSchema.safeParse(email).success;
  const fn = blankToNull(r.function_primary);
  const neededBy = r.timing.needed_by ?? null;

  return {
    requesterEmail: requesterValid ? email : UNKNOWN_REQUESTER_EMAIL,
    requesterName: requesterValid ? blankToNull(r.requester_name) : UNKNOWN_REQUESTER_NAME,
    requesterValid,
    request: {
      legacyId: r.legacy_id,
      // D6: the ticket summary when there is one; otherwise untitled (badge + filter, not a gap).
      title: blankToNull(r.ticket_title),
      type: r.request_type,
      existingWorkRef: null,
      // Legacy scope/timing changes never named the existing work: Unknown, so the gap shows.
      existingWorkUnknown: r.request_type !== 'new',
      businessUnitIds: uniq(r.business_units).map((label) => resolve({ list: 'business_unit', label })),
      regionIds: uniq(r.regions).map((label) => resolve({ list: 'region', label })),
      problem: blankToNull(r.objective),
      desiredOutcome: blankToNull(r.desired_state),
      expectedBenefit: blankToNull(r.business_case),
      functionId: fn ? resolve({ list: 'function', label: fn }) : null,
      // D10: a parsed "needed by" date becomes a target date; ASAP, quarter hints and blanks stay Unknown.
      timingKind: neededBy ? 'date' : 'unknown',
      targetDate: neededBy ? new Date(`${neededBy}T00:00:00Z`) : null,
      // The sheet's timestamps carry no zone; they are stored as written (treated as UTC).
      submittedAt: new Date(`${r.submitted_at.slice(0, 19)}Z`),
      status: r.is_archived ? 'archived' : r.status,
      ticketKeys: uniq(r.ticket_keys),
    },
    details: {
      currentState: blankToNull(r.current_state),
      systemIds: uniq(r.systems_impacted).map((label) => resolve({ list: 'system', label })),
    },
  };
}
