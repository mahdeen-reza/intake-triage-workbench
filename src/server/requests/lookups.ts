/** Picklist and planning-cycle labels, loaded per request (small tables; admin edits show immediately). */
import type { Prisma, PrismaClient } from '@prisma/client';
import { NOT_SURE_LABEL } from '../../lib/schema/request';

export type Lookups = {
  label(id: string | null | undefined): string | null;
  labels(ids: readonly string[]): string[];
  functionLabel(functionId: string | null, confirmedFunctionId: string | null): string;
  cycleLabel(id: string | null | undefined): string | null;
};

export async function loadLookups(prisma: PrismaClient | Prisma.TransactionClient): Promise<Lookups> {
  const [items, cycles] = await Promise.all([
    prisma.picklistItem.findMany({ select: { id: true, label: true } }),
    prisma.planningCycle.findMany({ select: { id: true, label: true } }),
  ]);
  const itemLabels = new Map(items.map((i) => [i.id, i.label]));
  const cycleLabels = new Map(cycles.map((c) => [c.id, c.label]));
  const label = (id: string | null | undefined) => (id ? (itemLabels.get(id) ?? null) : null);
  return {
    label,
    labels: (ids) => ids.map((id) => itemLabels.get(id)).filter((l): l is string => Boolean(l)),
    // A PM-confirmed Function wins over the submitter's pick; neither = "Not sure".
    functionLabel: (functionId, confirmedFunctionId) =>
      label(confirmedFunctionId) ?? label(functionId) ?? NOT_SURE_LABEL,
    cycleLabel: (id) => (id ? (cycleLabels.get(id) ?? null) : null),
  };
}
