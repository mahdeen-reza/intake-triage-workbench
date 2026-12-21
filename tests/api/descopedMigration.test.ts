/**
 * The one-off data migration that turns descoped rejections into cancelled requests (DECISIONS D36). The test
 * database already ran it once while empty (a no-op); here it is re-run against rows in the old shape.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, seedReference } from './helpers';

const prisma = createTestPrisma();
const MIGRATION = fs.readFileSync(
  path.resolve(process.cwd(), 'prisma/migrations/20261209230100_descoped_to_cancelled/migration.sql'),
  'utf8',
);
const runMigration = () => prisma.$executeRawUnsafe(MIGRATION);

async function rejected(requesterId: string, reason: string) {
  const r = await prisma.request.create({
    data: {
      requesterId,
      status: 'rejected',
      type: 'new',
      timingKind: 'none',
      decisionReason: reason,
      title: 'Descope test request',
    },
  });
  await prisma.statusEvent.create({
    data: { requestId: r.id, fromStatus: 'approved', toStatus: 'rejected', reason },
  });
  return r.id;
}
const statusOf = async (id: string) =>
  prisma.request.findUniqueOrThrow({ where: { id }, select: { status: true, decisionReason: true } });
const lastEvent = async (id: string) =>
  prisma.statusEvent.findFirstOrThrow({
    where: { requestId: id },
    orderBy: { createdAt: 'desc' },
    select: { toStatus: true, reason: true },
  });

let requesterId: string;
beforeEach(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  requesterId = (await makeUser(prisma, 'invented.person1@example.com')).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('descoped_to_cancelled migration', () => {
  it('turns descoped rejections into cancelled and strips the prefix from the request and its event', async () => {
    const r1 = await rejected(requesterId, 'Descoped: Out of IS scope. Budget moved');
    const r2 = await rejected(requesterId, 'Out of IS scope: nope');
    await runMigration();
    expect(await statusOf(r1)).toEqual({
      status: 'cancelled',
      decisionReason: 'Out of IS scope. Budget moved',
    });
    expect(await lastEvent(r1)).toMatchObject({
      toStatus: 'cancelled',
      reason: 'Out of IS scope. Budget moved',
    });
    expect(await statusOf(r2)).toEqual({ status: 'rejected', decisionReason: 'Out of IS scope: nope' });
    expect(await lastEvent(r2)).toMatchObject({ toStatus: 'rejected', reason: 'Out of IS scope: nope' });
  });

  it('is a no-op on a database with no descoped rows', async () => {
    const r2 = await rejected(requesterId, 'Out of IS scope: nope');
    await runMigration();
    await runMigration();
    expect(await statusOf(r2)).toEqual({ status: 'rejected', decisionReason: 'Out of IS scope: nope' });
    expect(await prisma.request.count({ where: { status: 'cancelled' } })).toBe(0);
  });
});
