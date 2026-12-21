import { describe, expect, it } from 'vitest';
import { authorize, capabilities, ACTIONS } from '../../src/server/auth/authorize';

const employee = { role: 'employee' as const, isActive: true };
const pm = { role: 'pm' as const, isActive: true };
const admin = { role: 'admin' as const, isActive: true };

describe('authorize — role matrix (BUILD_SPEC "Scope, roles and requirements")', () => {
  it('employees can use the board, vote, submit and see their own requests only', () => {
    expect(capabilities(employee)).toEqual(['board.view', 'vote.cast', 'request.submit', 'request.view_own']);
    expect(authorize(employee, 'triage.view')).toBe(false);
    expect(authorize(employee, 'dashboard.view')).toBe(false);
    expect(authorize(employee, 'admin.manage')).toBe(false);
  });

  it('PMs add the triage workbench, decisions and dashboard, but not admin', () => {
    for (const action of ['triage.view', 'triage.decide', 'dashboard.view'] as const) {
      expect(authorize(pm, action)).toBe(true);
    }
    expect(authorize(pm, 'admin.manage')).toBe(false);
  });

  it('admins can do everything', () => {
    expect(capabilities(admin)).toEqual([...ACTIONS]);
  });

  it('inactive users can do nothing', () => {
    for (const action of ACTIONS) {
      expect(authorize({ role: 'admin', isActive: false }, action)).toBe(false);
    }
  });
});
