/**
 * Idea board filters and vote responses, shared by the API and the web app.
 * Filters narrow the published ideas only; votes never sort the board.
 */
import { z } from 'zod';
import { REQUEST_TYPES, TIMING_KINDS } from './request';

/** Function filter value for requests with no Function ("Not sure"). */
export const NOT_SURE_FILTER = 'not_sure';

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema.optional());

export const BoardQuerySchema = z.object({
  q: optional(z.string().max(300)),
  type: optional(z.enum(REQUEST_TYPES)),
  functionId: optional(z.union([z.literal(NOT_SURE_FILTER), z.uuid()])),
  businessUnitId: optional(z.uuid()),
  regionId: optional(z.uuid()),
  timing: optional(z.enum(TIMING_KINDS)),
  /** 'true' adds closed cards (rejected, cancelled, merged) to the board. */
  closed: optional(z.enum(['true', 'false'])),
});
export type BoardQuery = z.infer<typeof BoardQuerySchema>;
export const BOARD_FILTER_KEYS = ['type', 'functionId', 'businessUnitId', 'regionId', 'timing'] as const;

/** Answer to an upvote or a vote removal: the idea's new count and the viewer's state. */
export type VoteResult = { refCode: string; voteCount: number; viewerHasVoted: boolean };
