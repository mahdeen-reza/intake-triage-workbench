/**
 * Request vocabulary shared by server and web (Portal Intake Standard v2, docs/DATA_STANDARD.md).
 * Status values and the status machine are code, not picklists (CLAUDE.md: src/server/requests/status.ts).
 */
export const REQUEST_STATUSES = [
  'draft',
  'submitted',
  'in_triage',
  'needs_info',
  'approved',
  'planned',
  'in_progress',
  'delivered',
  'rejected',
  'cancelled',
  'duplicate',
  'archived',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const STATUS_LABELS: Record<RequestStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted – Pending review',
  in_triage: 'Under review',
  needs_info: 'Needs info',
  approved: 'Accepted',
  planned: 'Planned',
  in_progress: 'In progress',
  delivered: 'Delivered',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  duplicate: 'Merged',
  archived: 'Archived',
};

/** What the requester sees for their own request: the same labels, except "Submitted". */
export const OWNER_STATUS_LABELS: Record<RequestStatus, string> = {
  ...STATUS_LABELS,
  submitted: 'Submitted',
};

export type BoardColumnId =
  'under_review' | 'accepted' | 'planned' | 'in_progress' | 'delivered' | 'rejected' | 'cancelled' | 'merged';

/** Request-board columns, in order. Closed columns are rejected, cancelled and merged requests. */
export const BOARD_COLUMNS: ReadonlyArray<{
  id: BoardColumnId;
  label: string;
  description: string;
  statuses: readonly RequestStatus[];
  closed: boolean;
}> = [
  {
    id: 'under_review',
    label: 'Under review',
    description: 'Published and open for votes, not decided yet',
    statuses: ['submitted', 'in_triage', 'needs_info'],
    closed: false,
  },
  {
    id: 'accepted',
    label: 'Accepted',
    description: 'PM said yes, no quarter yet',
    statuses: ['approved'],
    closed: false,
  },
  { id: 'planned', label: 'Planned', description: 'Has a quarter', statuses: ['planned'], closed: false },
  {
    id: 'in_progress',
    label: 'In progress',
    description: 'Work has started in the issue tracker',
    statuses: ['in_progress'],
    closed: false,
  },
  { id: 'delivered', label: 'Delivered', description: 'Shipped', statuses: ['delivered'], closed: false },
  {
    id: 'rejected',
    label: 'Rejected',
    description: 'PM said no during review',
    statuses: ['rejected'],
    closed: true,
  },
  {
    id: 'cancelled',
    label: 'Cancelled',
    description: 'We said yes and stopped later',
    statuses: ['cancelled'],
    closed: true,
  },
  {
    id: 'merged',
    label: 'Merged',
    description: 'Combined with another request',
    statuses: ['duplicate'],
    closed: true,
  },
];

/** Statuses whose board cards are closed: no votes. */
export const BOARD_CLOSED_STATUSES = [
  'rejected',
  'cancelled',
  'duplicate',
] as const satisfies readonly RequestStatus[];

/** The board column label for a status, else the plain status label. */
export function boardStatusLabel(status: RequestStatus): string {
  return BOARD_COLUMNS.find((c) => c.statuses.includes(status))?.label ?? STATUS_LABELS[status];
}

export const REQUEST_TYPES = ['new', 'scope_change', 'reprioritization'] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export const REQUEST_TYPE_LABELS: Record<RequestType, string> = {
  new: 'New',
  scope_change: 'Scope change',
  reprioritization: 'Reprioritization/timing',
};

export const TIMING_KINDS = ['none', 'unknown', 'quarter', 'date'] as const;
export type TimingKind = (typeof TIMING_KINDS)[number];
export const TIMING_LABELS: Record<TimingKind, string> = {
  none: 'No deadline',
  unknown: 'Unknown',
  quarter: 'Target quarter',
  date: 'Target date',
};

/** The three narrative answers a submitter can mark private. */
export const PRIVATE_FIELD_NAMES = ['problem', 'desired_outcome', 'expected_benefit'] as const;
export type PrivateFieldName = (typeof PRIVATE_FIELD_NAMES)[number];

/** Rule-based gap indicators (Standard v2 §6). They work without AI. */
export const GAP_KINDS = [
  'function_not_sure',
  'timing_unknown',
  'existing_work_unknown',
  'open_question',
] as const;
export type GapKind = (typeof GAP_KINDS)[number];
export const GAP_LABELS: Record<GapKind, string> = {
  function_not_sure: 'Function not sure',
  timing_unknown: 'Timing unknown',
  existing_work_unknown: 'Existing work unknown',
  open_question: 'Open question',
};

