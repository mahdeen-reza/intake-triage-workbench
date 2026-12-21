/**
 * PM triage workbench (BUILD_SPEC "PM detail drawer", "Request lifecycle"). PMs decide everything here:
 * status, Function, publishing, duplicates. Every action runs in one transaction that locks the request row
 * and compares the version the PM saw (updatedAt), so two PMs never silently overwrite each other.
 * Every status change writes status_events; every PM edit writes field_changes; original answers
 * (request_original) are never touched.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import type { PmCard, RequestStatus } from '../../lib/schema/request';
import {
  CLAIMABLE,
  CLOSED_STATUSES,
  NOT_WAITING_STATUSES,
  STALE_VERSION_MESSAGE,
  pmMoves,
  type ActivityItem,
  type EditBodySchema,
  type FieldEdit,
  type PublishBodySchema,
  type RelatedItem,
  type RelationBodySchema,
  type RequestPick,
  type TransitionBodySchema,
  type TriageDetail,
  type TriageList,
  type TriageOptions,
  type TriageQuery,
} from '../../lib/schema/triage';
import type { z } from 'zod';
import type { AuthUser } from '../auth/middleware';
import { canPublish, checkTransition, type TransitionInput } from '../requests/status';
import { gapWhere } from '../requests/gaps';
import { loadLookups, type Lookups } from '../requests/lookups';
import { pmCardSelect, toPmCard } from '../requests/projections';
import { searchRequestIds } from '../search/ideas';
import { loadAiPanel } from '../ai/panel';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export class TriageError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'TriageError';
  }
}

const bad = (message: string) => new TriageError(400, message);
const notFound = () => new TriageError(404, 'Request not found');

/** Requests a PM can see: everything submitted, never drafts or deleted rows. */
const visibleWhere = { deletedAt: null, status: { not: 'draft' } } satisfies Prisma.RequestWhereInput;
const WORKBENCH_SEARCH_LIMIT = 500;
const PICK_LIMIT = 10;

// ------------------------------------------------------------------------------------------------
// List
// ------------------------------------------------------------------------------------------------

export async function listTriage(
  prisma: PrismaClient,
  query: TriageQuery,
  viewer: AuthUser,
  aiEnabled = false,
): Promise<TriageList> {
  const and: Prisma.RequestWhereInput[] = [visibleWhere];
  const { view } = query;
  if (view === 'untitled') and.push({ title: null });
  if (view === 'needs_review') and.push({ source: 'legacy', legacyReviewedAt: null });
  // Closed columns (rejected, duplicate, archived) only when asked for, or in the review views.
  const showClosed = query.closed === 'true' || view !== 'all' || query.status !== undefined;
  if (!showClosed) and.push({ status: { notIn: [...CLOSED_STATUSES] } });
  if (query.status) and.push({ status: query.status });
  if (query.queue === 'mine') and.push({ assignedPmId: viewer.id });
  if (query.type) and.push({ type: query.type });
  if (query.timing) and.push({ timingKind: query.timing });
  if (query.functionId === 'not_sure') and.push({ functionId: null, confirmedFunctionId: null });
  else if (query.functionId) {
    // The Function on the card: the PM-confirmed one, else the submitter's.
    and.push({
      OR: [
        { confirmedFunctionId: query.functionId },
        { confirmedFunctionId: null, functionId: query.functionId },
      ],
    });
  }
  if (query.gap) {
    // Dashboard drill-down: requests still waiting on someone that have this gap (an explicit status wins).
    and.push(gapWhere(query.gap));
    if (!query.status) and.push({ status: { notIn: [...NOT_WAITING_STATUSES] } });
  }
  if (query.from || query.to) {
    and.push({
      submittedAt: {
        ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
        ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
      },
    });
  }
  if (query.businessUnitId) and.push({ businessUnitIds: { has: query.businessUnitId } });
  if (query.regionId) and.push({ regionIds: { has: query.regionId } });
  if (query.q) {
    const ids = await searchRequestIds(prisma, query.q, WORKBENCH_SEARCH_LIMIT);
    and.push({ id: { in: ids } });
  }

  const newest: Prisma.RequestOrderByWithRelationInput[] = [
    { submittedAt: { sort: 'desc', nulls: 'last' } },
    { createdAt: 'desc' },
  ];
  const orderBy =
    query.sort === 'oldest'
      ? [{ submittedAt: { sort: 'asc', nulls: 'last' } } as const, { createdAt: 'asc' } as const]
      : query.sort === 'votes'
        ? [{ voteCount: 'desc' } as const, ...newest]
        : newest;

  const [rows, lookups] = await Promise.all([
    prisma.request.findMany({ where: { AND: and }, select: pmCardSelect, orderBy }),
    loadLookups(prisma),
  ]);
  let cards = rows.map((r) => toPmCard(r, lookups, viewer.id));
  if (view === 'needs_review') cards = cards.filter((c) => c.needsReview);
  if (aiEnabled) await addAiGapCounts(prisma, cards);
  // Showstoppers are pinned to the top of every column (stable sort keeps the chosen order within each group).
  cards.sort((a, b) => Number(b.showstopper !== null) - Number(a.showstopper !== null));
  return { view, total: cards.length, cards };
}

