/**
 * PM triage workbench vocabulary shared by the API and the web app (BUILD_SPEC "PM detail drawer",
 * "Request lifecycle"). The transition table lives here so the board can offer only allowed moves; the
 * server still decides every move (src/server/requests/status.ts checks the rules and required inputs).
 */
import { z } from 'zod';
import type { PmCard, RequestStatus, Timing } from './request';
import { GAP_KINDS, REF_CODE, REQUEST_STATUSES, REQUEST_TYPES, TIMING_KINDS } from './request';
import { LIMITS } from './submit';

// ------------------------------------------------------------------------------------------------
// Status machine edges (who may make each move)
// ------------------------------------------------------------------------------------------------

export type TransitionWho = 'requester' | 'pm' | 'requester_or_pm';

export const STATUS_EDGES: Record<RequestStatus, Partial<Record<RequestStatus, TransitionWho>>> = {
  draft: { submitted: 'requester' },
  submitted: { in_triage: 'pm', rejected: 'pm', duplicate: 'pm' },
  in_triage: { needs_info: 'pm', approved: 'pm', rejected: 'pm', duplicate: 'pm' },
  needs_info: { in_triage: 'requester_or_pm' },
  approved: { planned: 'pm', cancelled: 'pm' },
  planned: { in_progress: 'pm', cancelled: 'pm' },
  in_progress: { delivered: 'pm', cancelled: 'pm' },
  delivered: {},
  rejected: {},
  cancelled: {},
  duplicate: {},
  archived: {},
};

/** Moves a PM can make from a status (the card menu and drop targets). */
export function pmMoves(from: RequestStatus): RequestStatus[] {
  return (Object.entries(STATUS_EDGES[from]) as Array<[RequestStatus, TransitionWho]>)
    .filter(([, who]) => who !== 'requester')
    .map(([to]) => to);
}

/** Workbench columns in order. Closed ones are behind "Show closed". */
export const OPEN_STATUSES = [
  'submitted',
  'in_triage',
  'needs_info',
  'approved',
  'planned',
  'in_progress',
  'delivered',
] as const satisfies readonly RequestStatus[];
export const CLOSED_STATUSES = [
  'rejected',
  'cancelled',
  'duplicate',
  'archived',
] as const satisfies readonly RequestStatus[];
export const TRIAGE_STATUSES = [...OPEN_STATUSES, ...CLOSED_STATUSES] as const;

/** Approved work a PM can claim into My queue when nobody owns it (legacy ticket-key rows import unassigned). */
export const CLAIMABLE: readonly RequestStatus[] = ['approved', 'planned', 'in_progress'];

/** Moves that ask for something first (a dialog); the rest happen straight away. */
export const MOVES_NEEDING_INPUT: readonly RequestStatus[] = [
  'needs_info',
  'approved',
  'rejected',
  'duplicate',
  'planned',
  'cancelled',
  'delivered',
];

// ------------------------------------------------------------------------------------------------
// List query
// ------------------------------------------------------------------------------------------------

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema.optional());
/** A calendar date, YYYY-MM-DD (the filter works on the UTC day). */
export const DATE_PARAM = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31.')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Use a real date like 2026-12-31.');

/**
 * Statuses that are no longer waiting on anyone: closed history plus delivered work. "Missing key information" is only
 * about requests outside these, on the dashboard and in the workbench filter it links to.
 */
export const NOT_WAITING_STATUSES = [
  'rejected',
  'cancelled',
  'duplicate',
  'archived',
  'delivered',
] as const satisfies readonly RequestStatus[];

export const TRIAGE_VIEWS = ['all', 'needs_review', 'untitled'] as const;
export const TRIAGE_SORTS = ['newest', 'oldest', 'votes'] as const;
export type TriageSort = (typeof TRIAGE_SORTS)[number];

export const TriageQuerySchema = z.object({
  view: z.preprocess(emptyToUndefined, z.enum(TRIAGE_VIEWS).default('all')),
  /** mine = requests I approved (assigned to me). */
  queue: z.preprocess(emptyToUndefined, z.enum(['all', 'mine']).default('all')),
  q: opt(z.string().max(300)),
  status: opt(z.enum(REQUEST_STATUSES)),
  type: opt(z.enum(REQUEST_TYPES)),
  timing: opt(z.enum(TIMING_KINDS)),
  /** A Function id, or not_sure. Matches the Function shown on the card (confirmed, else submitted). */
  functionId: opt(z.union([z.literal('not_sure'), z.uuid()])),
  businessUnitId: opt(z.uuid()),
  regionId: opt(z.uuid()),
  /** A rule-based gap (dashboard drill-down): only requests that still wait on someone and have this gap. */
  gap: opt(z.enum(GAP_KINDS)),
  /** Submitted on or after / on or before this date (dashboard drill-down). */
  from: opt(DATE_PARAM),
  to: opt(DATE_PARAM),
  /** true = include rejected, duplicate and archived. */
  closed: opt(z.enum(['true', 'false'])),
  sort: z.preprocess(emptyToUndefined, z.enum(TRIAGE_SORTS).default('newest')),
});
export type TriageQuery = z.infer<typeof TriageQuerySchema>;

