/**
 * Admin › Picklists: add, rename, reorder and deactivate the managed lists, and edit what each Function means. Admin
 * only, audited, never deleted, and every change reaches the request form. A redeploy never undoes an admin's edits.
 */
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestPrisma, resetTables } from './testDb';
import { makeUser, pick, prodApp, seedReference, SSO } from './helpers';
import type { PicklistDetail, PicklistSummary } from '../../src/lib/schema/admin';
import { seedReferenceData } from '../../src/server/seed/reference';

const prisma = createTestPrisma();
const app = prodApp(prisma, {}, 10_000);
const ADA = 'ada.lists@example.com';
const PAT = 'pat.lists@example.com';
const EVE = 'eve.lists@example.com';

const as = (email: string) => ({
  get: (p: string) => request(app).get(p).set(SSO, email),
  post: (p: string, body?: object) => request(app).post(p).set(SSO, email).send(body),
  patch: (p: string, body?: object) => request(app).patch(p).set(SSO, email).send(body),
  del: (p: string) => request(app).delete(p).set(SSO, email),
});
const ada = as(ADA);

const list = async (key: string) => (await ada.get(`/api/admin/picklists/${key}`)).body as PicklistDetail;
const labels = async (key: string) => (await list(key)).items.map((i) => i.label);
const itemId = async (key: string, label: string) =>
  (await list(key)).items.find((i) => i.label === label)!.id;
const form = async () => (await as(EVE).get('/api/form-options')).body;
const names = (items: Array<{ label: string }>) => items.map((i) => i.label);

beforeAll(async () => {
  await resetTables(prisma);
  await makeUser(prisma, ADA, 'admin');
  await makeUser(prisma, PAT, 'pm');
  await makeUser(prisma, EVE);
});

beforeEach(async () => {
  // Fresh, seeded picklists for every test.
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "requests", "audit_log", "picklist_items", "planning_cycles" CASCADE',
  );
  await seedReference(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('access', () => {
  it('is for admins only', async () => {
    for (const who of [EVE, PAT]) {
      expect((await as(who).get('/api/admin/picklists')).status).toBe(403);
      expect((await as(who).get('/api/admin/picklists/system')).status).toBe(403);
      expect((await as(who).post('/api/admin/picklists/system', { label: 'X' })).status).toBe(403);
    }
    expect((await request(app).get('/api/admin/picklists')).status).toBe(401);
  });
});

describe('lists', () => {
  it('shows the managed lists and the Functions with their counts, and nothing else', async () => {
    const lists = ((await ada.get('/api/admin/picklists')).body as { lists: PicklistSummary[] }).lists;
    expect(lists.map((l) => l.key)).toEqual([
      'business_unit',
      'region',
      'system',
      'tmo',
      'team',
      'reject_reason',
      'department',
      'function',
    ]);
    expect(lists.find((l) => l.key === 'function')).toMatchObject({ active: 17, total: 17 });
    // Lists that carry business rules (showstoppers, impact units) are not editable here.
    expect((await ada.get('/api/admin/picklists/showstopper_category')).status).toBe(404);
    expect((await ada.get('/api/admin/picklists/nope')).status).toBe(404);
  });

  it('adds an item at the end, trimmed, and it reaches the request form', async () => {
    const before = await labels('system');
    const res = await ada.post('/api/admin/picklists/system', {
      label: '  Zephyr  ',
      description: 'Call recording',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ label: 'Zephyr', description: 'Call recording', isActive: true });
    expect(await labels('system')).toEqual([...before, 'Zephyr']);
    expect(names((await form()).systems)).toContain('Zephyr');

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'picklist.create' } });
    expect(audit.diff).toEqual({ list: 'system', label: 'Zephyr' });
  });

  it('refuses a repeated name, an empty or long name, and the Functions', async () => {
    const first = (await labels('region'))[0]!;
    expect((await ada.post('/api/admin/picklists/region', { label: first })).status).toBe(409);
    expect((await ada.post('/api/admin/picklists/region', { label: '   ' })).status).toBe(400);
    expect((await ada.post('/api/admin/picklists/region', { label: 'x'.repeat(121) })).status).toBe(400);
    expect((await ada.post('/api/admin/picklists/function', { label: 'Brand new Function' })).status).toBe(
      404,
    );
    expect((await ada.post('/api/admin/picklists/impact_unit', { label: 'Hours' })).status).toBe(404);
  });
});

