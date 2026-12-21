/**
 * Request projections: the ONLY shapes that leave the server. Each one is an allowlist, and each Prisma
 * select reads only what its projection needs, so a field added to the table never leaks by accident.
 *   board  -> Employees, published only (Standard v2 §7); private answers removed.
 *   owner  -> the submitter's own request (their answers, private ones included; no PM-only fields).
 *   pm     -> PMs and admins (triage card + full answers and legacy payload).
 */
import type { Prisma } from '@prisma/client';
import type {
  BoardIdea,
  OwnerRequest,
  GapKind,
  PmCard,
  PrivateFieldName,
  RequestStatus,
  Timing,
  TimingKind,
} from '../../lib/schema/request';
import { UNKNOWN_LABEL } from '../../lib/schema/request';
import { computeGaps } from './gaps';
import type { Lookups } from './lookups';
import { legacyReviewReasons } from './legacyReview';
import { ownerHistory } from './ownerHistory';

const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Type and timing are null only on drafts (CHECK requests_submitted_has_type_timing). Board and PM
 * projections never receive drafts, so a null here is a bug, not data to paper over.
 */
function submitted<T>(value: T | null, field: string): T {
  if (value === null) throw new Error(`${field} is null on a non-draft request`);
  return value;
}

function timing(
  r: { timingKind: TimingKind | null; targetCycleId: string | null; targetDate: Date | null },
  lookups: Lookups,
): Timing {
  return {
    kind: submitted(r.timingKind, 'timing_kind'),
    quarter: r.timingKind === 'quarter' ? lookups.cycleLabel(r.targetCycleId) : null,
    date: r.timingKind === 'date' ? isoDate(r.targetDate) : null,
  };
}

const isPrivate = (privateFields: string[], field: PrivateFieldName) => privateFields.includes(field);

// ---------------------------------------------------------------------------------------------------------
// Board (Employees)
// ---------------------------------------------------------------------------------------------------------

export const boardSelect = {
  id: true, // read for vote and duplicate lookups; never sent (toBoardIdea is the allowlist)
  refCode: true,
  title: true,
  type: true,
  functionId: true,
  confirmedFunctionId: true,
  businessUnitIds: true,
  regionIds: true,
  timingKind: true,
  targetCycleId: true,
  targetDate: true,
  status: true,
  plannedCycleId: true,
  ticketKeys: true,
  publicSummary: true,
  problem: true,
  desiredOutcome: true,
  expectedBenefit: true,
  privateFields: true,
  voteCount: true,
  departmentId: true,
  releasedOn: true,
  publicReason: true,
  duplicateOf: { select: { refCode: true, title: true, isPublished: true, deletedAt: true } },
} satisfies Prisma.RequestSelect;
export type BoardRow = Prisma.RequestGetPayload<{ select: typeof boardSelect }>;

/** Only published, non-deleted requests ever reach the board projection. */
export const boardWhere = { isPublished: true, deletedAt: null } satisfies Prisma.RequestWhereInput;