export const TRIAGE_GROUPS = ['status', 'type', 'timing', 'function', 'business', 'region'] as const;
export type TriageGroup = (typeof TRIAGE_GROUPS)[number];

// ------------------------------------------------------------------------------------------------
// Actions (request bodies). `version` = the request's updatedAt as the PM last saw it.
// ------------------------------------------------------------------------------------------------

const version = z.string().min(1, 'Reload the request and try again.').max(40);
const refCode = z.string().trim().toUpperCase().regex(REF_CODE, 'Use a reference like IS-REQ-0001.');
const text = (max: number) =>
  z
    .string()
    .overwrite((v) => v.replaceAll('\u0000', ''))
    .trim()
    .max(max, `Keep this to ${max} characters or fewer.`);

export const TICKET_KEY = /^[A-Z][A-Z0-9]{1,9}-\d+$/;
const ticketKey = z.string().trim().toUpperCase().regex(TICKET_KEY, 'Use a ticket key like ABC-123.');

export const PUBLIC_SUMMARY_MAX = 280;
export const PUBLIC_REASON_MAX = 280;
export const QUESTION_MAX = 2000;
export const NOTE_MAX = 4000;

export const TransitionBodySchema = z.object({
  version,
  to: z.enum(REQUEST_STATUSES),
  /** needs_info */
  question: text(QUESTION_MAX).optional(),
  /** approved (defaults to the already confirmed Function) */
  confirmedFunctionId: z.uuid().optional(),
  /** approved: the ticket key pasted by the PM (optional; recommended) */
  ticketKey: z.preprocess(emptyToUndefined, ticketKey.optional()),
  /** rejected: a reject_reason picklist id (optional for a cancel) */
  reasonId: z.preprocess(emptyToUndefined, z.uuid().optional()),
  /** rejected / cancelled: the explanation shown to the requester */
  reasonText: text(1000).optional(),
  /** duplicate: the original request */
  duplicateOfRef: z.preprocess(emptyToUndefined, refCode.optional()),
  /** planned */
  plannedCycleId: z.uuid().optional(),
  /** rejected / cancelled: the short reason employees may see (published requests only) */
  publicReason: text(PUBLIC_REASON_MAX).optional(),
  /** delivered: the day it shipped */
  releasedOn: DATE_PARAM.optional(),
});
export type TransitionBody = z.input<typeof TransitionBodySchema>;

/** PM edits. Every changed field writes field_changes; the original answers never change. */
export const EditBodySchema = z
  .object({
    version,
    title: text(LIMITS.title.max)
      .min(LIMITS.title.min, `Use at least ${LIMITS.title.min} characters.`)
      .optional(),
    businessUnitIds: z.array(z.uuid()).min(1, 'Choose at least one business unit.').max(20).optional(),
    regionIds: z.array(z.uuid()).min(1, 'Choose at least one region.').max(10).optional(),
    confirmedFunctionId: z.uuid().nullable().optional(),
    publicSummary: text(PUBLIC_SUMMARY_MAX).nullable().optional(),
    ticketKeys: z.array(ticketKey).max(10).optional(),
    plannedCycleId: z.uuid().optional(),
    publicReason: text(PUBLIC_REASON_MAX).nullable().optional(),
    releasedOn: DATE_PARAM.optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== 'version'), 'Nothing to change.');
export type EditBody = z.input<typeof EditBodySchema>;

export const PublishBodySchema = z.object({
  version,
  /** Optional: save this summary and publish in one step. */
  publicSummary: text(PUBLIC_SUMMARY_MAX).optional(),
});
export type PublishBody = z.input<typeof PublishBodySchema>;

export const VersionBodySchema = z.object({ version });

export const NoteBodySchema = z.object({ body: text(NOTE_MAX).min(1, 'Write the note.') });

export const RELATION_ACTIONS = ['confirm_duplicate', 'related', 'dismiss'] as const;
export const RelationBodySchema = z.object({
  version,
  relatedRef: refCode,
  action: z.enum(RELATION_ACTIONS),
});
export type RelationBody = z.input<typeof RelationBodySchema>;

/** The requester answers the open needs-info question (My requests). */
export const AnswerBodySchema = z.object({
  answer: text(QUESTION_MAX).min(1, 'Write your answer.'),
});

// ------------------------------------------------------------------------------------------------
// Responses
// ------------------------------------------------------------------------------------------------

export type TriageList = { view: (typeof TRIAGE_VIEWS)[number]; total: number; cards: PmCard[] };

export type RelatedItem = {
  refCode: string;
  title: string | null;
  status: RequestStatus;
  method: 'search' | 'ai' | 'ticket_link' | 'legacy';
  reason: string | null;
  relation: 'suggested' | 'confirmed_duplicate' | 'confirmed_related' | 'dismissed';
  decidedBy: string | null;
};

