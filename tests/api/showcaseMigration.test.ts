/**
 * The one-off data migration that showcases the mock dataset on the board (DECISIONS D36): one published request per
 * board column. Re-run here against a database that holds the mock import, as it would on the deployed app.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, prodApp, seedReference, SSO } from './helpers';
import { BOARD_COLUMNS } from '../../src/lib/schema/request';
import { listAudit } from '../../src/server/admin/audit';

const prisma = createTestPrisma();
const app = prodApp(prisma);
const ADMIN = 'ada.admin@example.com';
const EMPLOYEE = 'eli.employee@example.com';
const mock = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'seed/mock/mock_requests.json'), 'utf8'),
) as unknown[];
const MIGRATION = fs.readFileSync(
  path.resolve(process.cwd(), 'prisma/migrations/20261209230200_board_showcase/migration.sql'),
  'utf8',
);
const runShowcase = () => prisma.$executeRawUnsafe(MIGRATION);
const importMock = () =>
  request(app)
    .post('/api/admin/import/legacy/commit')
    .set(SSO, ADMIN)
    .send(mock as object);
const byLegacy = (legacyId: string) => prisma.request.findFirstOrThrow({ where: { legacyId } });

type Card = {
  refCode: string;
  status: string;
  plannedQuarter: string | null;
  releasedOn: string | null;
  publicReason: string | null;
  mergedInto: { refCode: string; title: string | null } | null;
};
const board = async () => {
  const res = await request(app).get('/api/board').query({ closed: 'true' }).set(SSO, EMPLOYEE);
  expect(res.status).toBe(200);
  return res.body as { ideas: Card[] };
};

beforeEach(async () => {
  await resetTables(prisma);
  await seedReference(prisma);
  await makeUser(prisma, ADMIN, 'admin');
  await makeUser(prisma, EMPLOYEE);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('board_showcase migration', () => {
  it('publishes one mock request per board column after the mock import', async () => {
    expect((await importMock()).status).toBe(200);
    await runShowcase();

    const { ideas } = await board();
    for (const col of BOARD_COLUMNS) {
      expect(
        ideas.filter((i) => (col.statuses as readonly string[]).includes(i.status)).length,
        col.id,
      ).toBeGreaterThan(0);
    }
    const planned = ideas.find((i) => i.status === 'planned');
    expect(planned?.plannedQuarter).toBe('FY28 Q1');
    expect(ideas.find((i) => i.status === 'delivered')?.releasedOn).toBe('2026-11-20');
    const merged = ideas.find((i) => i.status === 'duplicate');
    expect(merged?.mergedInto?.refCode).toBe((await byLegacy('LEG-9018')).refCode);
    expect(ideas.find((i) => i.status === 'rejected')?.publicReason).toBeTruthy();
    expect(ideas.find((i) => i.status === 'cancelled')?.publicReason).toBeTruthy();

    const cancelled = await byLegacy('LEG-9023');
    expect(cancelled.decisionReason).toBe(
      'Superseded by another initiative. Hardware discount approval moves into the CPQ rollout.',
    );
    for (const id of ['LEG-9001', 'LEG-9018', 'LEG-9022', 'LEG-9030']) {
      const r = await byLegacy(id);
      expect(r.isPublished).toBe(true);
      expect(r.publishedAt).not.toBeNull();
      expect(r.publicSummary!.length).toBeLessThanOrEqual(280);
    }
    // Status changes leave an actor-less status event, which the audit log shows as the system.
    const events = await prisma.statusEvent.findMany({ where: { reason: 'Board showcase (DECISIONS D36)' } });
    expect(events.map((e) => e.toStatus).sort()).toEqual([
      'cancelled',
      'duplicate',
      'in_progress',
      'planned',
    ]);
    expect(events.every((e) => e.actorId === null)).toBe(true);
    const audit = await listAudit(prisma, { page: 1 } as Parameters<typeof listAudit>[1]);
    const entry = audit.entries.find(
      (e) => e.details && JSON.stringify(e.details).includes('Board showcase'),
    );
    expect(entry?.actor).toBeNull();
    expect(entry?.summary).toBeTruthy();

    // The merge settles the relation between the pair, so Reports' merged tile counts it.
    const pair = [(await byLegacy('LEG-9018')).id, (await byLegacy('LEG-9030')).id];
    const rels = await prisma.requestRelation.findMany({
      where: { requestId: { in: pair }, relatedId: { in: pair } },
    });
    expect(rels).toHaveLength(1);
    expect(rels[0]!.status).toBe('confirmed_duplicate');
    expect(rels[0]!.decidedAt).not.toBeNull();
    expect(await prisma.requestRelation.count({ where: { status: 'confirmed_duplicate' } })).toBe(1);

    // Running it again changes nothing.
    const before = await prisma.statusEvent.count();
    await runShowcase();
    expect(await prisma.statusEvent.count()).toBe(before);
  });

  it('is a no-op on an empty database', async () => {
    await expect(runShowcase()).resolves.toBeDefined();
    expect(await prisma.request.count()).toBe(0);
    expect(await prisma.statusEvent.count()).toBe(0);
  });

  it('skips rows a PM already changed', async () => {
    await importMock();
    await prisma.request.updateMany({
      where: { legacyId: 'LEG-9018' },
      data: { isPublished: true, publicSummary: 'A PM wrote this.' },
    });
    await runShowcase();
    const r = await byLegacy('LEG-9018');
    expect(r.publicSummary).toBe('A PM wrote this.');
    // The duplicate points at it, so it is skipped only if LEG-9018 is missing; here it still merges.
    expect((await byLegacy('LEG-9030')).status).toBe('duplicate');
  });

  it('re-importing the mock file leaves showcased rows as they are', async () => {
    await importMock();
    await runShowcase();
    const snapshot = async () =>
      prisma.request.findMany({
        where: { legacyId: { in: ['LEG-9019', 'LEG-9023', 'LEG-9027', 'LEG-9030'] } },
        orderBy: { legacyId: 'asc' },
        select: { legacyId: true, status: true, publicSummary: true, isPublished: true, releasedOn: true },
      });
    const before = await snapshot();
    expect((await importMock()).status).toBe(200);
    expect(await snapshot()).toEqual(before);
  });
});
