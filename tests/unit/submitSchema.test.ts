import { describe, expect, it } from 'vitest';
import { DraftSchema, SubmitSchema } from '../../src/lib/schema/submit';

const ID = '11111111-1111-4111-8111-111111111111';
const valid = {
  title: 'Flag compromised merchant accounts',
  type: 'new',
  existingWorkRef: '',
  existingWorkUnknown: false,
  businessUnitIds: [ID],
  regionIds: [ID],
  problem: 'Support learns about compromised merchant accounts through chat, so agents miss them later.',
  desiredOutcome: 'Every agent sees a clear security flag on the account.',
  expectedBenefit: 'Lower payout fraud risk and fewer escalations to Security.',
  privateFields: [],
  functionId: ID,
  timingKind: 'none',
  targetCycleId: '',
  targetDate: '',
  timingReason: '',
};

const errors = (input: unknown) => {
  const r = SubmitSchema.safeParse(input);
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
};

describe('SubmitSchema (Standard v2 core fields)', () => {
  it('accepts a complete request and defaults the optional detail', () => {
    const r = SubmitSchema.parse(valid);
    expect(r.details).toMatchObject({ teams: [], metrics: [], impacts: [], systemIds: [] });
  });

  it('enforces the length rules that stop one-word answers', () => {
    const e = errors({
      ...valid,
      title: 'Short',
      problem: 'Time saving',
      desiredOutcome: 'In scope',
      expectedBenefit: 'x',
    });
    expect(Object.keys(e).sort()).toEqual(['desiredOutcome', 'expectedBenefit', 'problem', 'title']);
    expect(errors({ ...valid, title: 'x'.repeat(91) })).toHaveProperty('title');
    // Whitespace does not count towards the minimum.
    expect(errors({ ...valid, problem: ` ${'a'.repeat(59)}          ` })).toHaveProperty('problem');
  });

  it('needs at least one business and region', () => {
    expect(Object.keys(errors({ ...valid, businessUnitIds: [], regionIds: [] })).sort()).toEqual([
      'businessUnitIds',
      'regionIds',
    ]);
  });

  it('needs an explicit Function choice; null means "Not sure"', () => {
    expect(errors({ ...valid, functionId: null })).toEqual({});
    expect(errors({ ...valid, functionId: undefined })).toHaveProperty('functionId');
  });

  it('needs a type and a timing choice', () => {
    expect(errors({ ...valid, type: undefined, timingKind: undefined })).toEqual({
      type: 'Choose a request type.',
      timingKind: 'Choose when this is needed.',
    });
  });

  it('asks for the existing work on scope changes and reprioritizations: a reference or Unknown', () => {
    for (const type of ['scope_change', 'reprioritization']) {
      expect(errors({ ...valid, type })).toHaveProperty('existingWorkRef');
      expect(errors({ ...valid, type, existingWorkUnknown: true })).toEqual({});
      expect(errors({ ...valid, type, existingWorkRef: 'IS-REQ-0042' })).toEqual({});
      expect(errors({ ...valid, type, existingWorkRef: 'ABC-123' })).toEqual({});
      expect(
        errors({ ...valid, type, existingWorkRef: 'https://example.atlassian.net/browse/ABC-1' }),
      ).toEqual({});
      expect(errors({ ...valid, type, existingWorkRef: 'the old CPQ thing' })).toHaveProperty(
        'existingWorkRef',
      );
      expect(errors({ ...valid, type, existingWorkRef: 'ABC-1', existingWorkUnknown: true })).toHaveProperty(
        'existingWorkRef',
      );
    }
    // Not asked for new requests.
    expect(errors({ ...valid, existingWorkRef: 'anything' })).toEqual({});
  });

  it('timing: quarter needs a cycle; date needs a date and a reason of 20+ characters', () => {
    expect(errors({ ...valid, timingKind: 'unknown' })).toEqual({});
    expect(errors({ ...valid, timingKind: 'quarter' })).toHaveProperty('targetCycleId');
    expect(errors({ ...valid, timingKind: 'quarter', targetCycleId: ID })).toEqual({});
    expect(Object.keys(errors({ ...valid, timingKind: 'date' })).sort()).toEqual([
      'targetDate',
      'timingReason',
    ]);
    expect(
      errors({ ...valid, timingKind: 'date', targetDate: '2027-03-01', timingReason: 'Launch' }),
    ).toHaveProperty('timingReason');
    expect(
      errors({
        ...valid,
        timingKind: 'date',
        targetDate: '2027-03-01',
        timingReason: 'The EMEA launch starts that day.',
      }),
    ).toEqual({});
  });

  it('only the three narrative answers can be private', () => {
    expect(errors({ ...valid, privateFields: ['problem', 'expected_benefit'] })).toEqual({});
    expect(errors({ ...valid, privateFields: ['title'] })).toHaveProperty('privateFields.0');
  });

  it('optional detail: emails, showstopper justification, TMO either/or, row fields', () => {
    const d = (details: object) => errors({ ...valid, details });
    expect(d({ sponsorEmail: 'not-an-email' })).toHaveProperty('details.sponsorEmail');
    expect(d({ sponsorEmail: '' })).toEqual({});
    expect(d({ showstopperCategoryId: ID })).toHaveProperty('details.showstopperJustification');
    expect(
      d({
        showstopperCategoryId: ID,
        showstopperJustification: 'Card payments fail for every EMEA merchant.',
      }),
    ).toEqual({});
    expect(d({ tmoItemId: ID, tmoOther: 'Something else' })).toHaveProperty('details.tmoOther');
    expect(d({ teams: [{ team: '', role: 'Consulted', informed: false }] })).toHaveProperty(
      'details.teams.0.team',
    );
    expect(d({ impacts: [{ value: Number.NaN, unit: 'hours' }] })).toHaveProperty('details.impacts.0.value');
    expect(d({ impacts: [{ value: 120, unit: 'hours', period: 'per month' }] })).toEqual({});
  });

  it('impact values fit the stored DECIMAL(14,2): bounded and at most 2 decimals', () => {
    const impact = (value: number) => errors({ ...valid, details: { impacts: [{ value, unit: 'hours' }] } });
    expect(impact(999_999_999_999.99)).toEqual({});
    expect(impact(-12.5)).toEqual({});
    expect(impact(1e12)).toHaveProperty('details.impacts.0.value');
    expect(impact(1e20)).toHaveProperty('details.impacts.0.value');
    expect(impact(0.005)).toHaveProperty('details.impacts.0.value', 'Use at most 2 decimal places.');
    expect(impact(1e-7)).toHaveProperty('details.impacts.0.value');
  });

  it('removes NUL characters (pasted text can carry them; Postgres cannot store them)', () => {
    const r = SubmitSchema.parse({ ...valid, title: 'Flag\u0000 compromised accounts' });
    expect(r.title).toBe('Flag compromised accounts');
    expect(
      DraftSchema.parse({ title: 'a\u0000b', details: { teams: [{ team: 'x\u0000', role: '' }] } }),
    ).toMatchObject({
      title: 'ab',
      details: { teams: [{ team: 'x' }] },
    });
  });

  it('reports every problem at once: cross-field rules run even when other fields are invalid', () => {
    const e = errors({
      ...valid,
      title: '',
      type: 'scope_change',
      functionId: undefined,
      timingKind: 'date',
      details: { impacts: [{ value: Number.NaN, unit: 'hours' }], showstopperCategoryId: ID },
    });
    expect(Object.keys(e)).toEqual(
      expect.arrayContaining([
        'title',
        'functionId',
        'existingWorkRef',
        'targetDate',
        'timingReason',
        'details.impacts.0.value',
        'details.showstopperJustification',
      ]),
    );
  });
});

