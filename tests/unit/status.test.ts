import { describe, expect, it } from 'vitest';
import { checkTransition, canPublish, allowedTransitions } from '../../src/server/requests/status';

const pm = { role: 'pm' as const, isRequester: false, userId: 'pm-1' };
const requester = { role: 'employee' as const, isRequester: true, userId: 'u-1' };
const base = { functionId: 'f-1', confirmedFunctionId: null, isPublished: false };

describe('status machine (CLAUDE.md "Status machine")', () => {
  it('lets the submitter submit a draft, nobody else', () => {
    expect(checkTransition({ ...base, status: 'draft' }, 'submitted', requester, {})).toMatchObject({
      ok: true,
    });
    expect(checkTransition({ ...base, status: 'draft' }, 'submitted', pm, {})).toMatchObject({ ok: false });
  });

  it('PM moves submitted to in_triage', () => {
    expect(checkTransition({ ...base, status: 'submitted' }, 'in_triage', pm, {})).toMatchObject({
      ok: true,
    });
    expect(checkTransition({ ...base, status: 'submitted' }, 'in_triage', requester, {})).toMatchObject({
      ok: false,
    });
  });

  it('needs_info requires a question', () => {
    const r = { ...base, status: 'in_triage' as const };
    expect(checkTransition(r, 'needs_info', pm, {})).toMatchObject({
      ok: false,
      error: expect.stringMatching(/question/i),
    });
    expect(checkTransition(r, 'needs_info', pm, { question: 'Which region?' })).toMatchObject({ ok: true });
  });

  it('needs_info returns to in_triage when the requester answers, or a PM moves it', () => {
    const r = { ...base, status: 'needs_info' as const };
    expect(checkTransition(r, 'in_triage', requester, { answer: 'EMEA only' })).toMatchObject({ ok: true });
    expect(checkTransition(r, 'in_triage', requester, {})).toMatchObject({ ok: false });
    expect(checkTransition(r, 'in_triage', pm, {})).toMatchObject({ ok: true });
  });

  it('approve requires a confirmed Function and assigns the approving PM', () => {
    const r = { ...base, status: 'in_triage' as const };
    expect(checkTransition(r, 'approved', pm, {})).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Function/),
    });
    expect(checkTransition(r, 'approved', pm, { confirmedFunctionId: 'f-2' })).toEqual({
      ok: true,
      updates: { status: 'approved', confirmedFunctionId: 'f-2', assignedPmId: 'pm-1' },
    });
    expect(checkTransition({ ...r, confirmedFunctionId: 'f-3' }, 'approved', pm, {})).toMatchObject({
      ok: true,
      updates: { assignedPmId: 'pm-1' },
    });
  });

  it('rejects only from submitted and in_triage; never unpublishes', () => {
    expect(checkTransition({ ...base, status: 'in_triage' }, 'rejected', pm, {})).toMatchObject({
      ok: false,
    });
    expect(
      checkTransition({ ...base, status: 'in_triage' }, 'rejected', pm, { reason: 'Out of IS scope' }),
    ).toEqual({
      ok: true,
      updates: { status: 'rejected', decisionReason: 'Out of IS scope' },
    });
    for (const from of ['approved', 'planned', 'in_progress'] as const)
      expect(checkTransition({ ...base, status: from }, 'rejected', pm, { reason: 'x' })).toMatchObject({
        ok: false,
      });
  });

  it('cancels from approved, planned and in_progress with a reason', () => {
    for (const from of ['approved', 'planned', 'in_progress'] as const) {
      expect(checkTransition({ ...base, status: from }, 'cancelled', pm, {})).toMatchObject({
        ok: false,
        error: expect.stringMatching(/reason/i),
      });
      expect(checkTransition({ ...base, status: from }, 'cancelled', pm, { reason: 'Descoped' })).toEqual({
        ok: true,
        updates: { status: 'cancelled', decisionReason: 'Descoped' },
      });
    }
  });

  it('needs a public reason to reject or cancel a published request', () => {
    const pub = { ...base, isPublished: true, status: 'in_triage' as const };
    expect(checkTransition(pub, 'rejected', pm, { reason: 'x' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/public reason/i),
    });
    expect(
      checkTransition(pub, 'rejected', pm, { reason: 'x', publicReason: 'Out of scope for IS this year.' }),
    ).toEqual({
      ok: true,
      updates: { status: 'rejected', decisionReason: 'x', publicReason: 'Out of scope for IS this year.' },
    });
    expect(
      checkTransition(pub, 'rejected', pm, { reason: 'x', publicReason: 'a'.repeat(281) }),
    ).toMatchObject({ ok: false });
    expect(checkTransition({ ...pub, status: 'approved' }, 'cancelled', pm, { reason: 'x' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/public reason/i),
    });
    expect(
      checkTransition({ ...pub, status: 'approved' }, 'cancelled', pm, {
        reason: 'x',
        publicReason: 'Dropped.',
      }),
    ).toMatchObject({ ok: true, updates: { publicReason: 'Dropped.' } });
  });

  it('ignores a public reason on an unpublished request', () => {
    expect(
      checkTransition({ ...base, status: 'in_triage' }, 'rejected', pm, { reason: 'x', publicReason: 'y' }),
    ).toEqual({ ok: true, updates: { status: 'rejected', decisionReason: 'x' } });
  });

  it('duplicate requires the original and keeps publishing as it is', () => {
    const r = { ...base, status: 'in_triage' as const, isPublished: true };
    expect(checkTransition(r, 'duplicate', pm, {})).toMatchObject({ ok: false });
    expect(checkTransition(r, 'duplicate', pm, { duplicateOfId: 'r-9' })).toEqual({
      ok: true,
      updates: { status: 'duplicate', duplicateOfId: 'r-9' },
    });
  });

  it('delivered needs a release date', () => {
    const r = { ...base, status: 'in_progress' as const };
    expect(checkTransition(r, 'delivered', pm, {})).toMatchObject({
      ok: false,
      error: expect.stringMatching(/release date/i),
    });
    expect(checkTransition(r, 'delivered', pm, { releasedOn: '2027-01-12' })).toEqual({
      ok: true,
      updates: { status: 'delivered', releasedOn: '2027-01-12' },
    });
  });

  it('planned requires a planned quarter; then in_progress, delivered', () => {
    expect(checkTransition({ ...base, status: 'approved' }, 'planned', pm, {})).toMatchObject({ ok: false });
    expect(
      checkTransition({ ...base, status: 'approved' }, 'planned', pm, { plannedCycleId: 'c-1' }),
    ).toMatchObject({
      ok: true,
      updates: { plannedCycleId: 'c-1' },
    });
    expect(checkTransition({ ...base, status: 'planned' }, 'in_progress', pm, {})).toMatchObject({
      ok: true,
    });
    expect(
      checkTransition({ ...base, status: 'in_progress' }, 'delivered', pm, { releasedOn: '2027-01-12' }),
    ).toMatchObject({
      ok: true,
    });
  });

  it('archived and delivered are terminal; nothing skips steps', () => {
    expect(allowedTransitions('archived')).toEqual([]);
    expect(allowedTransitions('delivered')).toEqual([]);
    expect(
      checkTransition({ ...base, status: 'submitted' }, 'approved', pm, { confirmedFunctionId: 'f' }),
    ).toMatchObject({ ok: false });
    expect(checkTransition({ ...base, status: 'approved' }, 'delivered', pm, {})).toMatchObject({
      ok: false,
    });
  });

  it('employees who are not the requester can never transition', () => {
    const other = { role: 'employee' as const, isRequester: false, userId: 'u-2' };
    expect(
      checkTransition({ ...base, status: 'needs_info' }, 'in_triage', other, { answer: 'x' }),
    ).toMatchObject({ ok: false });
  });
});

describe('canPublish (CLAUDE.md "Publishing")', () => {
  it('needs a public summary of 1–280 characters', () => {
    expect(canPublish({ status: 'submitted', publicSummary: null })).toMatchObject({ ok: false });
    expect(canPublish({ status: 'submitted', publicSummary: '  ' })).toMatchObject({ ok: false });
    expect(canPublish({ status: 'submitted', publicSummary: 'x'.repeat(281) })).toMatchObject({ ok: false });
    expect(canPublish({ status: 'submitted', publicSummary: 'Flag compromised accounts' })).toEqual({
      ok: true,
    });
  });

  it('is allowed from submitted onward except rejected, duplicate, cancelled and archived', () => {
    const summary = 'A short public summary';
    for (const s of [
      'submitted',
      'in_triage',
      'needs_info',
      'approved',
      'planned',
      'in_progress',
      'delivered',
    ] as const) {
      expect(canPublish({ status: s, publicSummary: summary })).toEqual({ ok: true });
    }
    for (const s of ['draft', 'rejected', 'duplicate', 'archived', 'cancelled'] as const) {
      expect(canPublish({ status: s, publicSummary: summary })).toMatchObject({ ok: false });
    }
  });
});
