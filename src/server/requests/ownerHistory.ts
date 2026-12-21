import type { OwnerHistoryStep, RequestStatus } from '../../lib/schema/request';

/**
 * The requester's dated timeline: status moves and publish/unpublish, oldest first. Only time, kind and
 * status leave the server: no actors, comments or reasons.
 */
export function ownerHistory(input: {
  submittedAt: Date | null;
  isPublished: boolean;
  publishedAt: Date | null;
  statusEvents: Array<{ toStatus: RequestStatus; createdAt: Date }>;
  publishChanges: Array<{ newValue: unknown; createdAt: Date }>;
}): OwnerHistoryStep[] {
  const steps: Array<{ time: number; step: OwnerHistoryStep }> = [];
  const add = (date: Date, rest: { kind: 'published' } | { kind: 'unpublished' }) =>
    steps.push({ time: date.getTime(), step: { at: date.toISOString(), ...rest } });

  for (const e of input.statusEvents) {
    if (e.toStatus === 'draft') continue;
    steps.push({
      time: e.createdAt.getTime(),
      step: { at: e.createdAt.toISOString(), kind: 'status', status: e.toStatus },
    });
  }
  if (input.submittedAt && !input.statusEvents.some((e) => e.toStatus === 'submitted')) {
    steps.push({
      time: input.submittedAt.getTime(),
      step: { at: input.submittedAt.toISOString(), kind: 'status', status: 'submitted' },
    });
  }
  let published = false;
  for (const c of input.publishChanges) {
    if (c.newValue === true) published = true;
    add(c.createdAt, { kind: c.newValue === true ? 'published' : 'unpublished' });
  }
  if (input.isPublished && !published && input.publishedAt) add(input.publishedAt, { kind: 'published' });

  return steps.sort((a, b) => a.time - b.time).map((s) => s.step);
}