describe('DraftSchema', () => {
  it('accepts an empty or half-filled draft', () => {
    expect(DraftSchema.safeParse({}).success).toBe(true);
    expect(
      DraftSchema.safeParse({ title: 'Half', problem: 'short', type: null, functionId: null }).success,
    ).toBe(true);
    expect(DraftSchema.safeParse({ details: { showstopperCategoryId: ID } }).success).toBe(true);
  });

  it('accepts half-filled rows and half-typed emails, so a draft can be saved at any point', () => {
    const r = DraftSchema.safeParse({
      details: {
        sponsorEmail: 'dana@',
        teams: [{ team: 'Finance ops', role: '' }],
        metrics: [{ metric: '', baseline: '12' }],
        impacts: [{ value: null, unit: 'hours' }],
      },
    });
    expect(r.success).toBe(true);
    // Shapes and bounds still apply.
    expect(DraftSchema.safeParse({ details: { impacts: [{ value: 1e15, unit: '' }] } }).success).toBe(false);
  });

  it('still rejects wrong shapes and over-long text', () => {
    expect(DraftSchema.safeParse({ title: 'x'.repeat(91) }).success).toBe(false);
    expect(DraftSchema.safeParse({ type: 'urgent' }).success).toBe(false);
    expect(DraftSchema.safeParse({ businessUnitIds: ['not-a-uuid'] }).success).toBe(false);
  });
});
