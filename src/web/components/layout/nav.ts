import {
  ChartColumn,
  FilePlus2,
  Inbox,
  LayoutGrid,
  Settings,
  SquareKanban,
  type LucideIcon,
} from 'lucide-react';
import type { Action } from '../../../lib/schema/auth';

export type NavGroupId = 'requests' | 'is_team';

export type NavItem = { to: string; label: string; icon: LucideIcon; action: Action; group: NavGroupId };

export const NAV_GROUPS = [
  { id: 'requests', label: 'Requests' },
  { id: 'is_team', label: 'IS team' },
] as const;

/** Left navigation (BUILD_SPEC "UX and card design"); each item shows only if the role may open it. */
export const NAV_ITEMS: NavItem[] = [
  { to: '/submit', label: 'New request', icon: FilePlus2, action: 'request.submit', group: 'requests' },
  { to: '/requests/mine', label: 'My requests', icon: Inbox, action: 'request.view_own', group: 'requests' },
  { to: '/', label: 'Request board', icon: LayoutGrid, action: 'board.view', group: 'requests' },
  { to: '/triage', label: 'Review queue', icon: SquareKanban, action: 'triage.view', group: 'is_team' },
  { to: '/dashboard', label: 'Reports', icon: ChartColumn, action: 'dashboard.view', group: 'is_team' },
  { to: '/admin', label: 'Admin', icon: Settings, action: 'admin.manage', group: 'is_team' },
];
