/**
 * PM dashboard numbers. Everything is counted from request fields, the shared gap rules and PM decisions: no AI is read,
 * so every tile is correct with AI off. Callers must have checked dashboard.view.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { GAP_KINDS, NOT_SURE_LABEL, type GapKind, type RequestStatus } from '../../lib/schema/request';
import type { DashboardData, DashboardQuery } from '../../lib/schema/dashboard';
import { CLOSED_STATUSES, NOT_WAITING_STATUSES, TRIAGE_STATUSES } from '../../lib/schema/triage';
import { computeGaps } from '../requests/gaps';

/** A CHECK constraint guarantees type and timing on every non-draft request. */
function submitted<T>(value: T | null): T {
  if (value === null) throw new Error('type or timing is null on a non-draft request');
  return value;
}

const NOT_SURE = 'not_sure';

function requestFilter(q: DashboardQuery): Prisma.RequestWhereInput {
  return {
    deletedAt: null,
    status: { not: 'draft' },
    ...(q.type ? { type: q.type } : {}),
    ...(q.timing ? { timingKind: q.timing } : {}),
    ...(q.businessUnitId ? { businessUnitIds: { has: q.businessUnitId } } : {}),
    ...(q.regionId ? { regionIds: { has: q.regionId } } : {}),
    ...(q.from || q.to
      ? {
          submittedAt: {
            ...(q.from ? { gte: new Date(`${q.from}T00:00:00.000Z`) } : {}),
            ...(q.to ? { lte: new Date(`${q.to}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
  };
}

/** The planning quarter that contains today; with none, the calendar quarter. */
async function currentQuarter(
  prisma: PrismaClient,
  now: Date,
): Promise<{ start: Date; end: Date; label: string | null }> {
  const cycle = await prisma.planningCycle.findFirst({
    where: { quarterStart: { lte: now }, quarterEnd: { gte: now } },
    orderBy: { quarterStart: 'desc' },
    select: { label: true, quarterStart: true, quarterEnd: true },
  });
  if (cycle) {
    const end = new Date(cycle.quarterEnd);
    end.setUTCHours(23, 59, 59, 999);
    return { start: cycle.quarterStart, end, label: cycle.label };
  }
  const q = Math.floor(now.getUTCMonth() / 3);
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), q * 3, 1)),
    end: new Date(Date.UTC(now.getUTCFullYear(), q * 3 + 3, 0, 23, 59, 59, 999)),
    label: null,
  };
}

export async function loadDashboard(
  prisma: PrismaClient,
  query: DashboardQuery,
  now = new Date(),
): Promise<DashboardData> {
  const base = requestFilter(query);
  const includeClosed = query.closed === 'true';
  const statuses: RequestStatus[] = includeClosed
    ? [...TRIAGE_STATUSES]
    : TRIAGE_STATUSES.filter((s) => !(CLOSED_STATUSES as readonly RequestStatus[]).includes(s));

  const [groups, functions, waiting, quarter] = await Promise.all([
    prisma.request.groupBy({
      by: ['status', 'functionId', 'confirmedFunctionId'],
      where: { ...base, status: { in: statuses } },
      _count: { _all: true },
    }),
    prisma.picklistItem.findMany({
      where: { list: 'function' },
      orderBy: { sort: 'asc' },
      select: { id: true, label: true },
    }),
    prisma.request.findMany({
      where: { ...base, status: { notIn: [...NOT_WAITING_STATUSES, 'draft'] } },
      select: {
        status: true,
        functionId: true,
        confirmedFunctionId: true,
        timingKind: true,
        type: true,
        existingWorkUnknown: true,
      },
    }),
    currentQuarter(prisma, now),
  ]);

  // Tile 1: status x Function. The Function on a card is the PM-confirmed one, else the submitter's, else "Not sure".
  const labelOf = new Map(functions.map((f) => [f.id, f.label]));
  const rows = new Map<string, DashboardData['statusByFunction']['rows'][number]>();
  for (const g of groups) {
    const id = g.confirmedFunctionId ?? g.functionId ?? NOT_SURE;
    const row = rows.get(id) ?? {
      functionId: id,
      label: id === NOT_SURE ? NOT_SURE_LABEL : (labelOf.get(id) ?? 'Unknown Function'),
      total: 0,
      byStatus: {},
    };
    const n = g._count._all;
    row.byStatus[g.status as RequestStatus] = (row.byStatus[g.status as RequestStatus] ?? 0) + n;
    row.total += n;
    rows.set(id, row);
  }
  const order = new Map(functions.map((f, i) => [f.id, i]));
  const sorted = [...rows.values()].sort((a, b) => {
    if (a.functionId === NOT_SURE) return 1; // "Not sure" is its own row, last
    if (b.functionId === NOT_SURE) return -1;
    return (order.get(a.functionId) ?? 0) - (order.get(b.functionId) ?? 0);
  });

  // Tile 2: missing key information, from the same rules the cards use.
  const byGap = Object.fromEntries(GAP_KINDS.map((k) => [k, 0])) as Record<GapKind, number>;
  let withGaps = 0;
  for (const r of waiting) {
    const gaps = computeGaps({
      functionId: r.functionId,
      confirmedFunctionId: r.confirmedFunctionId,
      timingKind: submitted(r.timingKind),
      type: submitted(r.type),
      existingWorkUnknown: r.existingWorkUnknown,
      status: r.status as RequestStatus,
    });
    if (gaps.length > 0) withGaps += 1;
    for (const g of gaps) byGap[g] += 1;
  }

  // Tile 3: duplicates a PM confirmed. A pair can be stored in either direction, so either side may match the filters.
  const duplicateWhere: Prisma.RequestRelationWhereInput = {
    status: 'confirmed_duplicate',
    OR: [{ request: { is: base } }, { related: { is: base } }],
  };
  const [allTime, thisQuarter] = await Promise.all([
    prisma.requestRelation.count({ where: duplicateWhere }),
    prisma.requestRelation.count({
      where: { ...duplicateWhere, decidedAt: { gte: quarter.start, lte: quarter.end } },
    }),
  ]);

  return {
    statuses,
    statusByFunction: { total: sorted.reduce((n, r) => n + r.total, 0), rows: sorted },
    missingInfo: { open: waiting.length, withGaps, byGap },
    duplicates: { allTime, thisQuarter, quarterLabel: quarter.label },
  };
}