/** Request reference codes (IS-REQ-0001). */
export const REF_CODE = /^IS-REQ-\d{4,}$/;

export const NOT_SURE_LABEL = 'Not sure';
export const UNKNOWN_LABEL = 'Unknown';

export type Timing = {
  kind: TimingKind;
  /** Planning cycle label when kind = quarter. */
  quarter: string | null;
  /** ISO date (YYYY-MM-DD) when kind = date. */
  date: string | null;
};

/**
 * Idea-board projection (Standard v2 §7): the ONLY shape Employees receive for requests that are not
 * their own. Allowlist: adding a field here is a privacy decision.
 */
export type BoardIdea = {
  refCode: string;
  title: string | null;
  type: RequestType;
  functionLabel: string;
  businessUnits: string[];
  regions: string[];
  timing: Timing;
  status: RequestStatus;
  plannedQuarter: string | null;
  ticketKeys: string[];
  publicSummary: string | null;
  /** null when the submitter marked the answer private. */
  problem: string | null;
  desiredOutcome: string | null;
  expectedBenefit: string | null;
  /** The department the submitter gave on this request, or "Unknown". Never a name. */
  requesterDepartment: string;
  voteCount: number;
  /** Votes on requests a PM confirmed as duplicates of this one (they keep their own votes). */
  duplicateVoteCount: number;
  viewerHasVoted: boolean;
  /** Delivered requests: the day it shipped (YYYY-MM-DD). */
  releasedOn: string | null;
  /** Rejected/cancelled requests: the PM's short public reason. Never the internal decision reason. */
  publicReason: string | null;
  /** Merged requests: the original. The title is null unless the original is published. */
  mergedInto: { refCode: string; title: string | null } | null;
};

/** One step of the requester's own timeline (My requests). */
export type OwnerHistoryStep = { at: string } & (
  { kind: 'status'; status: RequestStatus } | { kind: 'published' } | { kind: 'unpublished' }
);

/** The submitter's own request (My requests). Their answers, private ones included; no PM-only fields. */
export type OwnerRequest = {
  refCode: string;
  title: string | null;
  /** null only on a draft that has no type yet. */
  type: RequestType | null;
  existingWorkRef: string | null;
  existingWorkUnknown: boolean;
  businessUnits: string[];
  regions: string[];
  /** The department they gave on this request; null = not given. */
  department: string | null;
  problem: string | null;
  desiredOutcome: string | null;
  expectedBenefit: string | null;
  privateFields: string[];
  functionLabel: string;
  /** null only on a draft with no timing yet. */
  timing: Timing | null;
  timingReason: string | null;
  status: RequestStatus;
  isPublished: boolean;
  publicSummary: string | null;
  voteCount: number;
  submittedAt: string | null;
  updatedAt: string;
  /** The PM's question while the request is in needs_info; answering arrives in phase 5. */
  openQuestion: string | null;
  /** Shown to the requester only for rejected requests (BUILD_SPEC: reason visible to requester). */
  decisionReason: string | null;
  plannedQuarter: string | null;
  /** YYYY-MM-DD */
  releasedOn: string | null;
  history: OwnerHistoryStep[];
};

/** Compact PM card (triage workbench). PM/admin only. */
export type PmCard = {
  id: string;
  refCode: string;
  legacyId: string | null;
  title: string | null;
  type: RequestType;
  status: RequestStatus;
  source: 'portal' | 'legacy';
  functionLabel: string;
  functionConfirmed: boolean;
  businessUnits: string[];
  regions: string[];
  /** The department the submitter gave on this request; null = not given. */
  department: string | null;
  timing: Timing;
  timingRaw: string | null;
  ask: string | null;
  outcome: string | null;
  gaps: GapKind[];
  /** AI-flagged missing or unclear details on this request. Absent or 0 when AI is off or found none. */
  aiGaps?: number;
  untitled: boolean;
  needsReview: boolean;
  reviewReasons: string[];
  isPublished: boolean;
  voteCount: number;
  ticketKeys: string[];
  requesterName: string | null;
  requesterEmail: string;
  submittedAt: string | null;
  statusSince: string;
  /** Showstopper category (Outage, Major bug, Security/Legal/Compliance): red badge, pinned to the top. */
  showstopper: string | null;
  /** Related or duplicate matches not dismissed. */
  relatedCount: number;
  /** The PM who approved it (their queue). */
  assignedPmName: string | null;
  assignedToMe: boolean;
  /** A PM marked this legacy request reviewed (it leaves the Needs review view). */
  legacyReviewed: boolean;
  /** updatedAt as ISO: sent back with every PM action so a stale view gets 409 instead of overwriting. */
  version: string;
};
