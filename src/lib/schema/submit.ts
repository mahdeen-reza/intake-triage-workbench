/**
 * The submit form's shared Zod schema (DATA_STANDARD §1–2, BUILD_SPEC "Portal Intake Standard v2").
 * The browser form and the API validate with the SAME schema, so the rules cannot drift apart.
 *
 * Form values use picklist ids. Optional text arrives as '' from inputs; the server stores '' as null.
 *   functionId: uuid = a Function, null = "Not sure", undefined = not chosen yet (invalid on submit)
 */
import { z } from 'zod';
import { PRIVATE_FIELD_NAMES, REQUEST_TYPES, TIMING_KINDS } from './request';

export const LIMITS = {
  title: { min: 10, max: 90 },
  problem: { min: 60, max: 2000 },
  desiredOutcome: { min: 40, max: 2000 },
  expectedBenefit: { min: 40, max: 2000 },
  timingReason: { min: 20, max: 1000 },
  showstopperJustification: { min: 20, max: 2000 },
  existingWorkRef: 300,
  detailText: 2000,
} as const;

/** Request ID (IS-REQ-0001), ticket key (ABC-123) or a link. */
export const EXISTING_WORK_REF = /^(IS-REQ-\d{4,}|[A-Z][A-Z0-9]{1,9}-\d+|https?:\/\/\S+)$/;

const tooLong = (max: number) => `Keep this to ${max} characters or fewer.`;

/**
 * Trimmed text. NUL characters (which pasted text can carry, and Postgres can't store) are removed
 * rather than rejected: they are invisible, so an error about them would be impossible to act on.
 */
const text = () =>
  z
    .string()
    .overwrite((v) => v.replaceAll('\u0000', ''))
    .trim();

/** Optional text: '' or null mean "not given". */
const optionalText = (max: number) => text().max(max, tooLong(max)).nullable().optional();
/** Optional value of a given shape, where an empty input ('') also means "not given". */
const optionalOr = <T extends z.ZodType>(schema: T) =>
  z
    .union([z.literal(''), schema])
    .nullable()
    .optional();

const answer = (min: number, max: number, strict: boolean, what: string) =>
  strict
    ? z
        .string({ error: `Describe ${what}.` })
        .overwrite((v) => v.replaceAll('\u0000', ''))
        .trim()
        .min(min, `Write at least ${min} characters so IS can act on it.`)
        .max(max, tooLong(max))
    : text().max(max, tooLong(max));

// ------------------------------------------------------------------------------------------------
// Optional detail (PM-only, never on the idea board)
// ------------------------------------------------------------------------------------------------

/** request_impacts.value is DECIMAL(14,2): at most 12 digits before the point and 2 after. */
export const IMPACT_VALUE_MAX = 999_999_999_999.99;
const impactValue = z
  .number({ error: 'Enter a number.' })
  .finite('Enter a number.')
  .min(-IMPACT_VALUE_MAX, 'Enter a smaller number.')
  .max(IMPACT_VALUE_MAX, 'Enter a smaller number.')
  // Bounded values print without an exponent, except tiny ones (1e-7), which also have too many decimals.
  .refine((v) => /^-?\d+(\.\d{1,2})?$/.test(String(v)), 'Use at most 2 decimal places.');

/** A row as submitted: every required cell filled. */
function teamRow(strict: boolean) {
  return z.object({
    team: strict ? text().min(1, 'Name the team.').max(120, tooLong(120)) : text().max(120, tooLong(120)),
    role: strict ? text().min(1, 'Choose the team’s role.').max(60) : text().max(60),
    informed: z.boolean().default(false),
  });
}
function metricRow(strict: boolean) {
  return z.object({
    metric: strict ? text().min(1, 'Name the metric.').max(200, tooLong(200)) : text().max(200, tooLong(200)),
    baseline: optionalText(200),
    target: optionalText(200),
    targetDate: optionalOr(z.iso.date('Use a valid date.')),
  });
}
function impactRow(strict: boolean) {
  return z.object({
    value: strict ? impactValue : impactValue.nullable(),
    unit: strict ? text().min(1, 'Choose a unit.').max(40) : text().max(40),
    period: optionalText(60),
    assumption: optionalText(500),
  });
}
export const TeamRowSchema = teamRow(true);
export const MetricRowSchema = metricRow(true);
export const ImpactRowSchema = impactRow(true);

/**
 * strict = submit: rows complete, emails well formed.
 * Draft: rows may be half filled and emails half typed, so a person can save at any point.
 */
function detailsBase(strict: boolean) {
  const email = strict ? optionalOr(z.email('Use a full email address.')) : optionalText(254);
  return z.object({
    currentState: optionalText(LIMITS.detailText),
    inScope: optionalText(LIMITS.detailText),
    outOfScope: optionalText(LIMITS.detailText),
    riskIfNotDone: optionalText(LIMITS.detailText),
    implRisks: optionalText(LIMITS.detailText),
    systemIds: z.array(z.uuid()).max(40).default([]),
    tmoItemId: optionalOr(z.uuid()),
    tmoOther: optionalText(200),
    sponsorEmail: email,
    workstreamLeadEmail: email,
    showstopperCategoryId: optionalOr(z.uuid()),
    showstopperJustification: optionalText(LIMITS.showstopperJustification.max),
    teams: z.array(teamRow(strict)).max(20).default([]),
    metrics: z.array(metricRow(strict)).max(10).default([]),
    impacts: z.array(impactRow(strict)).max(10).default([]),
  });
}

