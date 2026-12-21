import type { PrismaClient } from '@prisma/client';

/** New requests no PM has picked up yet (status "submitted"), for the count beside Review queue in the sidebar. */
export async function countAwaitingReview(prisma: PrismaClient): Promise<number> {
  return prisma.request.count({ where: { status: 'submitted', deletedAt: null } });
}
