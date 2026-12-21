import { PrismaClient } from '@prisma/client';

/** API tests run against a dedicated database, never the dev database. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://user:password@localhost:5433/is_intake_test';

export function createTestPrisma(): PrismaClient {
  return new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
}

export async function resetTables(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE "comments", "field_changes", "status_events", "request_relations", "ai_insights", "votes",
      "request_impacts", "request_metrics", "request_teams", "request_original", "request_details", "requests",
      "planning_cycles", "picklist_items", "audit_log", "users" CASCADE`,
  );
}