export type ActivityItem =
  | {
      kind: 'status';
      at: string;
      actor: string | null;
      from: RequestStatus | null;
      to: RequestStatus;
      reason: string | null;
    }
  | { kind: 'edit'; at: string; actor: string | null; field: string; from: string | null; to: string | null }
  | {
      kind: 'comment';
      at: string;
      actor: string | null;
      body: string;
      visibility: 'internal' | 'requester';
      byRequester: boolean;
    };

/** One PM edit as shown beside the original answer. */
export type FieldEdit = { at: string; actor: string | null; from: string | null; to: string | null };

export type TriageAnswers = {
  title: string | null;
  type: PmCard['type'];
  existingWorkRef: string | null;
  existingWorkUnknown: boolean;
  businessUnits: string[];
  businessUnitIds: string[];
  regions: string[];
  regionIds: string[];
  department: string | null;
  problem: string | null;
  desiredOutcome: string | null;
  expectedBenefit: string | null;
  privateFields: string[];
  /** The submitter's own Function choice ("Not sure" when none). */
  submittedFunction: string;
  timing: Timing;
  timingReason: string | null;
  details: {
    currentState: string | null;
    inScope: string | null;
    outOfScope: string | null;
    riskIfNotDone: string | null;
    implRisks: string | null;
    systems: string[];
    tmo: string | null;
    tmoOther: string | null;
    sponsorEmail: string | null;
    workstreamLeadEmail: string | null;
    showstopper: string | null;
    showstopperJustification: string | null;
    teams: Array<{ team: string; role: string; informed: boolean }>;
    metrics: Array<{
      metric: string;
      baseline: string | null;
      target: string | null;
      targetDate: string | null;
    }>;
    impacts: Array<{ value: number | null; unit: string; period: string | null; assumption: string | null }>;
  } | null;
};

/** AI output for one request, PM-only. Always labelled AI in the UI; never copied into a human field. */
export type AiInsightStatus = 'off' | 'pending' | 'ready' | 'failed';
export type AiPanel = {
  enabled: boolean;
  summaryStatus: AiInsightStatus;
  relatedStatus: AiInsightStatus;
  summary: {
    oneLineAsk: string | null;
    oneLineOutcome: string | null;
    lines: string[];
    draftPublicSummary: string | null;
  } | null;
  /**
   * Function routing help, shown only while nobody has picked a Function ("Not sure"). Each suggestion carries a
   * quote from the request and a quote from the Function's definition. A PM applies one with their own click.
   */
  functionStatus: AiInsightStatus;
  functionEligible: boolean;
  functionSuggestions: Array<{
    functionId: string;
    label: string;
    requestQuote: string;
    definitionQuote: string;
    reason: string;
  }>;
  /** Missing or unclear details the model found, beside the rule-based gaps. */
  gaps: Array<{ field: string; issue: string; quote: string | null }>;
  model: string | null;
  generatedAt: string | null;
};

export type TriageDetail = {
  card: PmCard;
  /** Send back with every action: a stale version answers 409 instead of overwriting someone's change. */
  version: string;
  /** Status moves this PM can make now. */
  moves: RequestStatus[];
  answers: TriageAnswers;
  /** The immutable snapshot taken at submit (portal requests); null for legacy and demo-less rows. */
  original: { submittedAt: string | null; answers: Record<string, unknown> } | null;
  /** The full spreadsheet row for legacy requests (PM only). */
  legacy: { legacyId: string | null; payload: unknown } | null;
  /** PM edits by field (title, business_units, regions, function, public_summary, ticket_keys, planned_quarter). */
  edits: Record<string, FieldEdit[]>;
  pm: {
    publicSummary: string | null;
    isPublished: boolean;
    publishedAt: string | null;
    ticketKeys: string[];
    plannedCycleId: string | null;
    plannedQuarter: string | null;
    assignedPm: string | null;
    decisionReason: string | null;
    publicReason: string | null;
    /** YYYY-MM-DD */
    releasedOn: string | null;
    duplicateOf: { refCode: string; title: string | null } | null;
    confirmedFunctionId: string | null;
    confirmedFunction: string | null;
    legacyReviewedAt: string | null;
    /** The open needs-info question, if any. */
    openQuestion: string | null;
  };
  related: RelatedItem[];
  ai: AiPanel;
  activity: ActivityItem[];
};

/** Lightweight request search for picking an original or linking a related request. */
export type RequestPick = { refCode: string; title: string | null; status: RequestStatus };

export type TriageOption = { id: string; label: string; description?: string | null };
/** Picklists the workbench needs (active items only; cycles include closed ones for history). */
export type TriageOptions = {
  functions: TriageOption[];
  businessUnits: TriageOption[];
  regions: TriageOption[];
  rejectReasons: TriageOption[];
  cycles: Array<{ id: string; label: string; isOpen: boolean }>;
};

export const STALE_VERSION_MESSAGE = 'This request changed since you opened it. Reload to see the latest.';
