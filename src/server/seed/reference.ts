/**
 * Startup seed for reference data (picklists + planning cycles). Each list is seeded only while it is
 * EMPTY (and planning cycles only while there are none): once a list has rows, admins own it, so a
 * relabelled, reordered or deactivated item is never overwritten or re-added by a redeploy. A list that is
 * empty in the file today (tmo, team, theme) is picked up on the first start after it gets values; the same
 * goes for a list added later (department, phase 4).
 */
import fs from 'node:fs';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { NOT_SURE_LABEL } from '../../lib/schema/request';

/** Lists stored as picklist_items. request_type, timing_kind and status are code enums, not picklists. */
export const SEEDED_LISTS = [
  'function',
  'business_unit',
  'region',
  'system',
  'impact_unit',
  'showstopper_category',
  'team_role',
  'reject_reason',
  'tmo',
  'team',
  'theme',
  'department',
] as const;

const ItemSchema = z.object({
  label: z.string().min(1),
  description: z.string().nullable().optional(),
  sort: z.number().int().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const CycleSchema = z.object({
  label: z.string().min(1),
  cutoff_date: z.iso.date(),
  quarter_start: z.iso.date(),
  quarter_end: z.iso.date(),
  is_open: z.boolean(),
});

const FileSchema = z
  .object({ planning_cycles: z.array(CycleSchema) })
  .and(z.record(z.string(), z.unknown()));

export type SeedSummary = { picklistItemsCreated: number; cyclesCreated: number };

export async function seedReferenceData(prisma: PrismaClient, file: string): Promise<SeedSummary> {
  const raw = FileSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));

  const existingLists = new Set(
    (
      await prisma.picklistItem.groupBy({ by: ['list'], where: { list: { in: [...SEEDED_LISTS] } } })
    ).map((g) => g.list),
  );

  const items = SEEDED_LISTS.filter((list) => !existingLists.has(list)).flatMap((list) => {
    const entries = z.array(ItemSchema).parse(raw[list] ?? []);
    return entries
      .filter((item) => !(list === 'function' && item.label === NOT_SURE_LABEL)) // "Not sure" = function_id null
      .map((item, index) => ({
        list,
        label: item.label,
        description: item.description ?? null,
        sort: item.sort ?? index,
        metadata: (item.metadata ?? {}) as object,
      }));
  });

  // skipDuplicates guards concurrent starts (two containers seeding the same empty list at once).
  const created = await prisma.picklistItem.createMany({ data: items, skipDuplicates: true });
  const cycles =
    (await prisma.planningCycle.count()) > 0
      ? { count: 0 }
      : await prisma.planningCycle.createMany({
          data: raw.planning_cycles.map((c) => ({
            label: c.label,
            cutoffDate: new Date(c.cutoff_date),
            quarterStart: new Date(c.quarter_start),
            quarterEnd: new Date(c.quarter_end),
            isOpen: c.is_open,
          })),
          skipDuplicates: true,
        });
  return { picklistItemsCreated: created.count, cyclesCreated: cycles.count };
}
