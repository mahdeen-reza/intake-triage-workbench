/** Brand status colors for board column dots and status pills (UI refresh spec). */
const COLORS: Record<string, string> = {
  under_review: 'var(--status-review)',
  in_triage: 'var(--status-review)',
  submitted: 'var(--status-review)',
  needs_info: 'var(--status-review)',
  accepted: 'var(--status-accepted)',
  approved: 'var(--status-accepted)',
  planned: 'var(--status-planned)',
  in_progress: 'var(--status-progress)',
  delivered: 'var(--status-delivered)',
  cancelled: 'var(--status-cancelled)',
  rejected: 'var(--status-declined)',
  duplicate: 'var(--status-declined)',
  merged: 'var(--status-declined)',
  archived: 'var(--status-declined)',
};

export const statusColor = (id: string): string => COLORS[id] ?? 'var(--status-declined)';
