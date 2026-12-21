/**
 * Resource-level authorization for requests (CLAUDE.md "Privacy"). Decides WHICH projection a viewer
 * may receive for one request; routes never hand a raw row to the client.
 *   pm / admin            -> "pm"     (everything, including PM-only fields)
 *   requester (own row)   -> "owner"  (their own answers, private ones included; no PM-only fields)
 *   anyone, published     -> "board"  (allowlist, private answers removed)
 *   otherwise             -> null     (respond 404, so unpublished requests are not even confirmed to exist)
 * Drafts belong to their author alone: nobody else, PMs included, sees one until it is submitted.
 */
import type { Principal } from '../auth/authorize';
import { authorize } from '../auth/authorize';

export type Viewer = Principal & { id: string };
export type ProjectionKind = 'pm' | 'owner' | 'board';

export function requestProjectionFor(
  viewer: Viewer,
  request: { requesterId: string; isPublished: boolean; deletedAt: Date | null; status: string },
): ProjectionKind | null {
  if (!viewer.isActive || request.deletedAt) return null;
  if (request.status === 'draft') {
    return request.requesterId === viewer.id && authorize(viewer, 'request.view_own') ? 'owner' : null;
  }
  if (authorize(viewer, 'triage.view')) return 'pm';
  if (request.requesterId === viewer.id && authorize(viewer, 'request.view_own')) return 'owner';
  if (request.isPublished && authorize(viewer, 'board.view')) return 'board';
  return null;
}
