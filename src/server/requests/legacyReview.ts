/**
 * The legacy review queue (BUILD_SPEC "How legacy records behave": 119 flagged rows open as a filtered
 * workbench view). A legacy request needs review when it has no business unit, no region, no Function
 * (unless archived), or one of the clean-up script's review flags. Missing values come from the live
 * row, so a PM who fills them in clears that reason; script flags come from legacy_payload.
 */
import type { Prisma } from '@prisma/client';

export const REVIEW_FLAG_LABELS: Record<string, string> = {
  NOT_DIRECTOR: 'Submitter is not a Director',
  UNMAPPED_BU_REGION: 'Business unit or region not recognised',
  DUPLICATE_NOTED: 'PM note mentions a duplicate',
  OUT_OF_IS_SCOPE: 'PM note says out of IS scope',
  NON_STANDARD_FUNCTION: 'Function not in the current list',
};

export function legacyReviewReasons(r: {
  status: string;
  businessUnitIds: string[];
  regionIds: string[];
  functionId: string | null;
  confirmedFunctionId: string | null;
  legacyPayload: Prisma.JsonValue | null;
}): string[] {
  const reasons: string[] = [];
  if (r.businessUnitIds.length === 0) reasons.push('No business unit');
  if (r.regionIds.length === 0) reasons.push('No region');
  if (r.functionId === null && r.confirmedFunctionId === null && r.status !== 'archived') {
    reasons.push('No Function');
  }
  const payload = r.legacyPayload;
  const flags =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).quality_flags
      : null;
  if (Array.isArray(flags)) {
    for (const flag of flags) {
      if (typeof flag === 'string' && REVIEW_FLAG_LABELS[flag]) reasons.push(REVIEW_FLAG_LABELS[flag]);
    }
  }
  return reasons;
}
