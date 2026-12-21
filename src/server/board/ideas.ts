/**
 * Loading published ideas in the board projection, the same way for the idea board, search-first, the
 * public idea view and vote responses. `boardWhere` is always applied here, whatever the caller passes.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { BoardIdea } from '../../lib/schema/request';
import { loadLookups, type Lookups } from '../requests/lookups';
import { boardSelect, boardWhere, toBoardIdea } from '../requests/projections';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Votes on requests a PM confirmed as duplicates of each idea (BUILD_SPEC: a duplicate keeps its own
 * votes and the original shows both counts).
 */
async function duplicateVotes(db: Db, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const groups = await db.request.groupBy({
    by: ['duplicateOfId'],
    where: { duplicateOfId: { in: ids }, status: 'duplicate', deletedAt: null },
    _sum: { voteCount: true },
  });
  return new Map(groups.map((g) => [g.duplicateOfId!, g._sum.voteCount ?? 0]));
}

export async function loadBoardIdeas(
  db: Db,
  viewerId: string,
  where: Prisma.RequestWhereInput,
  orderBy: Prisma.RequestOrderByWithRelationInput[] = [],
  lookups?: Lookups,
): Promise<Array<BoardIdea & { id: string }>> {
  const [rows, labels] = await Promise.all([
    db.request.findMany({
      where: { AND: [boardWhere, where] },
      select: { ...boardSelect, votes: { where: { userId: viewerId }, select: { id: true } } },
      orderBy,
    }),
    lookups ?? loadLookups(db as PrismaClient),
  ]);
  const dupes = await duplicateVotes(
    db,
    rows.map((r) => r.id),
  );
  // `id` stays server-side: callers use it to keep search order, then drop it (see withoutId).
  return rows.map(({ votes, ...r }) => ({
    ...toBoardIdea(r, labels, votes.length > 0, dupes.get(r.id) ?? 0),
    id: r.id,
  }));
}

export const withoutId = ({ id: _id, ...idea }: BoardIdea & { id: string }): BoardIdea => idea;

export async function loadBoardIdea(db: Db, viewerId: string, refCode: string): Promise<BoardIdea | null> {
  const [idea] = await loadBoardIdeas(db, viewerId, { refCode });
  return idea ? withoutId(idea) : null;
}