describe('rename and deactivate', () => {
  it('renaming changes the label everywhere, including on existing requests, and is audited', async () => {
    const midMarket = await itemId('business_unit', 'Mid-Market');
    const requester = (await prisma.user.findUniqueOrThrow({ where: { email: EVE } })).id;
    const req = await prisma.request.create({
      data: {
        title: 'Uses Mid-Market',
        type: 'new',
        timingKind: 'none',
        status: 'in_triage',
        submittedAt: new Date(),
        requesterId: requester,
        businessUnitIds: [midMarket],
      },
      select: { refCode: true },
    });

    const res = await ada.patch(`/api/admin/picklists/business_unit/${midMarket}`, {
      label: 'Mid-Market and SMB',
    });
    expect(res.status).toBe(200);
    expect(names((await form()).businessUnits)).toContain('Mid-Market and SMB');
    expect(names((await form()).businessUnits)).not.toContain('Mid-Market');
    const detail = await as(PAT).get(`/api/triage/requests/${req.refCode}`);
    expect(detail.body.answers.businessUnits).toEqual(['Mid-Market and SMB']);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'picklist.update' } });
    expect(audit.diff).toEqual({
      list: 'business_unit',
      label: { from: 'Mid-Market', to: 'Mid-Market and SMB' },
    });
  });

  it('a redeploy does not bring the old name back or add duplicates', async () => {
    const midMarket = await itemId('business_unit', 'Mid-Market');
    await ada.patch(`/api/admin/picklists/business_unit/${midMarket}`, { label: 'Mid-Market and SMB' });
    const before = await prisma.picklistItem.count();
    const summary = await seedReferenceData(
      prisma,
      path.resolve(process.cwd(), 'seed/picklists/picklists.json'),
    );
    expect(summary.picklistItemsCreated).toBe(0);
    expect(await prisma.picklistItem.count()).toBe(before);
    expect(await labels('business_unit')).not.toContain('Mid-Market');
  });

  it('refuses a name another item in the list already has, and changing nothing writes nothing', async () => {
    const [a, b] = await labels('system');
    const id = await itemId('system', a!);
    expect((await ada.patch(`/api/admin/picklists/system/${id}`, { label: b })).status).toBe(409);
    const before = await prisma.auditLog.count();
    expect((await ada.patch(`/api/admin/picklists/system/${id}`, { label: a })).status).toBe(200);
    expect(await prisma.auditLog.count()).toBe(before);
  });

  it('deactivating drops it from new forms, existing requests keep it, and it can come back', async () => {
    const midMarket = await itemId('business_unit', 'Mid-Market');
    expect(names((await form()).businessUnits)).toContain('Mid-Market');
    await ada.patch(`/api/admin/picklists/business_unit/${midMarket}`, { isActive: false });
    expect(names((await form()).businessUnits)).not.toContain('Mid-Market');
    expect((await list('business_unit')).items.find((i) => i.id === midMarket)?.isActive).toBe(false);
    await ada.patch(`/api/admin/picklists/business_unit/${midMarket}`, { isActive: true });
    expect(names((await form()).businessUnits)).toContain('Mid-Market');
  });

  it('keeps one active business unit and one active region, because the form requires them', async () => {
    const regions = (await list('region')).items;
    for (const r of regions.slice(0, -1)) {
      expect((await ada.patch(`/api/admin/picklists/region/${r.id}`, { isActive: false })).status).toBe(200);
    }
    const last = regions.at(-1)!;
    const res = await ada.patch(`/api/admin/picklists/region/${last.id}`, { isActive: false });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/at least one active region/);
    expect((await form()).regions).toHaveLength(1);
    // Optional lists may be emptied.
    for (const s of (await list('system')).items) {
      expect((await ada.patch(`/api/admin/picklists/system/${s.id}`, { isActive: false })).status).toBe(200);
    }
  });

  it('answers 404 for an item that is not in that list', async () => {
    const regionId = await itemId('region', (await labels('region'))[0]!);
    expect((await ada.patch(`/api/admin/picklists/system/${regionId}`, { label: 'Nope' })).status).toBe(404);
    expect((await ada.patch('/api/admin/picklists/system/not-an-id', { label: 'Nope' })).status).toBe(404);
    expect((await ada.patch(`/api/admin/picklists/system/${regionId}`, {})).status).toBe(400); // nothing to change
    expect((await ada.del(`/api/admin/picklists/system/${regionId}`)).status).toBe(404);
  });
});

