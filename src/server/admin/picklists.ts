/**
 * Admin › Picklists. Add, rename, reorder and deactivate the managed lists, and edit what each Function means. Items are
 * deactivated, never deleted, so old requests keep their labels. Every change is audited in the same transaction.
 * (The startup seed only fills a list while it is empty, so none of this is undone by a redeploy.)
 */
import { Prisma, type PicklistItem as Row, type PrismaClient } from '@prisma/client';
import {
  EDITABLE_LISTS,
  FUNCTION_LIST,
  type CreateItemBody,
  type PicklistDetail,
  type PicklistItem,
  type PicklistSummary,
  type UpdateFunctionBody,
  type UpdateItemBody,
} from '../../lib/schema/admin';
import { writeAudit } from './audit';
import { AdminError } from './errors';

type Actor = { id: string };

const editable = (key: string) => EDITABLE_LISTS.find((l) => l.key === key);
const unknownList = () => new AdminError(404, 'Not found');
const duplicate = (one: string) => new AdminError(409, `There is already a ${one} with this name.`);

type FunctionMeta = { examples?: unknown; confused_with?: unknown };

function toItem(row: Row, isFunction: boolean): PicklistItem {
  const base = { id: row.id, label: row.label, description: row.description, isActive: row.isActive };
  if (!isFunction) return base;
  const meta = (row.metadata ?? {}) as FunctionMeta;
  return {
    ...base,
    examples: Array.isArray(meta.examples)
      ? meta.examples.filter((e): e is string => typeof e === 'string')
      : [],
    confusedWith: typeof meta.confused_with === 'string' ? meta.confused_with : null,
  };
}

export async function listPicklists(prisma: PrismaClient): Promise<PicklistSummary[]> {
  const keys = [...EDITABLE_LISTS.map((l) => l.key), FUNCTION_LIST];
  const rows = await prisma.picklistItem.groupBy({
    by: ['list', 'isActive'],
    where: { list: { in: keys } },
    _count: { _all: true },
  });
  const count = (key: string, active?: boolean) =>
    rows
      .filter((r) => r.list === key && (active === undefined || r.isActive === active))
      .reduce((n, r) => n + r._count._all, 0);
  return [
    ...EDITABLE_LISTS.map((l) => ({
      key: l.key,
      label: l.label,
      active: count(l.key, true),
      total: count(l.key),
    })),
    {
      key: FUNCTION_LIST,
      label: 'Functions',
      active: count(FUNCTION_LIST, true),
      total: count(FUNCTION_LIST),
    },
  ];
}

export async function getPicklist(prisma: PrismaClient, key: string): Promise<PicklistDetail> {
  const isFunction = key === FUNCTION_LIST;
  const meta = isFunction ? { label: 'Functions' } : editable(key);
  if (!meta) throw unknownList();
  const rows = await prisma.picklistItem.findMany({
    where: { list: key },
    orderBy: [{ sort: 'asc' }, { label: 'asc' }],
  });
  return { key, label: meta.label, isFunction, items: rows.map((r) => toItem(r, isFunction)) };
}

export async function createItem(
  prisma: PrismaClient,
  key: string,
  body: CreateItemBody & { label: string },
  actor: Actor,
) {
  const list = editable(key);
  if (!list) throw unknownList();
  try {
    return await prisma.$transaction(async (tx) => {
      const last = await tx.picklistItem.aggregate({ where: { list: key }, _max: { sort: true } });
      const created = await tx.picklistItem.create({
        data: {
          list: key,
          label: body.label,
          description: body.description || null,
          sort: (last._max.sort ?? -1) + 1,
        },
      });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'picklist.create',
        entity: 'picklist_item',
        entityId: created.id,
        diff: { list: key, label: created.label },
      });
      return toItem(created, false);
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
      throw duplicate(list.one);
    throw err;
  }
}

