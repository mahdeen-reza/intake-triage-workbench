import { describe, expect, it } from 'vitest';
import { computeGaps } from '../../src/server/requests/gaps';

const complete = {
  functionId: 'f',
  confirmedFunctionId: null,
  timingKind: 'none' as const,
  type: 'new' as const,
  existingWorkUnknown: false,
  status: 'submitted' as const,
};

describe('gap rules (Standard v2 §6)', () => {
  it('a complete request has no gaps', () => {
    expect(computeGaps(complete)).toEqual([]);
  });

  it('Function "Not sure" is a gap until a PM confirms one', () => {
    expect(computeGaps({ ...complete, functionId: null })).toEqual(['function_not_sure']);
    expect(computeGaps({ ...complete, functionId: null, confirmedFunctionId: 'f2' })).toEqual([]);
  });

  it('Timing Unknown is a gap; No deadline is not', () => {
    expect(computeGaps({ ...complete, timingKind: 'unknown' })).toEqual(['timing_unknown']);
    expect(computeGaps({ ...complete, timingKind: 'none' })).toEqual([]);
  });

  it('existing work Unknown is a gap only for scope changes and reprioritizations', () => {
    expect(computeGaps({ ...complete, type: 'scope_change', existingWorkUnknown: true })).toEqual([
      'existing_work_unknown',
    ]);
    expect(computeGaps({ ...complete, type: 'reprioritization', existingWorkUnknown: true })).toEqual([
      'existing_work_unknown',
    ]);
    expect(computeGaps({ ...complete, type: 'new', existingWorkUnknown: true })).toEqual([]);
  });

  it('an open needs-info question is a gap', () => {
    expect(computeGaps({ ...complete, status: 'needs_info' })).toEqual(['open_question']);
  });

  it('reports several gaps in a stable order', () => {
    expect(
      computeGaps({
        ...complete,
        functionId: null,
        timingKind: 'unknown',
        type: 'scope_change',
        existingWorkUnknown: true,
        status: 'needs_info',
      }),
    ).toEqual(['function_not_sure', 'timing_unknown', 'existing_work_unknown', 'open_question']);
  });
});