/**
 * Cross-field rules run even when another field is invalid (`when`), so every problem shows at once
 * instead of in waves. They therefore guard their own inputs.
 */
const always = { when: () => true };
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Optional detail with its cross-field rules (applied on submit; drafts store whatever is there). */
export const DetailsSchema = detailsBase(true).superRefine((d, ctx) => {
  if (str(d.tmoItemId) && str(d.tmoOther)) {
    ctx.addIssue({
      code: 'custom',
      path: ['tmoOther'],
      message: 'Choose a TMO initiative or describe another, not both.',
    });
  }
  if (str(d.showstopperCategoryId)) {
    const justification = str(d.showstopperJustification);
    if (justification.length < LIMITS.showstopperJustification.min) {
      ctx.addIssue({
        code: 'custom',
        path: ['showstopperJustification'],
        message: `Explain why this can't wait for planning (at least ${LIMITS.showstopperJustification.min} characters).`,
      });
    }
  }
}, always);
export type DetailsInput = z.input<typeof DetailsSchema>;

// ------------------------------------------------------------------------------------------------
// Core fields
// ------------------------------------------------------------------------------------------------

function coreFields(strict: boolean) {
  return {
    title: strict
      ? z
          .string({ error: 'Give the request a title.' })
          .overwrite((v) => v.replaceAll('\u0000', ''))
          .trim()
          .min(LIMITS.title.min, `Use at least ${LIMITS.title.min} characters.`)
          .max(LIMITS.title.max, tooLong(LIMITS.title.max))
      : text().max(LIMITS.title.max, tooLong(LIMITS.title.max)),
    type: z.enum(REQUEST_TYPES, { error: 'Choose a request type.' }),
    existingWorkRef: optionalText(LIMITS.existingWorkRef),
    existingWorkUnknown: z.boolean().default(false),
    businessUnitIds: strict
      ? z.array(z.uuid()).min(1, 'Choose at least one business.').max(20)
      : z.array(z.uuid()).max(20),
    regionIds: strict
      ? z.array(z.uuid()).min(1, 'Choose at least one region.').max(10)
      : z.array(z.uuid()).max(10),
    // Optional (user decision, phase 4): shown on the idea board as the requester's department.
    departmentId: optionalOr(z.uuid()),
    problem: answer(LIMITS.problem.min, LIMITS.problem.max, strict, 'the problem'),
    desiredOutcome: answer(
      LIMITS.desiredOutcome.min,
      LIMITS.desiredOutcome.max,
      strict,
      'the outcome you want',
    ),
    expectedBenefit: answer(LIMITS.expectedBenefit.min, LIMITS.expectedBenefit.max, strict, 'the benefit'),
    privateFields: z.array(z.enum(PRIVATE_FIELD_NAMES)).max(3).default([]),
    functionId: z.uuid({ error: 'Choose a Function, or “Not sure”.' }).nullable(),
    timingKind: z.enum(TIMING_KINDS, { error: 'Choose when this is needed.' }),
    targetCycleId: optionalOr(z.uuid()),
    targetDate: optionalOr(z.iso.date('Use a valid date.')),
    timingReason: optionalText(LIMITS.timingReason.max),
  };
}

type CoreRuleInput = {
  type?: unknown;
  existingWorkRef?: unknown;
  existingWorkUnknown?: unknown;
  timingKind?: unknown;
  targetCycleId?: unknown;
  targetDate?: unknown;
  timingReason?: unknown;
};

/** Cross-field rules for a submit. Drafts skip them (a draft can be half-filled). */
function coreRules(v: CoreRuleInput, ctx: z.RefinementCtx) {
  if (typeof v.type === 'string' && v.type !== 'new') {
    const ref = str(v.existingWorkRef);
    const unknown = v.existingWorkUnknown === true;
    if (unknown && ref) {
      ctx.addIssue({
        code: 'custom',
        path: ['existingWorkRef'],
        message: 'Clear the reference or untick Unknown.',
      });
    } else if (!unknown && !ref) {
      ctx.addIssue({
        code: 'custom',
        path: ['existingWorkRef'],
        message: 'Add the request ID, ticket key or link of the existing work, or tick Unknown.',
      });
    } else if (ref && !EXISTING_WORK_REF.test(ref)) {
      ctx.addIssue({
        code: 'custom',
        path: ['existingWorkRef'],
        message: 'Use a request ID (IS-REQ-0001), a ticket key (ABC-123) or a link (https://…).',
      });
    }
  }
  if (v.timingKind === 'quarter' && !str(v.targetCycleId)) {
    ctx.addIssue({ code: 'custom', path: ['targetCycleId'], message: 'Choose the target quarter.' });
  }
  if (v.timingKind === 'date') {
    if (!str(v.targetDate))
      ctx.addIssue({ code: 'custom', path: ['targetDate'], message: 'Choose the target date.' });
    if (str(v.timingReason).length < LIMITS.timingReason.min) {
      ctx.addIssue({
        code: 'custom',
        path: ['timingReason'],
        message: `Say why this date matters (at least ${LIMITS.timingReason.min} characters).`,
      });
    }
  }
}

