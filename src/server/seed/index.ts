import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../lib/env';
import type { Logger } from '../../lib/logger';
import { seedReferenceData } from './reference';
import { seedDemoData } from './demo';

const SEED_DIR = path.resolve(process.cwd(), 'seed');

/** Runs on every start: reference data always (insert-missing), demo data only when SEED_DEMO_DATA=true. */
export async function runStartupSeed(prisma: PrismaClient, env: Env, logger: Logger): Promise<void> {
  const reference = await seedReferenceData(prisma, path.join(SEED_DIR, 'picklists/picklists.json'));
  logger.info(reference, 'reference data seeded');
  if (env.SEED_DEMO_DATA) {
    const demo = await seedDemoData(prisma, path.join(SEED_DIR, 'demo/demo_requests.json'));
    logger.info(demo, 'demo data seeded');
  }
}
