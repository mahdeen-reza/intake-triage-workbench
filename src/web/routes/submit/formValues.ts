import type { DraftInput, SubmitInput } from '../../../lib/schema/submit';

/** A blank form. undefined = "not chosen yet" (type, timing, Function), never a guessed default. */
export function emptyValues(departmentId: string | null = null): SubmitInput {
  return {
    title: '',
    type: undefined as unknown as SubmitInput['type'],
    existingWorkRef: '',
    existingWorkUnknown: false,
    businessUnitIds: [],
    regionIds: [],
    departmentId: departmentId ?? '',
    problem: '',
    desiredOutcome: '',
    expectedBenefit: '',
    privateFields: [],
    functionId: undefined as unknown as SubmitInput['functionId'],
    timingKind: undefined as unknown as SubmitInput['timingKind'],
    targetCycleId: '',
    targetDate: '',
    timingReason: '',
    details: {
      currentState: '',
      inScope: '',
      outOfScope: '',
      riskIfNotDone: '',
      implRisks: '',
      systemIds: [],
      tmoItemId: '',
      tmoOther: '',
      sponsorEmail: '',
      workstreamLeadEmail: '',
      showstopperCategoryId: '',
      showstopperJustification: '',
      teams: [],
      metrics: [],
      impacts: [],
    },
  };
}

/** A saved draft merged over the blank form (a draft can lack any field). */
export function valuesFromDraft(draft: DraftInput): SubmitInput {
  const base = emptyValues();
  const nonNull = <T>(value: T | null | undefined, fallback: T): T =>
    value === null || value === undefined ? fallback : value;
  return {
    ...base,
    title: nonNull(draft.title, ''),
    type: (draft.type ?? undefined) as SubmitInput['type'],
    existingWorkRef: nonNull(draft.existingWorkRef, ''),
    existingWorkUnknown: nonNull(draft.existingWorkUnknown, false),
    businessUnitIds: nonNull(draft.businessUnitIds, []),
    regionIds: nonNull(draft.regionIds, []),
    departmentId: nonNull(draft.departmentId, ''),
    problem: nonNull(draft.problem, ''),
    desiredOutcome: nonNull(draft.desiredOutcome, ''),
    expectedBenefit: nonNull(draft.expectedBenefit, ''),
    privateFields: nonNull(draft.privateFields, []),
    functionId: draft.functionId as SubmitInput['functionId'],
    timingKind: (draft.timingKind ?? undefined) as SubmitInput['timingKind'],
    targetCycleId: nonNull(draft.targetCycleId, ''),
    targetDate: nonNull(draft.targetDate, ''),
    timingReason: nonNull(draft.timingReason, ''),
    details: {
      ...base.details,
      ...Object.fromEntries(
        Object.entries(draft.details ?? {}).filter(([, v]) => v !== null && v !== undefined),
      ),
      // A draft's half-filled impact row has no number yet: show an empty input (NaN), not 0.
      impacts: (draft.details?.impacts ?? []).map((m) => ({
        value: m.value ?? Number.NaN,
        unit: m.unit ?? '',
        period: m.period ?? '',
        assumption: m.assumption ?? '',
      })),
    },
  };
}

/**
 * What a draft save sends: every row as it is in the form, so server issues (details.teams.2.role) point
 * at the right row. The server skips rows left completely empty. An empty number input is NaN: sent as null.
 */
export function draftPayload(values: SubmitInput): DraftInput {
  const d = values.details ?? {};
  return {
    ...values,
    type: values.type ?? null,
    timingKind: values.timingKind ?? null,
    functionId: values.functionId === undefined ? null : values.functionId,
    details: {
      ...d,
      impacts: (d.impacts ?? []).map((m) => ({
        ...m,
        value: typeof m.value === 'number' && Number.isFinite(m.value) ? m.value : null,
      })),
    },
  };
}
