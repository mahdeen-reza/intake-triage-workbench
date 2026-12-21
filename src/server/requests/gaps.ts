/**
 * Rule-based gap indicators (Standard v2 §6). Deterministic, so cards and the dashboard work with AI off.
 * "Untitled" is a badge, not a gap (DECISIONS D6).
 */
import type { Prisma } from '@prisma/client';
import type { GapKind, RequestStatus, RequestType, TimingKind } from '../../lib/schema/request';

export type GapInput = {
  functionId: string | null;
  confirmedFunctionId: string | null;
  timingKind: TimingKind;
  type: RequestType;
  existingWorkUnknown: boolean;
  status: RequestStatus;
};

export function computeGaps(r: GapInput): GapKind[] {
  const gaps: GapKind[] = [];
  if (r.functionId === null && r.confirmedFunctionId === null) gaps.push('function_not_sure');
  if (r.timingKind === 'unknown') gaps.push('timing_unknown');
  if (r.type !== 'new' && r.existingWorkUnknown) gaps.push('existing_work_unknown');
  // An open needs-info question exists exactly while the request is in needs_info (DECISIONS D15).
  if (r.status === 'needs_info') gaps.push('open_question');
  return gaps;
}

/**
 * The same rules as computeGaps, as a database filter, so the workbench can list exactly the requests a dashboard
 * count refers to. tests/api/dashboard.test.ts checks the two never disagree.
 */
export function gapWhere(kind: GapKind): Prisma.RequestWhereInput {
  switch (kind) {
    case 'function_not_sure':
      return { functionId: null, confirmedFunctionId: null };
    case 'timing_unknown':
      return { timingKind: 'unknown' };
    case 'existing_work_unknown':
      return { type: { not: 'new' }, existingWorkUnknown: true };
    case 'open_question':
      return { status: 'needs_info' };
  }
}
