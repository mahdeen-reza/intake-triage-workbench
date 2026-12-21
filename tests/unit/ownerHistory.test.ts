import { describe, expect, it } from 'vitest';
import { ownerHistory } from '../../src/server/requests/ownerHistory';

const d = (s: string) => new Date(`2026-01-${s}T10:00:00Z`);
const base = {
  submittedAt: null,
  isPublished: false,
  publishedAt: null,
  statusEvents: [],
  publishChanges: [],
};

describe('ownerHistory', () => {
  it('orders steps oldest first and keeps repeats', () => {
    const steps = ownerHistory({
      ...base,
      statusEvents: [
        { toStatus: 'in_triage', createdAt: d('05') },
        { toStatus: 'needs_info', createdAt: d('03') },
        { toStatus: 'submitted', createdAt: d('01') },
        { toStatus: 'in_triage', createdAt: d('09') },
      ],
    });
    expect(steps.map((s) => (s.kind === 'status' ? s.status : s.kind))).toEqual([
      'submitted',
      'needs_info',
      'in_triage',
      'in_triage',
    ]);
    expect(steps[0]).toEqual({ at: d('01').toISOString(), kind: 'status', status: 'submitted' });
  });

  it('falls back to submittedAt and publishedAt when no event exists', () => {
    const steps = ownerHistory({
      ...base,
      submittedAt: d('01'),
      isPublished: true,
      publishedAt: d('02'),
    });
    expect(steps).toEqual([
      { at: d('01').toISOString(), kind: 'status', status: 'submitted' },
      { at: d('02').toISOString(), kind: 'published' },
    ]);
  });

  it('maps publish changes to published/unpublished', () => {
    const steps = ownerHistory({
      ...base,
      isPublished: true,
      publishedAt: d('09'),
      publishChanges: [
        { newValue: true, createdAt: d('02') },
        { newValue: false, createdAt: d('04') },
        { newValue: true, createdAt: d('06') },
      ],
    });
    expect(steps.map((s) => s.kind)).toEqual(['published', 'unpublished', 'published']);
  });

  it('skips draft', () => {
    const steps = ownerHistory({ ...base, statusEvents: [{ toStatus: 'draft', createdAt: d('01') }] });
    expect(steps).toEqual([]);
  });
});
