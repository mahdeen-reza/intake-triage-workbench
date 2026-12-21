/**
 * Shape of a cleaned legacy file (legacy_requests.json; see seed/mock for an invented example).
 * Lenient on text (legacy rows skip form validation, DECISIONS D10) but strict on structure,
 * so a wrong file is rejected before anything is written.
 */
import { z } from 'zod';
import { REQUEST_STATUSES, REQUEST_TYPES } from '../../../lib/schema/request';

const text = z.string().nullable().optional();

export const LegacyRecordSchema = z.looseObject({
  legacy_id: z.string().regex(/^LEG-\d{4,}$/, 'expected LEG-0001 style id'),
  submitted_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/, 'expected an ISO timestamp'),
  requester_email: z.string(),
  requester_name: text,
  request_type: z.enum(REQUEST_TYPES),
  business_units: z.array(z.string()).nullable().optional(),
  regions: z.array(z.string()).nullable().optional(),
  function_primary: text,
  timing: z.looseObject({
    raw: text,
    asap: z.boolean().nullable().optional(),
    needed_by: z.iso.date().nullable().optional(),
    quarter_hint: text,
  }),
  objective: text,
  current_state: text,
  business_case: text,
  desired_state: text,
  systems_impacted: z.array(z.string()).nullable().optional(),
  ticket_keys: z.array(z.string()).nullable().optional(),
  ticket_title: text,
  status: z.enum(REQUEST_STATUSES).exclude(['draft']),
  is_archived: z.boolean(),
  quality_flags: z.array(z.string()).nullable().optional(),
  duplicate_group: text,
});
export type LegacyRecord = z.infer<typeof LegacyRecordSchema>;

export const LegacyFileSchema = z
  .array(LegacyRecordSchema)
  .min(1, 'The file has no records')
  .superRefine((records, ctx) => {
    const seen = new Set<string>();
    records.forEach((r, i) => {
      if (seen.has(r.legacy_id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'legacy_id'],
          message: `duplicate legacy_id ${r.legacy_id}`,
        });
      }
      seen.add(r.legacy_id);
    });
  });