export async function updateItem(
  prisma: PrismaClient,
  key: string,
  id: string,
  body: UpdateItemBody,
  actor: Actor,
) {
  const list = editable(key);
  if (!list) throw unknownList();
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.picklistItem.findFirst({ where: { id, list: key } });
      if (!current) throw new AdminError(404, 'Not found');
      const next = {
        label: body.label ?? current.label,
        description: body.description === undefined ? current.description : body.description || null,
        isActive: body.isActive ?? current.isActive,
      };
      const changed = (Object.keys(next) as Array<keyof typeof next>).filter((k) => next[k] !== current[k]);
      if (changed.length === 0) return toItem(current, false);

      if (changed.includes('isActive') && !next.isActive && list.required) {
        // Lock the list's active rows so two admins cannot both deactivate the last two.
        await tx.$queryRaw`SELECT id FROM picklist_items WHERE list = ${key} AND is_active = true FOR UPDATE`;
        const active = await tx.picklistItem.count({ where: { list: key, isActive: true } });
        if (active <= 1) {
          throw new AdminError(409, `Keep at least one active ${list.one}: the request form needs it.`);
        }
      }
      const updated = await tx.picklistItem.update({ where: { id }, data: next });
      await writeAudit(tx, {
        actorId: actor.id,
        action: 'picklist.update',
        entity: 'picklist_item',
        entityId: id,
        diff: {
          list: key,
          ...Object.fromEntries(changed.map((k) => [k, { from: current[k], to: next[k] }])),
        } as Prisma.InputJsonObject,
      });
      return toItem(updated, false);
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
      throw duplicate(list.one);
    throw err;
  }
}

export async function reorderItems(
  prisma: PrismaClient,
  key: string,
  ids: string[],
  actor: Actor,
): Promise<PicklistDetail> {
  if (!editable(key)) throw unknownList();
  await prisma.$transaction(async (tx) => {
    const rows = await tx.picklistItem.findMany({ where: { list: key }, select: { id: true } });
    const have = new Set(rows.map((r) => r.id));
    if (ids.length !== have.size || new Set(ids).size !== ids.length || !ids.every((i) => have.has(i))) {
      throw new AdminError(409, 'The list changed while you were reordering it. Reload and try again.');
    }
    for (const [index, id] of ids.entries()) {
      await tx.picklistItem.update({ where: { id }, data: { sort: index } });
    }
    await writeAudit(tx, {
      actorId: actor.id,
      action: 'picklist.reorder',
      entity: 'picklist',
      entityId: key,
      diff: { list: key },
    });
  });
  return getPicklist(prisma, key);
}

/** A Function's wording. Only these fields change; its name, its place and its other metadata stay as they are. */
export async function updateFunction(
  prisma: PrismaClient,
  id: string,
  body: UpdateFunctionBody,
  actor: Actor,
) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.picklistItem.findFirst({ where: { id, list: FUNCTION_LIST } });
    if (!current) throw new AdminError(404, 'Not found');
    const meta = { ...((current.metadata ?? {}) as Record<string, unknown>) };
    const before = toItem(current, true);

    const description = body.description ?? current.description;
    if (body.examples !== undefined) meta.examples = body.examples;
    if (body.confusedWith !== undefined) meta.confused_with = body.confusedWith || null;

    const draft = { ...current, description, metadata: meta as Prisma.JsonObject };
    const after = toItem(draft as Row, true);
    const fields = ['description', 'examples', 'confusedWith'] as const;
    const changed = fields.filter((f) => JSON.stringify(before[f]) !== JSON.stringify(after[f]));
    if (changed.length === 0) return before;

    const updated = await tx.picklistItem.update({
      where: { id },
      data: { description, metadata: meta as Prisma.JsonObject },
    });
    await writeAudit(tx, {
      actorId: actor.id,
      action: 'function.update',
      entity: 'picklist_item',
      entityId: id,
      diff: {
        function: current.label,
        ...Object.fromEntries(changed.map((f) => [f, { from: before[f], to: after[f] }])),
      } as Prisma.InputJsonObject,
    });
    return toItem(updated, true);
  });
}
