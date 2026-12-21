import { z } from 'zod';
import { ROLES, type Role } from './auth';
import type { RequestStatus } from './request';
import { DATE_PARAM } from './triage';

/** Report returned by the legacy import dry run and commit (counts and legacy IDs only, no employee data). */
export type ImportReport = {
  total: number;
  toCreate: number;
  toUpdate: number;
  /** Rows a PM has already worked on: kept as the PM left them (legacy_payload refreshed only). */
  keptPmEdited: string[];
  byStatus: Partial<Record<RequestStatus, number>>;
  needsReview: number;
  untitled: number;
  newInactivePicklistItems: Array<{ list: string; label: string; rows: number }>;
  newRequesters: number;
  /** Rows whose requester column is not an email; they import under "Unknown requester". */
  unknownRequesterRows: string[];
  suggestedRelations: number;
};

export type ImportResponse = { mode: 'dry-run' | 'commit'; report: ImportReport };
export type ImportErrorResponse = { error: string; issues?: Array<{ path: string; message: string }> };

// ------------------------------------------------------------------------------------------------
// Users and PM access (BUILD_SPEC "Admin console pages")
// ------------------------------------------------------------------------------------------------

export const USER_PAGE_SIZE = 50;

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema.optional());

export const UserListQuerySchema = z.object({
  q: opt(z.string().trim().max(120)),
  role: opt(z.enum(ROLES)),
  status: opt(z.enum(['active', 'inactive'])),
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(10_000).default(1)),
});
export type UserListQuery = z.infer<typeof UserListQuerySchema>;

export type AdminUser = {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  isActive: boolean;
  /** Never signed in: the row was created by an admin ("pre-assigned") and waits for the first sign-in. */
  neverSignedIn: boolean;
  lastSeenAt: string | null;
  createdAt: string;
  /** Listed in BOOTSTRAP_ADMINS or EXTRA_ADMINS (a role set here wins once an admin has changed it). */
  listedInEnv: boolean;
  isYou: boolean;
};

export type AdminUserList = { users: AdminUser[]; total: number; page: number; pageSize: number };

/** Change a role and/or active state. At least one field. */
export const UpdateUserBodySchema = z
  .object({ role: z.enum(ROLES).optional(), isActive: z.boolean().optional() })
  .refine((b) => b.role !== undefined || b.isActive !== undefined, 'Nothing to change.');
export type UpdateUserBody = z.input<typeof UpdateUserBodySchema>;

/** Give someone a role before their first sign-in. The email is checked against the allowed domain on the server. */
export const CreateUserBodySchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(200)
    .regex(/^[^@\s]+@[^@\s]+$/, 'Enter an email address.'),
  role: z.enum(ROLES),
});
export type CreateUserBody = z.input<typeof CreateUserBodySchema>;

// ------------------------------------------------------------------------------------------------
// Planning cycles (quarters with a cutoff date; they feed the Timing dropdown and the cutoff banner)
// ------------------------------------------------------------------------------------------------

export type AdminCycle = {
  id: string;
  label: string;
  /** YYYY-MM-DD */
  cutoffDate: string;
  quarterStart: string;
  quarterEnd: string;
  /** Open quarters appear in the Timing dropdown and drive the cutoff banner. Closed ones stay on old requests. */
  isOpen: boolean;
  /** Requests that target or are planned in this quarter. A quarter in use can be closed but never deleted. */
  targetedBy: number;
  plannedIn: number;
};

const cycleLabel = z
  .string()
  .trim()
  .min(1, 'Give the quarter a name, for example FY28 Q2.')
  .max(40, 'Keep the name to 40 characters or fewer.');

export const CreateCycleBodySchema = z.object({
  label: cycleLabel,
  cutoffDate: DATE_PARAM,
  quarterStart: DATE_PARAM,
  quarterEnd: DATE_PARAM,
  isOpen: z.boolean().default(true),
});
export type CreateCycleBody = z.input<typeof CreateCycleBodySchema>;

