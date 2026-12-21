/**
 * Votes (CLAUDE.md "Votes"): one active vote per (request, user), written only by the server for the
 * signed-in user, only on published ideas. Voting twice counts once (unique key + ON CONFLICT DO NOTHING).
 * Removing a vote deletes the row and writes audit_log. requests.vote_count is kept by a database trigger.
 * Votes never change a status or move a card.
 */
import type { PrismaClient } from '@prisma/client';
import type { VoteResult } from '../../lib/schema/board';
import type { AuthUser } from '../auth/middleware';
import { BOARD_CLOSED_STATUSES } from '../../lib/schema/request';
import { boardWhere } from '../requests/projections';

/**
 * null = no published idea with this reference (unpublished, draft, deleted or unknown: all look the same).
 * 'closed' = rejected, cancelled or merged: no vote changes, neither add nor remove.
 */
export async function setVote(
  prisma: PrismaClient,
  user: AuthUser,
  refCode: string,
  vote: boolean,
): Promise<VoteResult | null | 'closed'> {
  return prisma.$transaction(async (tx) => {
    const idea = await tx.request.findFirst({
      where: { ...boardWhere, refCode },
      select: { id: true, status: true },
    });
    if (!idea) return null;
    if ((BOARD_CLOSED_STATUSES as readonly string[]).includes(idea.status)) return 'closed';
    if (vote) {
      await tx.vote.createMany({ data: [{ requestId: idea.id, userId: user.id }], skipDuplicates: true });
    } else {
      const removed = await tx.vote.deleteMany({ where: { requestId: idea.id, userId: user.id } });
      if (removed.count > 0) {
        await tx.auditLog.create({
          data: {
            actorId: user.id,
            action: 'vote.remove',
            entity: 'request',
            entityId: idea.id,
            diff: { refCode },
          },
        });
      }
    }
    const { voteCount } = await tx.request.findUniqueOrThrow({
      where: { id: idea.id },
      select: { voteCount: true },
    });
    return { refCode, voteCount, viewerHasVoted: vote };
  });
}