/** AI-flagged unclear details per card, read in one query for the whole board. Cards stay usable without them. */
async function addAiGapCounts(prisma: PrismaClient, cards: PmCard[]) {
  if (cards.length === 0) return;
  const rows = await prisma.aiInsight.findMany({
    where: { kind: 'gaps', requestId: { in: cards.map((c) => c.id) } },
    select: { requestId: true, payload: true },
  });
  const counts = new Map(
    rows.map((r) => {
      const p = r.payload as { status?: string; data?: { gaps?: unknown[] } } | null;
      return [r.requestId, p?.status === 'ok' ? (p.data?.gaps?.length ?? 0) : 0] as const;
    }),
  );
  for (const card of cards) card.aiGaps = counts.get(card.id) ?? 0;
}

export async function pickRequests(prisma: PrismaClient, q: string): Promise<RequestPick[]> {
  const ids = await searchRequestIds(prisma, q, PICK_LIMIT);
  if (!ids.length) return [];
  const rows = await prisma.request.findMany({
    where: { id: { in: ids } },
    select: { id: true, refCode: true, title: true, status: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids
    .map((id) => byId.get(id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .map((r) => ({ refCode: r.refCode, title: r.title, status: r.status as RequestStatus }));
}

export async function loadTriageOptions(prisma: PrismaClient): Promise<TriageOptions> {
  const [items, cycles] = await Promise.all([
    prisma.picklistItem.findMany({
      where: { isActive: true, list: { in: ['function', 'business_unit', 'region', 'reject_reason'] } },
      select: { id: true, list: true, label: true, description: true },
      orderBy: [{ sort: 'asc' }, { label: 'asc' }],
    }),
    prisma.planningCycle.findMany({
      select: { id: true, label: true, isOpen: true },
      orderBy: { quarterStart: 'asc' },
    }),
  ]);
  const of = (list: string) =>
    items
      .filter((i) => i.list === list)
      .map((i) => ({ id: i.id, label: i.label, description: i.description }));
  return {
    functions: of('function'),
    businessUnits: of('business_unit').map(({ id, label }) => ({ id, label })),
    regions: of('region').map(({ id, label }) => ({ id, label })),
    rejectReasons: of('reject_reason').map(({ id, label }) => ({ id, label })),
    cycles,
  };
}

// ------------------------------------------------------------------------------------------------
// Detail
// ------------------------------------------------------------------------------------------------

const detailSelect = {
  id: true,
  requesterId: true,
  existingWorkRef: true,
  existingWorkUnknown: true,
  businessUnitIds: true,
  regionIds: true,
  departmentId: true,
  problem: true,
  desiredOutcome: true,
  expectedBenefit: true,
  privateFields: true,
  functionId: true,
  confirmedFunctionId: true,
  timingReason: true,
  publicSummary: true,
  isPublished: true,
  publishedAt: true,
  plannedCycleId: true,
  ticketKeys: true,
  decisionReason: true,
  publicReason: true,
  releasedOn: true,
  legacyId: true,
  legacyPayload: true,
  legacyReviewedAt: true,
  source: true,
  status: true,
  assignedPm: { select: { name: true, email: true } },
  duplicateOf: { select: { refCode: true, title: true } },
  original: { select: { answers: true, submittedAt: true } },
  details: true,
  teams: { select: { team: true, role: true, informed: true }, orderBy: { id: 'asc' } },
  metrics: {
    select: { metric: true, baseline: true, target: true, targetDate: true },
    orderBy: { id: 'asc' },
  },
  impacts: { select: { value: true, unit: true, period: true, assumption: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.RequestSelect;

const personName = (u: { name: string | null; email: string } | null) => (u ? (u.name ?? u.email) : null);

/** field_changes values are JSON; show them as text beside the original answer. */
export function displayValue(value: Prisma.JsonValue | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.length ? value : null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    const parts = value.map((v) => displayValue(v)).filter((v): v is string => v !== null);
    return parts.length ? parts.join(', ') : null;
  }
  return JSON.stringify(value);
}

export async function loadTriageDetail(
  db: Db,
  id: string,
  viewer: AuthUser,
  aiEnabled = false,
  disabledAiKinds: readonly string[] = [],
): Promise<TriageDetail | null> {
  const [cardRow, row, lookups, statusEvents, fieldChanges, comments, relations] = await Promise.all([
    db.request.findFirst({ where: { id, ...visibleWhere }, select: pmCardSelect }),
    db.request.findFirst({ where: { id, ...visibleWhere }, select: detailSelect }),
    loadLookups(db),
    db.statusEvent.findMany({
      where: { requestId: id },
      select: {
        createdAt: true,
        fromStatus: true,
        toStatus: true,
        reason: true,
        actor: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.fieldChange.findMany({
      where: { requestId: id },
      select: {
        createdAt: true,
        field: true,
        oldValue: true,
        newValue: true,
        actor: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.comment.findMany({
      where: { requestId: id },
      select: {
        createdAt: true,
        body: true,
        visibility: true,
        authorId: true,
        author: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.requestRelation.findMany({
      where: {
        OR: [
          { requestId: id, related: visibleWhere },
          { relatedId: id, request: visibleWhere },
        ],
      },
      select: {
        requestId: true,
        method: true,
        reason: true,
        status: true,
        createdAt: true,
        decidedBy: { select: { name: true, email: true } },
        request: { select: { refCode: true, title: true, status: true } },
        related: { select: { refCode: true, title: true, status: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  if (!cardRow || !row) return null;
  const ai = await loadAiPanel(
    db,
    id,
    aiEnabled,
    row.functionId === null && row.confirmedFunctionId === null,
    disabledAiKinds,
  );

  const card = toPmCard(cardRow, lookups, viewer.id);
  const d = row.details;

  const edits: Record<string, FieldEdit[]> = {};
  for (const c of fieldChanges) {
    (edits[c.field] ??= []).push({
      at: c.createdAt.toISOString(),
      actor: personName(c.actor),
      from: displayValue(c.oldValue),
      to: displayValue(c.newValue),
    });
  }

  const activity: ActivityItem[] = [
    ...statusEvents.map((e): ActivityItem => ({
      kind: 'status',
      at: e.createdAt.toISOString(),
      actor: personName(e.actor),
      from: e.fromStatus as RequestStatus | null,
      to: e.toStatus as RequestStatus,
      reason: e.reason,
    })),
    ...fieldChanges.map((c): ActivityItem => ({
      kind: 'edit',
      at: c.createdAt.toISOString(),
      actor: personName(c.actor),
      field: c.field,
      from: displayValue(c.oldValue),
      to: displayValue(c.newValue),
    })),
    ...comments.map((c): ActivityItem => ({
      kind: 'comment',
      at: c.createdAt.toISOString(),
      actor: personName(c.author),
      body: c.body,
      visibility: c.visibility,
      byRequester: c.authorId === row.requesterId,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const openQuestion =
    row.status === 'needs_info'
      ? ([...comments].reverse().find((c) => c.visibility === 'requester' && c.authorId !== row.requesterId)
          ?.body ?? null)
      : null;

  const related: RelatedItem[] = relations.map((r) => {
    const other = r.requestId === id ? r.related : r.request;
    return {
      refCode: other.refCode,
      title: other.title,
      status: other.status as RequestStatus,
      method: r.method,
      reason: r.reason,
      relation: r.status,
      decidedBy: personName(r.decidedBy),
    };
  });

  return {
    card,
    version: card.version,
    moves: pmMoves(card.status),
    answers: {
      title: card.title,
      type: card.type,
      existingWorkRef: row.existingWorkRef,
      existingWorkUnknown: row.existingWorkUnknown,
      businessUnits: lookups.labels(row.businessUnitIds),
      businessUnitIds: row.businessUnitIds,
      regions: lookups.labels(row.regionIds),
      regionIds: row.regionIds,
      department: lookups.label(row.departmentId),
      problem: row.problem,
      desiredOutcome: row.desiredOutcome,
      expectedBenefit: row.expectedBenefit,
      privateFields: row.privateFields,
      submittedFunction: lookups.functionLabel(row.functionId, null),
      timing: card.timing,
      timingReason: row.timingReason,
      details: d
        ? {
            currentState: d.currentState,
            inScope: d.inScope,
            outOfScope: d.outOfScope,
            riskIfNotDone: d.riskIfNotDone,
            implRisks: d.implRisks,
            systems: lookups.labels(d.systemIds),
            tmo: lookups.label(d.tmoItemId),
            tmoOther: d.tmoOther,
            sponsorEmail: d.sponsorEmail,
            workstreamLeadEmail: d.workstreamLeadEmail,
            showstopper: lookups.label(d.showstopperCategoryId),
            showstopperJustification: d.showstopperJustification,
            teams: row.teams,
            metrics: row.metrics.map((m) => ({
              ...m,
              targetDate: m.targetDate ? m.targetDate.toISOString().slice(0, 10) : null,
            })),
            impacts: row.impacts.map((i) => ({ ...i, value: i.value === null ? null : Number(i.value) })),
          }
        : null,
    },
    original: row.original
      ? {
          submittedAt: row.original.submittedAt.toISOString(),
          answers: (row.original.answers ?? {}) as Record<string, unknown>,
        }
      : null,
    legacy: row.source === 'legacy' ? { legacyId: row.legacyId, payload: row.legacyPayload } : null,
    edits,
    pm: {
      publicSummary: row.publicSummary,
      isPublished: row.isPublished,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      ticketKeys: row.ticketKeys,
      plannedCycleId: row.plannedCycleId,
      plannedQuarter: lookups.cycleLabel(row.plannedCycleId),
      assignedPm: personName(row.assignedPm),
      decisionReason: row.decisionReason,
      publicReason: row.publicReason,
      releasedOn: row.releasedOn?.toISOString().slice(0, 10) ?? null,
      duplicateOf: row.duplicateOf,
      confirmedFunctionId: row.confirmedFunctionId,
      confirmedFunction: lookups.label(row.confirmedFunctionId),
      legacyReviewedAt: row.legacyReviewedAt?.toISOString() ?? null,
      openQuestion,
    },
    related,
    ai,
    activity,
  };
}

export async function findVisibleId(prisma: PrismaClient, ref: string): Promise<string | null> {
  const row = await prisma.request.findFirst({
    where: { refCode: ref, ...visibleWhere },
    select: { id: true },
  });
  return row?.id ?? null;
}

// ------------------------------------------------------------------------------------------------
// Locking and change log
// ------------------------------------------------------------------------------------------------

const lockedSelect = {
  id: true,
  refCode: true,
  requesterId: true,
  status: true,
  source: true,
  title: true,
  functionId: true,
  confirmedFunctionId: true,
  businessUnitIds: true,
  regionIds: true,
  isPublished: true,
  publicSummary: true,
  publicReason: true,
  releasedOn: true,
  ticketKeys: true,
  plannedCycleId: true,
  duplicateOfId: true,
  assignedPmId: true,
  legacyReviewedAt: true,
} satisfies Prisma.RequestSelect;
type Locked = Prisma.RequestGetPayload<{ select: typeof lockedSelect }> & { status: RequestStatus };

type Ctx = { tx: Tx; row: Locked; actor: AuthUser; lookups: Lookups };

/**
 * Runs `fn` with the request row locked (SELECT ... FOR UPDATE). A version that no longer matches means
 * someone else changed the request since this PM loaded it: 409, nothing written.
 */
async function withLockedRequest(
  prisma: PrismaClient,
  ref: string,
  version: string,
  actor: AuthUser,
  fn: (ctx: Ctx) => Promise<void>,
): Promise<string> {
  try {
    return await lockedTransaction(prisma, ref, version, actor, fn);
  } catch (err) {
    // Two PMs acting on the same pair of requests at once (e.g. each marking the other a duplicate):
    // Postgres aborts one transaction. That PM sees the usual "changed since you opened it" message.
    if (isWriteConflict(err)) throw new TriageError(409, STALE_VERSION_MESSAGE);
    throw err;
  }
}

function isWriteConflict(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (err.code === 'P2034') return true;
  const dbCode = (err.meta as { code?: unknown } | undefined)?.code;
  return dbCode === '40P01' || dbCode === '40001' || /deadlock detected/i.test(err.message);
}

async function lockedTransaction(
  prisma: PrismaClient,
  ref: string,
  version: string,
  actor: AuthUser,
  fn: (ctx: Ctx) => Promise<void>,
): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string; updated_at: Date }>>(Prisma.sql`
      SELECT id, updated_at FROM requests
      WHERE ref_code = ${ref} AND deleted_at IS NULL AND status <> 'draft'
      FOR UPDATE
    `);
    const hit = locked[0];
    if (!hit) throw notFound();
    if (hit.updated_at.toISOString() !== version) throw new TriageError(409, STALE_VERSION_MESSAGE);
    const row = (await tx.request.findUniqueOrThrow({
      where: { id: hit.id },
      select: lockedSelect,
    })) as Locked;
    await fn({ tx, row, actor, lookups: await loadLookups(tx) });
    return hit.id;
  });
}

const json = (value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull =>
  value === null || value === undefined ? Prisma.DbNull : (value as Prisma.InputJsonValue);

async function logChange(ctx: Ctx, field: string, oldValue: unknown, newValue: unknown) {
  await ctx.tx.fieldChange.create({
    data: {
      requestId: ctx.row.id,
      field,
      oldValue: json(oldValue),
      newValue: json(newValue),
      actorId: ctx.actor.id,
    },
  });
}

async function picklistItem(tx: Tx, list: string, id: string, allowInactive: readonly string[] = []) {
  const item = await tx.picklistItem.findUnique({
    where: { id },
    select: { list: true, label: true, isActive: true },
  });
  if (!item || item.list !== list || (!item.isActive && !allowInactive.includes(id))) return null;
  return item;
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

const isoDate = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

const uniq = <T>(xs: readonly T[]) => [...new Set(xs)];

/** Archived = legacy previous cycles, read-only. */
function assertEditable(row: Locked) {
  if (row.status === 'archived') throw bad('Archived requests are read-only.');
}

// ------------------------------------------------------------------------------------------------
// Status moves
// ------------------------------------------------------------------------------------------------

type TransitionBody = z.output<typeof TransitionBodySchema>;

/**
 * Locks the OTHER request of a pair (the original of a duplicate, or a related request), so two PMs deciding
 * on the same pair from opposite sides are serialised; reads after the lock see the latest committed state.
 */
async function lockOther(tx: Tx, ref: string) {
  const rows = await tx.$queryRaw<
    Array<{ id: string; ref_code: string; status: RequestStatus; duplicate_of_id: string | null }>
  >(Prisma.sql`
    SELECT id, ref_code, status, duplicate_of_id FROM requests
    WHERE ref_code = ${ref} AND deleted_at IS NULL AND status <> 'draft'
    FOR UPDATE
  `);
  const hit = rows[0];
  return hit
    ? { id: hit.id, refCode: hit.ref_code, status: hit.status, duplicateOfId: hit.duplicate_of_id }
    : null;
}

async function resolveOriginal(ctx: Ctx, ref: string | undefined) {
  if (!ref) throw bad('Choose the original request.');
  const original = await lockOther(ctx.tx, ref);
  if (!original) throw bad(`${ref} was not found.`);
  if (original.id === ctx.row.id) throw bad('A request cannot be a duplicate of itself.');
  if (original.status === 'duplicate') {
    throw bad(`${original.refCode} is itself a duplicate. Link to the request it duplicates instead.`);
  }
  const pointingHere = await ctx.tx.request.count({
    where: { duplicateOfId: ctx.row.id, status: 'duplicate' },
  });
  if (pointingHere > 0) {
    throw bad('Other requests are marked as duplicates of this one. Link them to the new original first.');
  }
  return original;
}

/** Find the relation between two requests in either direction and set its decision, or create it. */
async function decideRelation(
  ctx: Ctx,
  otherId: string,
  status: 'confirmed_duplicate' | 'confirmed_related' | 'dismissed',
) {
  const { tx, row, actor } = ctx;
  const decision = { status, decidedById: actor.id, decidedAt: new Date() };
  // A pair can be stored in either direction (and, from older imports, in both): decide them all.
  const updated = await tx.requestRelation.updateMany({ where: pairWhere(row.id, otherId), data: decision });
  if (updated.count === 0) {
    await tx.requestRelation.create({
      data: { requestId: row.id, relatedId: otherId, method: 'search', ...decision },
    });
  }
  // A match decision changes what both requests show, so both versions move on: a PM holding the old view
  // gets 409 instead of silently replacing this decision.
  await tx.request.updateMany({ where: { id: { in: [row.id, otherId] } }, data: { updatedAt: new Date() } });
}

const pairWhere = (a: string, b: string): Prisma.RequestRelationWhereInput => ({
  OR: [
    { requestId: a, relatedId: b },
    { requestId: b, relatedId: a },
  ],
});

async function applyTransition(ctx: Ctx, body: TransitionBody) {
  const { tx, row, actor, lookups } = ctx;
  assertEditable(row);
  if (body.to === row.status) throw bad('The request is already in that column.');

  const input: TransitionInput = {};
  let statusReason: string | null = null;
  let original: { id: string; refCode: string } | null = null;

  switch (body.to) {
    case 'needs_info':
      input.question = body.question;
      break;
    case 'approved':
      if (body.confirmedFunctionId) {
        if (!(await picklistItem(tx, 'function', body.confirmedFunctionId)))
          throw bad('Choose a Function from the list.');
        input.confirmedFunctionId = body.confirmedFunctionId;
      }
      break;
    case 'rejected':
    case 'cancelled': {
      const label = body.reasonId
        ? (await picklistItem(tx, 'reject_reason', body.reasonId))?.label
        : undefined;
      if (body.reasonId && !label) throw bad('Choose a reason from the list.');
      const text = body.reasonText?.trim() || undefined;
      if (body.to === 'rejected') {
        if (!label) throw bad('Choose a reason for rejecting.');
        if (label === 'Other' && !text) throw bad('Explain the reason; the requester sees this.');
        input.reason = text ? `${label}: ${text}` : label;
      } else {
        if (!text) throw bad('Explain why it is cancelled; the requester sees this.');
        input.reason = label ? `${label}. ${text}` : text;
      }
      if (row.isPublished) input.publicReason = body.publicReason;
      statusReason = input.reason;
      break;
    }
    case 'duplicate':
      original = await resolveOriginal(ctx, body.duplicateOfRef);
      input.duplicateOfId = original.id;
      statusReason = `Duplicate of ${original.refCode}`;
      break;
    case 'delivered':
      input.releasedOn = body.releasedOn;
      break;
    case 'planned':
      if (body.plannedCycleId) {
        const cycle = await tx.planningCycle.findUnique({
          where: { id: body.plannedCycleId },
          select: { id: true },
        });
        if (!cycle) throw bad('Choose a planned quarter from the list.');
      }
      input.plannedCycleId = body.plannedCycleId;
      break;
  }

  const check = checkTransition(
    row,
    body.to,
    { role: actor.role, isRequester: row.requesterId === actor.id, userId: actor.id },
    input,
  );
  if (!check.ok) throw bad(check.error);
  const { updates } = check;

  const { releasedOn, ...rest } = updates;
  const data: Prisma.RequestUncheckedUpdateInput = { ...rest };
  if (releasedOn) data.releasedOn = new Date(`${releasedOn}T00:00:00Z`);
  const ticketKeys =
    body.to === 'approved' && body.ticketKey ? uniq([...row.ticketKeys, body.ticketKey]) : row.ticketKeys;
  if (!sameSet(ticketKeys, row.ticketKeys)) data.ticketKeys = ticketKeys;
  await tx.request.update({ where: { id: row.id }, data });

  await tx.statusEvent.create({
    data: {
      requestId: row.id,
      fromStatus: row.status,
      toStatus: body.to,
      actorId: actor.id,
      reason: statusReason,
    },
  });
  if (body.to === 'needs_info') {
    // The question is a requester-visible comment: it shows in My requests until they answer (DECISIONS D15).
    await tx.comment.create({
      data: { requestId: row.id, authorId: actor.id, body: input.question!.trim(), visibility: 'requester' },
    });
  }

  if (updates.confirmedFunctionId && updates.confirmedFunctionId !== row.confirmedFunctionId) {
    await logChange(
      ctx,
      'function',
      lookups.label(row.confirmedFunctionId),
      lookups.label(updates.confirmedFunctionId),
    );
  }
  if (data.ticketKeys) await logChange(ctx, 'ticket_keys', row.ticketKeys, ticketKeys);
  if (updates.plannedCycleId && updates.plannedCycleId !== row.plannedCycleId) {
    await logChange(
      ctx,
      'planned_quarter',
      lookups.cycleLabel(row.plannedCycleId),
      lookups.cycleLabel(updates.plannedCycleId),
    );
  }
  if (updates.publicReason !== undefined && updates.publicReason !== row.publicReason) {
    await logChange(ctx, 'public_reason', row.publicReason, updates.publicReason);
  }
  if (releasedOn) await logChange(ctx, 'released_on', isoDate(row.releasedOn), releasedOn);
  if (original) await decideRelation(ctx, original.id, 'confirmed_duplicate');
}

export async function transitionRequest(
  prisma: PrismaClient,
  ref: string,
  body: TransitionBody,
  actor: AuthUser,
): Promise<string> {
  return withLockedRequest(prisma, ref, body.version, actor, (ctx) => applyTransition(ctx, body));
}

// ------------------------------------------------------------------------------------------------
// PM edits
// ------------------------------------------------------------------------------------------------

type EditBody = z.output<typeof EditBodySchema>;
const FUNCTION_LOCKED: readonly RequestStatus[] = ['approved', 'planned', 'in_progress', 'delivered'];
const PLANNED_OR_LATER: readonly RequestStatus[] = ['planned', 'in_progress', 'delivered'];

async function checkedIds(tx: Tx, list: string, ids: string[], current: string[], what: string) {
  const unique = uniq(ids);
  for (const id of unique) {
    if (!(await picklistItem(tx, list, id, current))) throw bad(`Choose ${what} from the list.`);
  }
  return unique;
}

export async function editRequest(prisma: PrismaClient, ref: string, body: EditBody, actor: AuthUser) {
  return withLockedRequest(prisma, ref, body.version, actor, async (ctx) => {
    const { tx, row, lookups } = ctx;
    assertEditable(row);
    const data: Prisma.RequestUncheckedUpdateInput = {};
    const changes: Array<[string, unknown, unknown]> = [];

    if (body.title !== undefined && body.title !== row.title) {
      data.title = body.title;
      changes.push(['title', row.title, body.title]);
    }
    if (body.businessUnitIds) {
      const ids = await checkedIds(
        tx,
        'business_unit',
        body.businessUnitIds,
        row.businessUnitIds,
        'business units',
      );
      if (!sameSet(ids, row.businessUnitIds)) {
        data.businessUnitIds = ids;
        changes.push(['business_units', lookups.labels(row.businessUnitIds), lookups.labels(ids)]);
      }
    }
    if (body.regionIds) {
      const ids = await checkedIds(tx, 'region', body.regionIds, row.regionIds, 'regions');
      if (!sameSet(ids, row.regionIds)) {
        data.regionIds = ids;
        changes.push(['regions', lookups.labels(row.regionIds), lookups.labels(ids)]);
      }
    }
    if (body.confirmedFunctionId !== undefined && body.confirmedFunctionId !== row.confirmedFunctionId) {
      if (body.confirmedFunctionId === null) {
        if (FUNCTION_LOCKED.includes(row.status))
          throw bad('An approved request keeps a confirmed Function.');
      } else if (!(await picklistItem(tx, 'function', body.confirmedFunctionId))) {
        throw bad('Choose a Function from the list.');
      }
      data.confirmedFunctionId = body.confirmedFunctionId;
      changes.push([
        'function',
        lookups.label(row.confirmedFunctionId),
        lookups.label(body.confirmedFunctionId),
      ]);
    }
    if (body.publicSummary !== undefined) {
      const next = body.publicSummary?.trim() || null;
      if (next !== row.publicSummary) {
        if (!next && row.isPublished)
          throw bad('A published request needs a public summary. Unpublish it first.');
        data.publicSummary = next;
        changes.push(['public_summary', row.publicSummary, next]);
      }
    }
    if (body.publicReason !== undefined) {
      const next = body.publicReason?.trim() || null;
      const closed = row.status === 'rejected' || row.status === 'cancelled';
      if (!closed || !row.isPublished)
        throw bad('Only a published rejected or cancelled request has a public reason.');
      if (!next) throw bad('A published request needs a public reason.');
      if (next !== row.publicReason) {
        data.publicReason = next;
        changes.push(['public_reason', row.publicReason, next]);
      }
    }
    if (body.releasedOn !== undefined) {
      if (row.status !== 'delivered') throw bad('Move the request to Delivered to set its release date.');
      if (body.releasedOn !== isoDate(row.releasedOn)) {
        data.releasedOn = new Date(`${body.releasedOn}T00:00:00Z`);
        changes.push(['released_on', isoDate(row.releasedOn), body.releasedOn]);
      }
    }
    if (body.ticketKeys) {
      const keys = uniq(body.ticketKeys);
      if (!sameSet(keys, row.ticketKeys)) {
        data.ticketKeys = keys;
        changes.push(['ticket_keys', row.ticketKeys, keys]);
      }
    }
    if (body.plannedCycleId !== undefined && body.plannedCycleId !== row.plannedCycleId) {
      if (!PLANNED_OR_LATER.includes(row.status))
        throw bad('Move the request to Planned to set its quarter.');
      const cycle = await tx.planningCycle.findUnique({
        where: { id: body.plannedCycleId },
        select: { id: true },
      });
      if (!cycle) throw bad('Choose a planned quarter from the list.');
      data.plannedCycleId = body.plannedCycleId;
      changes.push([
        'planned_quarter',
        lookups.cycleLabel(row.plannedCycleId),
        lookups.cycleLabel(body.plannedCycleId),
      ]);
    }

    if (!changes.length) return;
    await tx.request.update({ where: { id: row.id }, data });
    for (const [field, from, to] of changes) await logChange(ctx, field, from, to);
  });
}

// ------------------------------------------------------------------------------------------------
// Publishing (independent of status)
// ------------------------------------------------------------------------------------------------

export async function publishRequest(
  prisma: PrismaClient,
  ref: string,
  body: z.output<typeof PublishBodySchema>,
  actor: AuthUser,
) {
  return withLockedRequest(prisma, ref, body.version, actor, async (ctx) => {
    const { tx, row } = ctx;
    const summary = body.publicSummary !== undefined ? body.publicSummary.trim() || null : row.publicSummary;
    const allowed = canPublish({ status: row.status, publicSummary: summary });
    if (!allowed.ok) throw bad(allowed.error);
    const summaryChanged = summary !== row.publicSummary;
    if (row.isPublished && !summaryChanged) return;
    await tx.request.update({
      where: { id: row.id },
      data: {
        publicSummary: summary,
        ...(row.isPublished
          ? {}
          : { isPublished: true, publishedAt: new Date(), publishedById: ctx.actor.id }),
      },
    });
    if (summaryChanged) await logChange(ctx, 'public_summary', row.publicSummary, summary);
    if (!row.isPublished) await logChange(ctx, 'is_published', false, true);
  });
}

/** Unpublish any time; votes are kept. */
export async function unpublishRequest(prisma: PrismaClient, ref: string, version: string, actor: AuthUser) {
  return withLockedRequest(prisma, ref, version, actor, async (ctx) => {
    if (!ctx.row.isPublished) return;
    await ctx.tx.request.update({ where: { id: ctx.row.id }, data: { isPublished: false } });
    await logChange(ctx, 'is_published', true, false);
  });
}

// ------------------------------------------------------------------------------------------------
// Related matches, notes, legacy review
// ------------------------------------------------------------------------------------------------

export async function decideMatch(
  prisma: PrismaClient,
  ref: string,
  body: z.output<typeof RelationBodySchema>,
  actor: AuthUser,
) {
  return withLockedRequest(prisma, ref, body.version, actor, async (ctx) => {
    const { tx, row } = ctx;
    const other = await lockOther(tx, body.relatedRef);
    if (!other) throw bad(`${body.relatedRef} was not found.`);
    if (other.id === row.id) throw bad('A request cannot be related to itself.');

    if (body.action === 'confirm_duplicate') {
      // Confirming a match marks THIS request as the duplicate of the other one (BUILD_SPEC lifecycle).
      await applyTransition(ctx, { version: body.version, to: 'duplicate', duplicateOfRef: other.refCode });
      return;
    }
    const isDuplicateLink =
      (row.status === 'duplicate' && row.duplicateOfId === other.id) ||
      (other.status === 'duplicate' && other.duplicateOfId === row.id);
    if (isDuplicateLink) {
      throw bad('One of these requests is marked as a duplicate of the other. That decision stays as it is.');
    }
    if (body.action === 'dismiss') {
      const exists = await tx.requestRelation.count({ where: pairWhere(row.id, other.id) });
      if (!exists) throw bad('There is no match with that request to dismiss.');
    }
    await decideRelation(ctx, other.id, body.action === 'related' ? 'confirmed_related' : 'dismissed');
  });
}

/**
 * Claim approved work nobody owns into My queue (legacy ticket-key rows import approved and unassigned).
 * Work someone already owns is not taken over here.
 */
export async function claimRequest(prisma: PrismaClient, ref: string, version: string, actor: AuthUser) {
  return withLockedRequest(prisma, ref, version, actor, async (ctx) => {
    const { tx, row } = ctx;
    if (!CLAIMABLE.includes(row.status))
      throw bad('Only approved, planned or in-progress work can be claimed.');
    if (row.assignedPmId === actor.id) return;
    if (row.assignedPmId) throw bad('Another PM already owns this request.');
    await tx.request.update({ where: { id: row.id }, data: { assignedPmId: actor.id } });
    await logChange(ctx, 'assigned_pm', null, actor.name ?? actor.email);
  });
}

/** Internal notes: PMs and admins only, never shown to the requester. */
export async function addNote(
  prisma: PrismaClient,
  ref: string,
  body: string,
  actor: AuthUser,
): Promise<string> {
  const row = await prisma.request.findFirst({
    where: { refCode: ref, ...visibleWhere },
    select: { id: true },
  });
  if (!row) throw notFound();
  await prisma.comment.create({
    data: { requestId: row.id, authorId: actor.id, body: body.trim(), visibility: 'internal' },
  });
  return row.id;
}

/** Takes a legacy request out of the Needs review view. */
export async function markReviewed(prisma: PrismaClient, ref: string, version: string, actor: AuthUser) {
  return withLockedRequest(prisma, ref, version, actor, async (ctx) => {
    if (ctx.row.source !== 'legacy') throw bad('Only legacy requests have a review step.');
    if (ctx.row.legacyReviewedAt) return;
    await ctx.tx.request.update({
      where: { id: ctx.row.id },
      data: { legacyReviewedAt: new Date(), legacyReviewedById: ctx.actor.id },
    });
    await logChange(ctx, 'legacy_reviewed', false, true);
  });
}