/** Full submit: every core rule applies (Draft -> Submitted). */
export const SubmitSchema = z
  .object({ ...coreFields(true), details: DetailsSchema.prefault({}) })
  .superRefine(coreRules, always);
export type SubmitInput = z.input<typeof SubmitSchema>;
export type SubmitPayload = z.output<typeof SubmitSchema>;

/**
 * Save draft: any subset, only maximum lengths and shapes are checked. Half-filled detail rows are kept;
 * rows left completely empty are not stored.
 */
export const DraftSchema = z.object({
  ...z.object(coreFields(false)).partial().shape,
  type: z.enum(REQUEST_TYPES).nullable().optional(),
  timingKind: z.enum(TIMING_KINDS).nullable().optional(),
  functionId: z.uuid().nullable().optional(),
  details: detailsBase(false).optional(),
});
export type DraftInput = z.input<typeof DraftSchema>;
export type DraftPayload = z.output<typeof DraftSchema>;

/** Fields shown on step 1, in order (used to validate one step at a time and to focus the first error). */
export const CORE_FIELD_NAMES = [
  'title',
  'type',
  'existingWorkRef',
  'businessUnitIds',
  'regionIds',
  'departmentId',
  'problem',
  'desiredOutcome',
  'expectedBenefit',
  'functionId',
  'timingKind',
  'targetCycleId',
  'targetDate',
  'timingReason',
] as const;

// ------------------------------------------------------------------------------------------------
// Responses
// ------------------------------------------------------------------------------------------------

export type PicklistOption = { id: string; label: string };
export type FunctionOption = PicklistOption & {
  /** One-line definition when PMs have written one, else the long description (DECISIONS D7). */
  definition: string | null;
  examples: string[];
};
export type CycleOption = PicklistOption & { cutoffDate: string; quarterStart: string; quarterEnd: string };

export type FormOptions = {
  functions: FunctionOption[];
  businessUnits: PicklistOption[];
  regions: PicklistOption[];
  systems: PicklistOption[];
  tmo: PicklistOption[];
  teamRoles: PicklistOption[];
  impactUnits: PicklistOption[];
  showstopperCategories: Array<PicklistOption & { description: string | null }>;
  /** Open planning cycles only (the Timing dropdown). */
  cycles: CycleOption[];
  departments: PicklistOption[];
  /** Prefill for a new request: the department on the person's latest request, if still offered. */
  defaults: { departmentId: string | null };
  /** AI is running and may suggest a Function while the form is filled in. Hides the suggestion panel when false. */
  aiFunctionSuggestions: boolean;
};

export type Cutoff = { label: string; cutoffDate: string } | null;

/** A draft as the form edits it (GET /api/requests/:ref/draft). */
export type DraftResponse = { refCode: string; values: DraftInput };

// ------------------------------------------------------------------------------------------------
// Function suggestion for the person filling in the form (AI, advisory, never stored)
// ------------------------------------------------------------------------------------------------

/** Default: one person may ask this many times an hour (AI_SUGGESTIONS_PER_HOUR changes it); each ask is a model call. */
export const FUNCTION_SUGGESTIONS_PER_HOUR = 10;

const clean = (max: number, min: number) =>
  z
    .string()
    .overwrite((v) => v.replaceAll('\u0000', ''))
    .trim()
    .min(min)
    .max(max);

/** Only what is needed to route the request, and only once the required answers meet their minimum length. */
export const FunctionSuggestionBodySchema = z.object({
  title: clean(LIMITS.title.max, LIMITS.title.min),
  type: z.enum(REQUEST_TYPES).nullable().optional(),
  problem: clean(LIMITS.problem.max, LIMITS.problem.min),
  desiredOutcome: clean(LIMITS.desiredOutcome.max, LIMITS.desiredOutcome.min),
  expectedBenefit: clean(LIMITS.expectedBenefit.max, LIMITS.expectedBenefit.min),
});
export type FunctionSuggestionBody = z.input<typeof FunctionSuggestionBodySchema>;

export type FunctionSuggestionItem = {
  functionId: string;
  label: string;
  /** Words from the person's own answers that point to this Function. */
  requestQuote: string;
  /** Words from the Function's definition that match. */
  definitionQuote: string;
  reason: string;
};

/** off: AI is not running (deployment, admin switch or budget). unavailable: the model could not be reached. */
export type FunctionSuggestionResponse =
  { status: 'ok'; suggestions: FunctionSuggestionItem[] } | { status: 'failed' | 'unavailable' | 'off' };