export const UpdateCycleBodySchema = z
  .object({
    label: cycleLabel.optional(),
    cutoffDate: DATE_PARAM.optional(),
    quarterStart: DATE_PARAM.optional(),
    quarterEnd: DATE_PARAM.optional(),
    isOpen: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to change.');
export type UpdateCycleBody = z.input<typeof UpdateCycleBodySchema>;

// ------------------------------------------------------------------------------------------------
// Picklists (BUILD_SPEC "Admin console pages")
// ------------------------------------------------------------------------------------------------

/**
 * The lists an admin may add to, rename, reorder and deactivate. Deactivated items stay on old requests and drop out of
 * new forms, so history never breaks. `required` lists must keep one active item or the request form stops working.
 */
export const EDITABLE_LISTS = [
  { key: 'business_unit', label: 'Business units', one: 'business unit', required: true },
  { key: 'region', label: 'Regions', one: 'region', required: true },
  { key: 'system', label: 'Systems', one: 'system', required: false },
  { key: 'tmo', label: 'TMO initiatives', one: 'TMO initiative', required: false },
  { key: 'team', label: 'Teams', one: 'team', required: false },
  { key: 'reject_reason', label: 'Reject reasons', one: 'reject reason', required: false },
  { key: 'department', label: 'Departments', one: 'department', required: false },
] as const;
export type EditableListKey = (typeof EDITABLE_LISTS)[number]['key'];
/** The 17 Functions are fixed: an admin edits what each one means, not which ones exist. */
export const FUNCTION_LIST = 'function';
export const PICKLIST_KEYS = [...EDITABLE_LISTS.map((l) => l.key), FUNCTION_LIST] as const;

export type PicklistSummary = { key: string; label: string; active: number; total: number };

export type PicklistItem = {
  id: string;
  label: string;
  description: string | null;
  isActive: boolean;
  /** Functions only: PM-written wording the form and the AI both read. */
  examples?: string[];
  confusedWith?: string | null;
};
export type PicklistDetail = { key: string; label: string; isFunction: boolean; items: PicklistItem[] };

const itemLabel = z
  .string()
  .trim()
  .min(1, 'Give it a name.')
  .max(120, 'Keep the name to 120 characters or fewer.');
const itemText = (max: number) => z.string().trim().max(max, `Keep this to ${max} characters or fewer.`);

export const CreateItemBodySchema = z.object({
  label: itemLabel,
  description: itemText(600).nullable().optional(),
});
export type CreateItemBody = z.input<typeof CreateItemBodySchema>;

export const UpdateItemBodySchema = z
  .object({
    label: itemLabel.optional(),
    description: itemText(600).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to change.');
export type UpdateItemBody = z.input<typeof UpdateItemBodySchema>;

export const ReorderBodySchema = z.object({ ids: z.array(z.uuid()).min(1).max(500) });
export type ReorderBody = z.input<typeof ReorderBodySchema>;

/** What an admin may change on a Function: its wording, never its name or whether it exists. */
export const UpdateFunctionBodySchema = z
  .object({
    description: itemText(600).min(1, 'A Function needs a definition.').optional(),
    examples: z.array(itemText(200).min(1)).max(5, 'Keep it to five examples.').optional(),
    confusedWith: itemText(400).nullable().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to change.');
export type UpdateFunctionBody = z.input<typeof UpdateFunctionBodySchema>;

// ------------------------------------------------------------------------------------------------
// Audit log (BUILD_SPEC "Admin console pages": role changes, status changes and vote events)
// ------------------------------------------------------------------------------------------------

export const AUDIT_PAGE_SIZE = 50;
/** An export covers at most this many rows; a bigger one asks for a narrower date range. */
export const AUDIT_EXPORT_MAX = 50_000;

/** Groups of actions for the filter. `match` are SQL LIKE patterns on the action name. */
export const AUDIT_CATEGORIES = [
  { key: 'access', label: 'Roles and access', match: ['role.%', 'user.%'] },
  { key: 'status', label: 'Status changes', match: ['status.change'] },
  { key: 'votes', label: 'Vote removals', match: ['vote.%'] },
  { key: 'picklists', label: 'Picklists and Functions', match: ['picklist.%', 'function.%'] },
  { key: 'cycles', label: 'Planning cycles', match: ['cycle.%'] },
  { key: 'ai', label: 'AI settings', match: ['ai.%'] },
  { key: 'imports', label: 'Imports and exports', match: ['legacy.%', 'audit.%'] },
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number]['key'];

export const AuditQuerySchema = z.object({
  category: opt(z.enum(AUDIT_CATEGORIES.map((c) => c.key) as [AuditCategory, ...AuditCategory[]])),
  action: opt(
    z
      .string()
      .trim()
      .regex(/^[a-z_.]{1,60}$/, 'Pick an action from the list.'),
  ),
  /** Part of the actor's email or name. */
  actor: opt(z.string().trim().max(120)),
  from: opt(DATE_PARAM),
  to: opt(DATE_PARAM),
  page: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100_000).default(1)),
});
export type AuditQuery = z.infer<typeof AuditQuerySchema>;

export type AuditEntry = {
  id: string;
  at: string;
  actor: { name: string | null; email: string } | null;
  action: string;
  /** A sentence for people. */
  summary: string;
  /** What it was done to: a request reference, an email, a list or quarter name. */
  target: string | null;
  /** The recorded change, as stored. */
  details: unknown;
};
export type AuditList = {
  entries: AuditEntry[];
  total: number;
  page: number;
  pageSize: number;
  actions: string[];
};

// ------------------------------------------------------------------------------------------------
// AI settings (BUILD_SPEC "Admin console pages": on/off globally and per call, model, monthly budget)
// ------------------------------------------------------------------------------------------------

/** The AI calls an admin can switch separately. "summary" covers the summary and the unclear-details check. */
export const AI_CALL_KINDS = ['summary', 'related', 'function'] as const;
export type AiCallKind = (typeof AI_CALL_KINDS)[number];

export const AI_CALL_LABELS: Record<AiCallKind, { label: string; text: string }> = {
  summary: {
    label: 'Summary and unclear details',
    text: 'A short summary and what looks vague, for every request.',
  },
  related: {
    label: 'Related requests',
    text: 'Suggests requests that may overlap, for PMs to confirm or dismiss.',
  },
  function: { label: 'Function suggestion', text: 'Suggests a Function for requests marked "Not sure".' },
};

export type AiSettings = { enabled: boolean; calls: Record<AiCallKind, boolean>; monthlyBudget: number };

export const BUDGET_MAX = 1_000_000;

/**
 * Changes an admin may make. The deployment's AI_ENABLED stays the master switch: these can only turn AI down, never
 * on when the deployment has it off. The model is chosen by the deployment, because it has to exist on the server.
 */
export const UpdateAiSettingsBodySchema = z
  .object({
    enabled: z.boolean().optional(),
    calls: z
      .object({
        summary: z.boolean().optional(),
        related: z.boolean().optional(),
        function: z.boolean().optional(),
      })
      .optional(),
    monthlyBudget: z
      .number()
      .int()
      .min(1, 'The budget must be at least 1. To stop AI, switch it off instead.')
      .max(BUDGET_MAX)
      .optional(),
  })
  .refine(
    (b) =>
      b.enabled !== undefined ||
      b.monthlyBudget !== undefined ||
      Object.values(b.calls ?? {}).some((v) => v !== undefined),
    'Nothing to change.',
  );
export type UpdateAiSettingsBody = z.input<typeof UpdateAiSettingsBodySchema>;

export type AiUsageState = {
  /** UTC month, e.g. "2026-12". */
  month: string;
  calls: number;
  budget: number;
  percent: number;
  /** warning from 80% of the budget, exhausted at 100%. */
  level: 'ok' | 'warning' | 'exhausted';
};

export type AiAdminState = {
  /** What the deployment says. Not editable here. */
  env: { enabled: boolean; provider: string; model: string };
  settings: AiSettings;
  usage: AiUsageState;
  /** Whether AI is running now, and if not, why. */
  running: boolean;
  reason: string | null;
};
