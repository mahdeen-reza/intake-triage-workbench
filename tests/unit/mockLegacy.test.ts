/**
 * The committed mock dataset (seed/mock/mock_requests.json, DECISIONS D32) stands in for the real legacy
 * sheet. These checks keep it importable and keep it obviously invented: no real domains, ticket keys or links.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LegacyFileSchema } from '../../src/server/admin/legacyImport/schema';
import { TICKET_KEY } from '../../src/lib/schema/triage';

const root = process.cwd();
const raw = fs.readFileSync(path.resolve(root, 'seed/mock/mock_requests.json'), 'utf8');
const records = JSON.parse(raw) as Array<Record<string, unknown>>;
const picklists = JSON.parse(
  fs.readFileSync(path.resolve(root, 'seed/picklists/picklists.json'), 'utf8'),
) as Record<string, Array<{ label: string }>>;
const labels = (list: string) => new Set((picklists[list] ?? []).map((i) => i.label));

const list = (r: Record<string, unknown>, key: string) => (r[key] as string[] | null) ?? [];

describe('mock legacy dataset', () => {
  it('parses with the importer schema: 40 rows with LEG-9xxx ids', () => {
    const parsed = LegacyFileSchema.safeParse(records);
    expect(parsed.success).toBe(true);
    expect(records).toHaveLength(40);
    for (const r of records) expect(r.legacy_id).toMatch(/^LEG-9\d{3}$/);
  });

  it('uses only active picklist labels, so the import creates no inactive items', () => {
    const fn = labels('function');
    for (const r of records) {
      for (const bu of list(r, 'business_units')) expect(labels('business_unit')).toContain(bu);
      for (const region of list(r, 'regions')) expect(labels('region')).toContain(region);
      for (const system of list(r, 'systems_impacted')) expect(labels('system')).toContain(system);
      if (r.function_primary !== null) expect(fn).toContain(r.function_primary);
    }
  });

  it('uses invented people only', () => {
    for (const r of records) {
      expect(r.requester_email).toMatch(/^[a-z]+\.[a-z]+@intake-mock\.invalid$/);
      expect(r.requester_email).not.toBe('unknown-requester@legacy.invalid');
    }
  });

  it('keeps archived and status consistent', () => {
    for (const r of records) expect(r.is_archived).toBe(r.status === 'archived');
  });

  it('uses MOCK- ticket keys, never the real project prefixes', () => {
    for (const r of records) {
      for (const key of list(r, 'ticket_keys')) {
        expect(key).toMatch(TICKET_KEY);
        expect(key).toMatch(/^MOCK-/);
      }
    }
  });

  it('has no company domain and no links other than example.invalid', () => {
    expect(raw.toLowerCase()).not.toContain('example.com');
    const urls = raw.match(/https?:\/\/[^\s"]+/g) ?? [];
    for (const url of urls) expect(url).toMatch(/^https:\/\/example\.invalid\//);
  });
});