describe('reorder', () => {
  it('sets the order shown on the form and refuses a stale or invalid order', async () => {
    const items = (await list('system')).items;
    const reversed = [...items].reverse().map((i) => i.id);
    const res = await ada.post('/api/admin/picklists/system/reorder', { ids: reversed });
    expect(res.status).toBe(200);
    expect(names((res.body as PicklistDetail).items)).toEqual([...items].reverse().map((i) => i.label));
    expect(names((await form()).systems)).toEqual([...items].reverse().map((i) => i.label));
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: 'picklist.reorder' } })).diff).toEqual({
      list: 'system',
    });

    expect((await ada.post('/api/admin/picklists/system/reorder', { ids: reversed.slice(1) })).status).toBe(
      409,
    ); // one missing
    expect(
      (await ada.post('/api/admin/picklists/system/reorder', { ids: [...reversed, reversed[0]] })).status,
    ).toBe(409); // repeat
    const other = await itemId('region', (await labels('region'))[0]!);
    expect(
      (await ada.post('/api/admin/picklists/system/reorder', { ids: [...reversed.slice(1), other] })).status,
    ).toBe(409);
    expect((await ada.post('/api/admin/picklists/system/reorder', { ids: [] })).status).toBe(400);
    expect((await ada.post('/api/admin/picklists/function/reorder', { ids: reversed })).status).toBe(404);
  });
});

describe('Function definitions', () => {
  it('edits what a Function means, which reaches the form, and keeps its name, place and other settings', async () => {
    const support = await itemId('function', 'Support');
    const before = await prisma.picklistItem.findUniqueOrThrow({ where: { id: support } });

    const res = await ada.patch(`/api/admin/picklists/function/${support}`, {
      description: 'Owns case handling and agent tooling for merchants.',
      examples: ['Add a field to the ticket sidebar', 'Fix a macro'],
      confusedWith: 'Onboarding, before go-live.',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      label: 'Support',
      description: 'Owns case handling and agent tooling for merchants.',
      examples: ['Add a field to the ticket sidebar', 'Fix a macro'],
      confusedWith: 'Onboarding, before go-live.',
    });
    expect(res.body).not.toHaveProperty('oneLineDefinition');

    // The form shows the definition and the first two examples.
    const fn = (await form()).functions.find((f: { label: string }) => f.label === 'Support');
    expect(fn.definition).toBe('Owns case handling and agent tooling for merchants.');
    expect(fn.examples).toEqual(['Add a field to the ticket sidebar', 'Fix a macro']);
    const full = await ada.patch(`/api/admin/picklists/function/${support}`, {
      examples: ['One', 'Two', 'Three'],
    });
    expect(full.status).toBe(200);
    const plain = (await form()).functions.find((f: { label: string }) => f.label === 'Support');
    expect(plain.definition).toBe('Owns case handling and agent tooling for merchants.');
    expect(plain.examples).toEqual(['One', 'Two']);

    const after = await prisma.picklistItem.findUniqueOrThrow({ where: { id: support } });
    expect(after).toMatchObject({ label: 'Support', sort: before.sort, isActive: true });
    expect(after.metadata).toMatchObject({ group: (before.metadata as { group?: string }).group });

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'function.update' } });
    expect(audit.diff).toMatchObject({
      function: 'Support',
      description: { to: 'Owns case handling and agent tooling for merchants.' },
    });
  });

  it('can clear the optional wording, and a no-op writes nothing', async () => {
    const id = await itemId('function', 'Billing');
    await ada.patch(`/api/admin/picklists/function/${id}`, { confusedWith: 'Support' });
    const cleared = await ada.patch(`/api/admin/picklists/function/${id}`, { confusedWith: '' });
    expect(cleared.body).toMatchObject({ confusedWith: null });
    const before = await prisma.auditLog.count();
    await ada.patch(`/api/admin/picklists/function/${id}`, { confusedWith: null });
    expect(await prisma.auditLog.count()).toBe(before);
  });

  it('cannot rename, deactivate or delete a Function, and rejects empty or oversized wording', async () => {
    const id = await itemId('function', 'Billing');
    expect((await ada.patch(`/api/admin/picklists/function/${id}`, { label: 'Money' })).status).toBe(400); // nothing it may change
    expect((await ada.patch(`/api/admin/picklists/function/${id}`, { isActive: false })).status).toBe(400);
    expect((await ada.patch(`/api/admin/picklists/function/${id}`, { description: '   ' })).status).toBe(400);
    expect(
      (await ada.patch(`/api/admin/picklists/function/${id}`, { examples: ['a', 'b', 'c', 'd', 'e', 'f'] }))
        .status,
    ).toBe(400);
    expect(
      (await ada.patch(`/api/admin/picklists/function/${id}`, { confusedWith: 'x'.repeat(401) })).status,
    ).toBe(400);
    expect((await ada.del(`/api/admin/picklists/function/${id}`)).status).toBe(404);
    expect((await prisma.picklistItem.findUniqueOrThrow({ where: { id } })).label).toBe('Billing');
    await pick(prisma, 'function', 'Billing'); // still found by its original name
  });
});
