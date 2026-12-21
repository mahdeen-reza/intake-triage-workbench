import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPrisma, resetTables } from './testDb';
import { PICKLISTS } from './helpers';
import { seedReferenceData } from '../../src/server/seed/reference';
import { seedDemoData } from '../../src/server/seed/demo';

const prisma = createTestPrisma();
const DEMO = path.resolve(process.cwd(), 'seed/demo/demo_requests.json');

beforeEach(async () => {
  await resetTables(prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe('reference seed', () => {
  it('loads 17 Functions ("Not sure" is null, not a row) and both planning cycles', async () => {
    const first = await seedReferenceData(prisma, PICKLISTS);
    expect(first.cyclesCreated).toBe(2);
    expect(await prisma.picklistItem.count({ where: { list: 'function' } })).toBe(17);
    expect(await prisma.picklistItem.count({ where: { label: 'Not sure' } })).toBe(0);
  });

  it('never re-adds an item or cycle an admin renamed', async () => {
    await seedReferenceData(prisma, PICKLISTS);
    await prisma.picklistItem.update({
      where: { list_label: { list: 'function', label: 'Billing' } },
      data: { label: 'Billing & Invoicing' },
    });
    await prisma.planningCycle.update({ where: { label: 'FY28 Q1' }, data: { label: 'FY28 Q1 (Apr-Jun)' } });
    expect(await seedReferenceData(prisma, PICKLISTS)).toEqual({ picklistItemsCreated: 0, cyclesCreated: 0 });
    expect(await prisma.picklistItem.count({ where: { list: 'function', label: 'Billing' } })).toBe(0);
    expect(await prisma.planningCycle.count()).toBe(2);
  });

  it('is insert-missing only: admin edits survive a restart', async () => {
    await seedReferenceData(prisma, PICKLISTS);
    await prisma.picklistItem.update({
      where: { list_label: { list: 'region', label: 'APAC' } },
      data: { isActive: false, description: 'edited by an admin' },
    });
    const again = await seedReferenceData(prisma, PICKLISTS);
    expect(again).toEqual({ picklistItemsCreated: 0, cyclesCreated: 0 });
    const apac = await prisma.picklistItem.findUniqueOrThrow({
      where: { list_label: { list: 'region', label: 'APAC' } },
    });
    expect(apac).toMatchObject({ isActive: false, description: 'edited by an admin' });
  });
});

describe('demo seed', () => {
  it('creates the invented requests once, with originals, votes and the edge cases', async () => {
    await seedReferenceData(prisma, PICKLISTS);
    expect((await seedDemoData(prisma, DEMO)).requestsCreated).toBe(7);
    expect((await seedDemoData(prisma, DEMO)).requestsCreated).toBe(0);

    expect(await prisma.requestOriginal.count()).toBe(7);
    const published = await prisma.request.findMany({
      where: { isPublished: true },
      orderBy: { voteCount: 'desc' },
    });
    expect(published.map((r) => [r.status, r.voteCount])).toEqual([
      ['in_triage', 3], // published but not approved, with votes (vote_count kept by the trigger)
      ['approved', 1],
    ]);
    expect(await prisma.request.count({ where: { privateFields: { isEmpty: false } } })).toBe(1);
    expect(await prisma.request.count({ where: { functionId: null } })).toBe(1);
    expect(await prisma.request.count({ where: { timingKind: 'date', timingReason: { not: null } } })).toBe(
      1,
    );
    const scope = await prisma.request.findFirstOrThrow({ where: { type: 'scope_change' } });
    expect(scope.existingWorkRef).toMatch(/^IS-REQ-\d{4}$/);
    expect(await prisma.request.count({ where: { existingWorkUnknown: true } })).toBe(1);
  });
});