export function toBoardIdea(
  r: BoardRow,
  lookups: Lookups,
  viewerHasVoted: boolean,
  duplicateVoteCount = 0,
): BoardIdea {
  return {
    refCode: r.refCode,
    title: r.title,
    type: submitted(r.type, 'type'),
    functionLabel: lookups.functionLabel(r.functionId, r.confirmedFunctionId),
    businessUnits: lookups.labels(r.businessUnitIds),
    regions: lookups.labels(r.regionIds),
    timing: timing(r, lookups),
    status: r.status as RequestStatus,
    plannedQuarter: lookups.cycleLabel(r.plannedCycleId),
    ticketKeys: r.ticketKeys,
    publicSummary: r.publicSummary,
    problem: isPrivate(r.privateFields, 'problem') ? null : r.problem,
    desiredOutcome: isPrivate(r.privateFields, 'desired_outcome') ? null : r.desiredOutcome,
    expectedBenefit: isPrivate(r.privateFields, 'expected_benefit') ? null : r.expectedBenefit,
    requesterDepartment: lookups.label(r.departmentId) ?? UNKNOWN_LABEL,
    voteCount: r.voteCount,
    duplicateVoteCount,
    viewerHasVoted,
    releasedOn: isoDate(r.releasedOn),
    // The public reason is for rejected and cancelled cards only; decision_reason never leaves the PM views.
    publicReason: r.status === 'rejected' || r.status === 'cancelled' ? r.publicReason : null,
    // The original's title only when the original is itself on the board.
    mergedInto:
      r.status === 'duplicate' && r.duplicateOf
        ? {
            refCode: r.duplicateOf.refCode,
            title: r.duplicateOf.isPublished && r.duplicateOf.deletedAt === null ? r.duplicateOf.title : null,
          }
        : null,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Owner (the submitter's own requests)
// ---------------------------------------------------------------------------------------------------------

export const ownerSelect = {
  refCode: true,
  title: true,
  type: true,
  existingWorkRef: true,
  existingWorkUnknown: true,
  businessUnitIds: true,
  regionIds: true,
  departmentId: true,
  problem: true,
  desiredOutcome: true,
  expectedBenefit: true,
  privateFields: true,
  functionId: true,
  confirmedFunctionId: true,
  timingKind: true,
  targetCycleId: true,
  targetDate: true,
  timingReason: true,
  status: true,
  isPublished: true,
  publicSummary: true,
  voteCount: true,
  submittedAt: true,
  createdAt: true,
  updatedAt: true,
  decisionReason: true,
  publishedAt: true,
  plannedCycleId: true,
  releasedOn: true,
  statusEvents: { select: { toStatus: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
  fieldChanges: { where: { field: 'is_published' }, select: { newValue: true, createdAt: true } },
  // The open needs-info question is the latest requester-visible comment (DECISIONS D15).
  comments: {
    where: { visibility: 'requester' },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { body: true },
  },
} satisfies Prisma.RequestSelect;
export type OwnerRow = Prisma.RequestGetPayload<{ select: typeof ownerSelect }>;

export function toOwnerRequest(r: OwnerRow, lookups: Lookups): OwnerRequest {
  return {
    refCode: r.refCode,
    title: r.title,
    type: r.type,
    existingWorkRef: r.existingWorkRef,
    existingWorkUnknown: r.existingWorkUnknown,
    businessUnits: lookups.labels(r.businessUnitIds),
    regions: lookups.labels(r.regionIds),
    department: lookups.label(r.departmentId),
    problem: r.problem,
    desiredOutcome: r.desiredOutcome,
    expectedBenefit: r.expectedBenefit,
    privateFields: r.privateFields,
    functionLabel: lookups.functionLabel(r.functionId, r.confirmedFunctionId),
    timing: r.timingKind === null ? null : timing(r, lookups),
    timingReason: r.timingReason,
    status: r.status as RequestStatus,
    isPublished: r.isPublished,
    publicSummary: r.publicSummary,
    voteCount: r.voteCount,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    updatedAt: r.updatedAt.toISOString(),
    openQuestion: r.status === 'needs_info' ? (r.comments[0]?.body ?? null) : null,
    decisionReason: r.status === 'rejected' || r.status === 'cancelled' ? r.decisionReason : null,
    plannedQuarter: lookups.cycleLabel(r.plannedCycleId),
    releasedOn: isoDate(r.releasedOn),
    history: ownerHistory({
      submittedAt: r.submittedAt,
      isPublished: r.isPublished,
      publishedAt: r.publishedAt,
      statusEvents: r.statusEvents.map((e) => ({
        toStatus: e.toStatus as RequestStatus,
        createdAt: e.createdAt,
      })),
      publishChanges: r.fieldChanges,
    }),
  };
}

// ---------------------------------------------------------------------------------------------------------
// PM (triage workbench)
// ---------------------------------------------------------------------------------------------------------

export const pmCardSelect = {
  id: true,
  refCode: true,
  legacyId: true,
  title: true,
  type: true,
  status: true,
  source: true,
  functionId: true,
  confirmedFunctionId: true,
  businessUnitIds: true,
  regionIds: true,
  departmentId: true,
  timingKind: true,
  targetCycleId: true,
  targetDate: true,
  existingWorkUnknown: true,
  problem: true,
  desiredOutcome: true,
  isPublished: true,
  voteCount: true,
  ticketKeys: true,
  legacyPayload: true,
  submittedAt: true,
  createdAt: true,
  updatedAt: true,
  assignedPmId: true,
  legacyReviewedAt: true,
  requester: { select: { name: true, email: true } },
  assignedPm: { select: { name: true, email: true } },
  details: { select: { showstopperCategoryId: true } },
  statusEvents: { select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 },
  _count: {
    select: {
      relations: { where: { status: { not: 'dismissed' } } },
      relatedTo: { where: { status: { not: 'dismissed' } } },
    },
  },
} satisfies Prisma.RequestSelect;
export type PmCardRow = Prisma.RequestGetPayload<{ select: typeof pmCardSelect }>;

/** First line of a long answer, for compact cards (AI summaries replace this in phase 6). */
function firstLine(text: string | null, max = 160): string | null {
  if (!text) return null;
  const line = text.trim().split(/\r?\n/)[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

function legacyTimingRaw(payload: Prisma.JsonValue | null): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const t = (payload as Record<string, unknown>).timing;
  if (!t || typeof t !== 'object') return null;
  const raw = (t as Record<string, unknown>).raw;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

export function toPmCard(r: PmCardRow, lookups: Lookups, viewerId?: string): PmCard {
  const gaps: GapKind[] = computeGaps({
    functionId: r.functionId,
    confirmedFunctionId: r.confirmedFunctionId,
    timingKind: submitted(r.timingKind, 'timing_kind'),
    type: submitted(r.type, 'type'),
    existingWorkUnknown: r.existingWorkUnknown,
    status: r.status as RequestStatus,
  });
  const reviewReasons = r.source === 'legacy' ? legacyReviewReasons(r) : [];
  const legacyReviewed = r.legacyReviewedAt !== null;
  return {
    id: r.id,
    refCode: r.refCode,
    legacyId: r.legacyId,
    title: r.title,
    type: submitted(r.type, 'type'),
    status: r.status as RequestStatus,
    source: r.source,
    functionLabel: lookups.functionLabel(r.functionId, r.confirmedFunctionId),
    functionConfirmed: r.confirmedFunctionId !== null,
    businessUnits: lookups.labels(r.businessUnitIds),
    regions: lookups.labels(r.regionIds),
    department: lookups.label(r.departmentId),
    timing: timing(r, lookups),
    timingRaw: r.source === 'legacy' ? legacyTimingRaw(r.legacyPayload) : null,
    ask: firstLine(r.problem),
    outcome: firstLine(r.desiredOutcome),
    gaps,
    untitled: r.title === null,
    needsReview: reviewReasons.length > 0 && !legacyReviewed,
    reviewReasons,
    isPublished: r.isPublished,
    voteCount: r.voteCount,
    ticketKeys: r.ticketKeys,
    requesterName: r.requester.name,
    requesterEmail: r.requester.email,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    statusSince: (r.statusEvents[0]?.createdAt ?? r.createdAt).toISOString(),
    showstopper: lookups.label(r.details?.showstopperCategoryId),
    relatedCount: r._count.relations + r._count.relatedTo,
    assignedPmName: r.assignedPm ? (r.assignedPm.name ?? r.assignedPm.email) : null,
    assignedToMe: viewerId !== undefined && r.assignedPmId === viewerId,
    legacyReviewed,
    version: r.updatedAt.toISOString(),
  };
}
