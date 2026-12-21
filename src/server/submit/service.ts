/**
 * Drafts and submission (BUILD_SPEC "Submit flow", status machine Draft -> Submitted).
 *   - A draft belongs to its author only; any subset of answers can be saved.
 *   - Submit validates every core rule (SubmitSchema, already applied by the route), checks that every
 *     picklist id is an active item of the right list, then in ONE transaction writes the answers, moves the
 *     request to Submitted, stores the immutable original snapshot (request_original) and a status event.
 * Picklist ids are checked on drafts too, so a draft can never point at another list's item.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import type { DraftPayload, SubmitPayload, DraftInput } from '../../lib/schema/submit';
import { NOT_SURE_LABEL, type RequestType, type TimingKind } from '../../lib/schema/request';
import { checkTransition } from '../requests/status';
import type { AuthUser } from '../auth/middleware';

export type Issue = { path: string; message: string };

export class SubmitError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly issues: Issue[] = [],
  ) {
    super(message);
    this.name = 'SubmitError';
  }
}

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
type Details = NonNullable<DraftPayload['details']>;

const blank = (v: string | null | undefined): string | null => {
  const t = v?.trim();
  return t ? t : null;
};
const uniq = (values: readonly string[] | null | undefined) => [...new Set(values ?? [])];
const asDate = (v: string | null | undefined) => (blank(v) ? new Date(`${blank(v)}T00:00:00Z`) : null);

// ------------------------------------------------------------------------------------------------
// Normalising answers into columns
// ------------------------------------------------------------------------------------------------

function coreColumns(p: DraftPayload) {
  const type = (p.type ?? null) as RequestType | null;
  const timingKind = (p.timingKind ?? null) as TimingKind | null;
  const needsExistingWork = type !== null && type !== 'new';
  return {
    title: blank(p.title),
    type,
    // Only scope changes and reprioritizations carry an existing-work reference.
    existingWorkRef: needsExistingWork ? blank(p.existingWorkRef) : null,
    existingWorkUnknown: needsExistingWork ? Boolean(p.existingWorkUnknown) : false,
    businessUnitIds: uniq(p.businessUnitIds),
    regionIds: uniq(p.regionIds),
    departmentId: blank(p.departmentId),
    problem: blank(p.problem),
    desiredOutcome: blank(p.desiredOutcome),
    expectedBenefit: blank(p.expectedBenefit),
    privateFields: uniq(p.privateFields),
    functionId: p.functionId ?? null,
    timingKind,
    // Quarter and date answers are kept only for the timing that uses them.
    targetCycleId: timingKind === 'quarter' ? blank(p.targetCycleId) : null,
    targetDate: timingKind === 'date' ? asDate(p.targetDate) : null,
    timingReason: timingKind === 'quarter' || timingKind === 'date' ? blank(p.timingReason) : null,
  };
}

function detailColumns(d: Details | undefined) {
  return {
    currentState: blank(d?.currentState),
    inScope: blank(d?.inScope),
    outOfScope: blank(d?.outOfScope),
    riskIfNotDone: blank(d?.riskIfNotDone),
    implRisks: blank(d?.implRisks),
    systemIds: uniq(d?.systemIds),
    tmoItemId: blank(d?.tmoItemId),
    tmoOther: blank(d?.tmoOther),
    sponsorEmail: blank(d?.sponsorEmail)?.toLowerCase() ?? null,
    workstreamLeadEmail: blank(d?.workstreamLeadEmail)?.toLowerCase() ?? null,
    showstopperCategoryId: blank(d?.showstopperCategoryId),
    showstopperJustification: blank(d?.showstopperCategoryId) ? blank(d?.showstopperJustification) : null,
  };
}

// ------------------------------------------------------------------------------------------------
// Picklist checks
// ------------------------------------------------------------------------------------------------

/** Every id must be an ACTIVE item of the right list; quarter must be an open planning cycle. */
export async function checkReferences(db: Db, p: DraftPayload): Promise<Issue[]> {
  const core = coreColumns(p);
  const details = detailColumns(p.details);
  const wanted: Array<{ path: string; list: string; id: string }> = [
    ...core.businessUnitIds.map((id, i) => ({ path: `businessUnitIds.${i}`, list: 'business_unit', id })),
    ...core.regionIds.map((id, i) => ({ path: `regionIds.${i}`, list: 'region', id })),
    ...(core.departmentId ? [{ path: 'departmentId', list: 'department', id: core.departmentId }] : []),
    ...(core.functionId ? [{ path: 'functionId', list: 'function', id: core.functionId }] : []),
    ...details.systemIds.map((id, i) => ({ path: `details.systemIds.${i}`, list: 'system', id })),
    ...(details.tmoItemId ? [{ path: 'details.tmoItemId', list: 'tmo', id: details.tmoItemId }] : []),
    ...(details.showstopperCategoryId
      ? [
          {
            path: 'details.showstopperCategoryId',
            list: 'showstopper_category',
            id: details.showstopperCategoryId,
          },
        ]
      : []),
  ];
  const teamRoles = uniq((p.details?.teams ?? []).map((t) => t.role.trim()));
  const units = uniq((p.details?.impacts ?? []).map((i) => i.unit.trim()));

  const [items, labelled, cycle] = await Promise.all([
    wanted.length
      ? db.picklistItem.findMany({
          where: { id: { in: uniq(wanted.map((w) => w.id)) }, isActive: true },
          select: { id: true, list: true },
        })
      : [],
    teamRoles.length || units.length
      ? db.picklistItem.findMany({
          where: {
            isActive: true,
            OR: [
              { list: 'team_role', label: { in: teamRoles } },
              { list: 'impact_unit', label: { in: units } },
            ],
          },
          select: { list: true, label: true },
        })
      : [],
    core.targetCycleId
      ? db.planningCycle.findFirst({ where: { id: core.targetCycleId, isOpen: true }, select: { id: true } })
      : null,
  ]);

  const listOf = new Map(items.map((i) => [i.id, i.list]));
  const issues: Issue[] = wanted
    .filter((w) => listOf.get(w.id) !== w.list)
    .map((w) => ({ path: w.path, message: 'This option is no longer available. Choose another.' }));
  const has = (list: string, label: string) => labelled.some((l) => l.list === list && l.label === label);
  (p.details?.teams ?? []).forEach((t, i) => {
    // Blank cells are fine in a draft; the submit schema requires them.
    if (t.role.trim() && !has('team_role', t.role.trim())) {
      issues.push({ path: `details.teams.${i}.role`, message: 'Choose a role from the list.' });
    }
  });
  (p.details?.impacts ?? []).forEach((m, i) => {
    if (m.unit.trim() && !has('impact_unit', m.unit.trim())) {
      issues.push({ path: `details.impacts.${i}.unit`, message: 'Choose a unit from the list.' });
    }
  });
  if (core.targetCycleId && !cycle) {
    issues.push({ path: 'targetCycleId', message: 'This quarter is no longer open. Choose another.' });
  }
  return issues;
}

