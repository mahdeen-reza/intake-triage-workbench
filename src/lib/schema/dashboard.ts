/** PM dashboard vocabulary shared by the API and the web app (BUILD_SPEC "PM dashboard"). */
import { z } from 'zod';
import { GAP_KINDS, REQUEST_TYPES, TIMING_KINDS, type GapKind, type RequestStatus } from './request';
import { DATE_PARAM } from './triage';

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);
const opt = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema.optional());

/** The workbench filters, plus a date range on the submitted date. They apply to all three tiles. */
export const DashboardQuerySchema = z.object({
  from: opt(DATE_PARAM),
  to: opt(DATE_PARAM),
  type: opt(z.enum(REQUEST_TYPES)),
  timing: opt(z.enum(TIMING_KINDS)),
  businessUnitId: opt(z.uuid()),
  regionId: opt(z.uuid()),
  /** true = also count rejected, duplicate and archived in the status by Function tile. */
  closed: opt(z.enum(['true', 'false'])),
});
export type DashboardQuery = z.infer<typeof DashboardQuerySchema>;

export type StatusByFunctionRow = {
  /** A Function id, or "not_sure". */
  functionId: string;
  label: string;
  total: number;
  byStatus: Partial<Record<RequestStatus, number>>;
};

export type DashboardData = {
  /** The statuses shown as segments, in workbench order. */
  statuses: RequestStatus[];
  statusByFunction: { total: number; rows: StatusByFunctionRow[] };
  missingInfo: {
    /** Requests still waiting on someone (not closed, not delivered) in the filtered set. */
    open: number;
    withGaps: number;
    byGap: Record<GapKind, number>;
  };
  duplicates: {
    allTime: number;
    thisQuarter: number;
    /** The planning quarter "this quarter" means, e.g. "FY28 Q1"; null = the calendar quarter. */
    quarterLabel: string | null;
  };
};

export { GAP_KINDS };
