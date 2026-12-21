/**
 * Admin › Planning cycles. Quarters with a cutoff date: open ones feed the Timing dropdown and the cutoff banner, and
 * every change is audited. Quarters are closed, never deleted, so old requests keep their timing. Quarters may not
 * overlap, because "this quarter" on the dashboard has to mean one of them.
 */
import { Prisma, type PlanningCycle, type PrismaClient } from '@prisma/client';
import type { AdminCycle, CreateCycleBody, UpdateCycleBody } from '../../lib/schema/admin';
import { writeAudit } from './audit';
import { AdminError } from './errors';

type Actor = { id: string };
type Counts = { targetedBy: number; plannedIn: number };

const day = (d: Date) => d.toISOString().slice(0, 10);
const asDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const toAdminCycle = (c: PlanningCycle, counts: Counts): AdminCycle => ({
  id: c.id,
  label: c.label,
  cutoffDate: day(c.cutoffDate),
  quarterStart: day(c.quarterStart),
  quarterEnd: day(c.quarterEnd),
  isOpen: c.isOpen,
  ...counts,
});

const withCounts = { _count: { select: { targetedBy: true, plannedIn: true } } } as const;

export async function listCycles(prisma: PrismaClient): Promise<AdminCycle[]> {
  const rows = await prisma.planningCycle.findMany({
    orderBy: { quarterStart: 'desc' },
    include: withCounts,
  });
  return rows.map(({ _count, ...c }) => toAdminCycle(c, _count));
}

type Dates = { label: string; cutoffDate: string; quarterStart: string; quarterEnd: string };

/** The rules that depend on more than one field, checked against the values the cycle will have. */
async function assertValid(prisma: Prisma.TransactionClient, v: Dates, selfId: string | null) {
  if (v.quarterStart > v.quarterEnd)
    throw new AdminError(400, 'The quarter must end on or after the day it starts.');
  if (v.cutoffDate > v.quarterEnd)
    throw new AdminError(400, 'The cutoff must be on or before the end of the quarter.');
  const overlap = await prisma.planningCycle.findFirst({
    where: {
      ...(selfId ? { id: { not: selfId } } : {}),
      quarterStart: { lte: asDate(v.quarterEnd) },
      quarterEnd: { gte: asDate(v.quarterStart) },
    },
    select: { label: true },
  });
  if (overlap) throw new AdminError(409, `These dates overlap ${overlap.label}. Quarters can't overlap.`);
}

const duplicateLabel = () => new AdminError(409, 'A quarter with this name already exists.');

export async function createCycle(
  prisma: PrismaClient,
  body: CreateCycleBody & Dates,
  actor: Actor,
): Promise<AdminCycle> {
  try {
    return await prisma.$transaction(async (tx) => {
      await assertValid(tx, body, null);
      const created = await tx.planningCycle.create({
        data: {
          label: body.label,
          cutoffDate: asDate(body.cutoffDate),
          quarterStart: asDate(body.quarterStart),
          quarterEnd: asDate(body.quarterEnd),
          isOpen: body.isOpen ?? true,
        },
      });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'cycle.create',
        entity: 'planning_cycle',
        entityId: created.id,
        diff: {
          label: created.label,
          cutoffDate: body.cutoffDate,
          quarterStart: body.quarterStart,
          quarterEnd: body.quarterEnd,
          isOpen: created.isOpen,
        },
      });
      return toAdminCycle(created, { targetedBy: 0, plannedIn: 0 });
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw duplicateLabel();
    throw err;
  }
}

export async function updateCycle(
  prisma: PrismaClient,
  id: string,
  body: UpdateCycleBody,
  actor: Actor,
): Promise<AdminCycle> {
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.planningCycle.findUnique({ where: { id }, include: withCounts });
      if (!current) throw new AdminError(404, 'Quarter not found');
      const next = {
        label: body.label ?? current.label,
        cutoffDate: body.cutoffDate ?? day(current.cutoffDate),
        quarterStart: body.quarterStart ?? day(current.quarterStart),
        quarterEnd: body.quarterEnd ?? day(current.quarterEnd),
        isOpen: body.isOpen ?? current.isOpen,
      };
      const was = {
        label: current.label,
        cutoffDate: day(current.cutoffDate),
        quarterStart: day(current.quarterStart),
        quarterEnd: day(current.quarterEnd),
        isOpen: current.isOpen,
      };
      const changed = (Object.keys(next) as Array<keyof typeof next>).filter((k) => next[k] !== was[k]);
      if (changed.length === 0) return toAdminCycle(current, current._count);

      await assertValid(tx, next, id);
      const updated = await tx.planningCycle.update({
        where: { id },
        data: {
          label: next.label,
          cutoffDate: asDate(next.cutoffDate),
          quarterStart: asDate(next.quarterStart),
          quarterEnd: asDate(next.quarterEnd),
          isOpen: next.isOpen,
        },
      });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'cycle.update',
        entity: 'planning_cycle',
        entityId: id,
        diff: Object.fromEntries(
          changed.map((k) => [k, { from: was[k], to: next[k] }]),
        ) as Prisma.InputJsonObject,
      });
      return toAdminCycle(updated, current._count);
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw duplicateLabel();
    throw err;
  }
}