// ------------------------------------------------------------------------------------------------
// Writes
// ------------------------------------------------------------------------------------------------

async function writeAnswers(tx: Tx, requestId: string, p: DraftPayload) {
  const details = detailColumns(p.details);
  await tx.request.update({ where: { id: requestId }, data: coreColumns(p) });
  await tx.requestDetails.upsert({
    where: { requestId },
    create: { requestId, ...details },
    update: details,
  });
  // Row sections are replaced as a whole: the form always sends the full list.
  await tx.requestTeam.deleteMany({ where: { requestId } });
  await tx.requestMetric.deleteMany({ where: { requestId } });
  await tx.requestImpact.deleteMany({ where: { requestId } });
  // Rows left completely empty are not stored (a submit never has them: its rows are complete).
  const teams = (p.details?.teams ?? []).filter((t) => t.team.trim() || t.role.trim());
  const metrics = (p.details?.metrics ?? []).filter(
    (m) => m.metric.trim() || blank(m.baseline) || blank(m.target) || asDate(m.targetDate),
  );
  const impacts = (p.details?.impacts ?? []).filter(
    (m) =>
      (m.value !== null && m.value !== undefined) || m.unit.trim() || blank(m.period) || blank(m.assumption),
  );
  if (teams.length) {
    await tx.requestTeam.createMany({
      data: teams.map((t) => ({
        requestId,
        team: t.team.trim(),
        role: t.role.trim(),
        informed: t.informed,
      })),
    });
  }
  if (metrics.length) {
    await tx.requestMetric.createMany({
      data: metrics.map((m) => ({
        requestId,
        metric: m.metric.trim(),
        baseline: blank(m.baseline),
        target: blank(m.target),
        targetDate: asDate(m.targetDate),
      })),
    });
  }
  if (impacts.length) {
    await tx.requestImpact.createMany({
      data: impacts.map((m) => ({
        requestId,
        value: m.value === null || m.value === undefined ? null : new Prisma.Decimal(m.value),
        unit: m.unit.trim(),
        period: blank(m.period),
        assumption: blank(m.assumption),
      })),
    });
  }
}

