/** Picklists and planning cycles for the submit form, and the planning-cutoff banner. */
import type { PrismaClient } from '@prisma/client';
import type { Cutoff, FormOptions, FunctionOption } from '../../lib/schema/submit';

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

function functionOption(item: {
  id: string;
  label: string;
  description: string | null;
  metadata: unknown;
}): FunctionOption {
  const meta = (item.metadata && typeof item.metadata === 'object' ? item.metadata : {}) as Record<
    string,
    unknown
  >;
  const examples = Array.isArray(meta.examples)
    ? meta.examples.filter((e): e is string => typeof e === 'string' && e.trim() !== '').slice(0, 2)
    : [];
  // DECISIONS D35: a Function has one definition, edited in Admin › Picklists.
  return { id: item.id, label: item.label, definition: item.description, examples };
}

/**
 * @param userId the signed-in user: their latest request's department prefills a new request (they can
 * change or clear it). Drafts count too, since they are the person's most recent answer.
 */
export async function loadFormOptions(
  prisma: PrismaClient,
  userId: string,
): Promise<Omit<FormOptions, 'aiFunctionSuggestions'>> {
  const [items, cycles, latest] = await Promise.all([
    prisma.picklistItem.findMany({
      where: { isActive: true },
      orderBy: [{ sort: 'asc' }, { label: 'asc' }],
      select: { id: true, list: true, label: true, description: true, metadata: true },
    }),
    prisma.planningCycle.findMany({ where: { isOpen: true }, orderBy: { quarterStart: 'asc' } }),
    prisma.request.findFirst({
      where: { requesterId: userId, deletedAt: null, departmentId: { not: null } },
      // The person's own most recent request (PM edits to an older one must not win).
      orderBy: { createdAt: 'desc' },
      select: { departmentId: true },
    }),
  ]);
  const of = (list: string) => items.filter((i) => i.list === list);
  const plain = (list: string) => of(list).map(({ id, label }) => ({ id, label }));
  const departments = plain('department');
  const lastDepartmentId = latest?.departmentId ?? null;
  return {
    functions: of('function').map(functionOption),
    businessUnits: plain('business_unit'),
    regions: plain('region'),
    systems: plain('system'),
    tmo: plain('tmo'),
    teamRoles: plain('team_role'),
    impactUnits: plain('impact_unit'),
    showstopperCategories: of('showstopper_category').map(({ id, label, description }) => ({
      id,
      label,
      description,
    })),
    cycles: cycles.map((c) => ({
      id: c.id,
      label: c.label,
      cutoffDate: isoDate(c.cutoffDate),
      quarterStart: isoDate(c.quarterStart),
      quarterEnd: isoDate(c.quarterEnd),
    })),
    departments,
    defaults: {
      // Only if still offered: a retired department is not prefilled.
      departmentId: departments.some((d) => d.id === lastDepartmentId) ? lastDepartmentId : null,
    },
  };
}

/** The next planning cutoff that has not passed (open cycles only), for the top-bar banner. */
export async function nextCutoff(prisma: PrismaClient, today = new Date()): Promise<Cutoff> {
  const cycle = await prisma.planningCycle.findFirst({
    where: { isOpen: true, cutoffDate: { gte: new Date(`${isoDate(today)}T00:00:00Z`) } },
    orderBy: { cutoffDate: 'asc' },
    select: { label: true, cutoffDate: true },
  });
  return cycle ? { label: cycle.label, cutoffDate: isoDate(cycle.cutoffDate) } : null;
}