/** Locks the caller's own, non-deleted draft. Anything else is 404 (or 409 once submitted). */
async function lockOwnDraft(tx: Tx, refCode: string, user: AuthUser): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ id: string; status: string; requester_id: string }>>`
    SELECT id, status::text AS status, requester_id FROM requests
    WHERE ref_code = ${refCode} AND deleted_at IS NULL
    FOR UPDATE`;
  const row = rows[0];
  if (!row || row.requester_id !== user.id) throw new SubmitError(404, 'Draft not found');
  if (row.status !== 'draft') throw new SubmitError(409, 'This request has already been submitted.');
  return row.id;
}

async function assertReferences(db: Db, p: DraftPayload) {
  const issues = await checkReferences(db, p);
  if (issues.length) throw new SubmitError(400, 'Some answers need another look.', issues);
}

export async function createDraft(prisma: PrismaClient, user: AuthUser, p: DraftPayload): Promise<string> {
  await assertReferences(prisma, p);
  return prisma.$transaction(async (tx) => {
    const created = await tx.request.create({
      data: { requesterId: user.id, status: 'draft', source: 'portal' },
      select: { id: true, refCode: true },
    });
    await writeAnswers(tx, created.id, p);
    return created.refCode;
  });
}

export async function updateDraft(prisma: PrismaClient, user: AuthUser, refCode: string, p: DraftPayload) {
  await assertReferences(prisma, p);
  await prisma.$transaction(async (tx) => {
    const id = await lockOwnDraft(tx, refCode, user);
    await writeAnswers(tx, id, p);
  });
}

export async function discardDraft(prisma: PrismaClient, user: AuthUser, refCode: string) {
  await prisma.$transaction(async (tx) => {
    const id = await lockOwnDraft(tx, refCode, user);
    await tx.request.update({ where: { id }, data: { deletedAt: new Date() } });
  });
}

/** Submit a new request (no draft yet) or the caller's own draft (refCode). Returns the ref code. */
export async function submitRequest(
  prisma: PrismaClient,
  user: AuthUser,
  p: SubmitPayload,
  refCode: string | null,
): Promise<string> {
  await assertReferences(prisma, p);
  return prisma.$transaction(async (tx) => {
    let id: string;
    let ref: string;
    if (refCode) {
      id = await lockOwnDraft(tx, refCode, user);
      ref = refCode;
    } else {
      const created = await tx.request.create({
        data: { requesterId: user.id, status: 'draft', source: 'portal' },
        select: { id: true, refCode: true },
      });
      id = created.id;
      ref = created.refCode;
    }

    const transition = checkTransition(
      { status: 'draft', functionId: p.functionId ?? null, confirmedFunctionId: null, isPublished: false },
      'submitted',
      { role: user.role, isRequester: true, userId: user.id },
      {},
    );
    if (!transition.ok) throw new SubmitError(409, transition.error);

    await writeAnswers(tx, id, p);
    const submittedAt = new Date();
    await tx.request.update({ where: { id }, data: { status: 'submitted', submittedAt } });
    await tx.requestOriginal.create({
      data: { requestId: id, submittedAt, answers: await snapshot(tx, p) },
    });
    await tx.statusEvent.create({
      data: { requestId: id, fromStatus: 'draft', toStatus: 'submitted', actorId: user.id },
    });
    return ref;
  });
}

// ------------------------------------------------------------------------------------------------
// Original snapshot (immutable; shown in the drawer's Original answers tab in phase 5)
// ------------------------------------------------------------------------------------------------

async function snapshot(tx: Tx, p: SubmitPayload): Promise<Prisma.InputJsonValue> {
  const core = coreColumns(p);
  const details = detailColumns(p.details);
  const ids = uniq([
    ...core.businessUnitIds,
    ...core.regionIds,
    ...details.systemIds,
    ...[core.functionId, core.departmentId, details.tmoItemId, details.showstopperCategoryId].filter(
      (x): x is string => !!x,
    ),
  ]);
  const [items, cycle] = await Promise.all([
    tx.picklistItem.findMany({ where: { id: { in: ids } }, select: { id: true, label: true } }),
    core.targetCycleId
      ? tx.planningCycle.findUnique({ where: { id: core.targetCycleId }, select: { label: true } })
      : null,
  ]);
  const label = (id: string | null) => (id ? (items.find((i) => i.id === id)?.label ?? null) : null);
  const labels = (list: string[]) => list.map((id) => label(id));
  return {
    schema_version: 2,
    title: core.title,
    type: core.type,
    existing_work_ref: core.existingWorkRef,
    existing_work_unknown: core.existingWorkUnknown,
    business_units: labels(core.businessUnitIds),
    business_unit_ids: core.businessUnitIds,
    regions: labels(core.regionIds),
    region_ids: core.regionIds,
    department: label(core.departmentId),
    department_id: core.departmentId,
    problem: core.problem,
    desired_outcome: core.desiredOutcome,
    expected_benefit: core.expectedBenefit,
    private_fields: core.privateFields,
    function: core.functionId ? label(core.functionId) : NOT_SURE_LABEL,
    function_id: core.functionId,
    timing_kind: core.timingKind,
    target_cycle: cycle?.label ?? null,
    target_cycle_id: core.targetCycleId,
    target_date: core.targetDate?.toISOString().slice(0, 10) ?? null,
    timing_reason: core.timingReason,
    details: {
      current_state: details.currentState,
      in_scope: details.inScope,
      out_of_scope: details.outOfScope,
      risk_if_not_done: details.riskIfNotDone,
      impl_risks: details.implRisks,
      systems: labels(details.systemIds),
      system_ids: details.systemIds,
      tmo: label(details.tmoItemId),
      tmo_item_id: details.tmoItemId,
      tmo_other: details.tmoOther,
      sponsor_email: details.sponsorEmail,
      workstream_lead_email: details.workstreamLeadEmail,
      showstopper_category: label(details.showstopperCategoryId),
      showstopper_category_id: details.showstopperCategoryId,
      showstopper_justification: details.showstopperJustification,
      teams: (p.details.teams ?? []).map((t) => ({
        team: t.team.trim(),
        role: t.role.trim(),
        informed: t.informed,
      })),
      metrics: (p.details.metrics ?? []).map((m) => ({
        metric: m.metric.trim(),
        baseline: blank(m.baseline),
        target: blank(m.target),
        target_date: blank(m.targetDate),
      })),
      impacts: (p.details.impacts ?? []).map((m) => ({
        value: m.value,
        unit: m.unit.trim(),
        period: blank(m.period),
        assumption: blank(m.assumption),
      })),
    },
  };
}

// ------------------------------------------------------------------------------------------------
// Reading a draft back into the form
// ------------------------------------------------------------------------------------------------

export async function loadOwnDraft(
  prisma: PrismaClient,
  user: AuthUser,
  refCode: string,
): Promise<DraftInput> {
  const r = await prisma.request.findFirst({
    where: { refCode, requesterId: user.id, status: 'draft', deletedAt: null },
    include: { details: true, teams: true, metrics: true, impacts: true },
  });
  if (!r) throw new SubmitError(404, 'Draft not found');
  const d = r.details;
  return {
    title: r.title ?? '',
    type: r.type,
    existingWorkRef: r.existingWorkRef ?? '',
    existingWorkUnknown: r.existingWorkUnknown,
    businessUnitIds: r.businessUnitIds,
    regionIds: r.regionIds,
    departmentId: r.departmentId ?? '',
    problem: r.problem ?? '',
    desiredOutcome: r.desiredOutcome ?? '',
    expectedBenefit: r.expectedBenefit ?? '',
    privateFields: r.privateFields as DraftInput['privateFields'],
    // A draft stores "no Function" and "Not sure" the same way (null), so the choice is asked again.
    functionId: r.functionId ?? undefined,
    timingKind: r.timingKind,
    targetCycleId: r.targetCycleId ?? '',
    targetDate: r.targetDate?.toISOString().slice(0, 10) ?? '',
    timingReason: r.timingReason ?? '',
    details: {
      currentState: d?.currentState ?? '',
      inScope: d?.inScope ?? '',
      outOfScope: d?.outOfScope ?? '',
      riskIfNotDone: d?.riskIfNotDone ?? '',
      implRisks: d?.implRisks ?? '',
      systemIds: d?.systemIds ?? [],
      tmoItemId: d?.tmoItemId ?? '',
      tmoOther: d?.tmoOther ?? '',
      sponsorEmail: d?.sponsorEmail ?? '',
      workstreamLeadEmail: d?.workstreamLeadEmail ?? '',
      showstopperCategoryId: d?.showstopperCategoryId ?? '',
      showstopperJustification: d?.showstopperJustification ?? '',
      teams: r.teams.map((t) => ({ team: t.team, role: t.role, informed: t.informed })),
      metrics: r.metrics.map((m) => ({
        metric: m.metric,
        baseline: m.baseline ?? '',
        target: m.target ?? '',
        targetDate: m.targetDate?.toISOString().slice(0, 10) ?? '',
      })),
      impacts: r.impacts.map((m) => ({
        value: m.value === null ? null : Number(m.value),
        unit: m.unit,
        period: m.period ?? '',
        assumption: m.assumption ?? '',
      })),
    },
  };
}
