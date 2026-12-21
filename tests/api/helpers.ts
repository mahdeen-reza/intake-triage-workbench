import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/lib/env';
import { createLogger } from '../../src/lib/logger';
import { seedReferenceData } from '../../src/server/seed/reference';
import { TEST_DATABASE_URL } from './testDb';

export const SSO = 'X-Auth-Request-Email';
export const PICKLISTS = path.resolve(process.cwd(), 'seed/picklists/picklists.json');

/** Production-mode app: identity only via the SSO header, exactly as in production. */
export function prodApp(
  prisma: PrismaClient,
  overrides: Record<string, string> = {},
  rateLimitPerMinute?: number,
  voteRateLimitPerMinute = 10_000,
) {
  const env = loadEnv({ DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: 'production', ...overrides });
  return createApp({
    env,
    prisma,
    logger: createLogger('silent'),
    rateLimitPerMinute,
    voteRateLimitPerMinute,
  });
}

export async function seedReference(prisma: PrismaClient) {
  await seedReferenceData(prisma, PICKLISTS);
}

export async function makeUser(
  prisma: PrismaClient,
  email: string,
  role: 'employee' | 'pm' | 'admin' = 'employee',
  department: string | null = null,
) {
  return prisma.user.create({ data: { email, name: email.split('@')[0], role, department } });
}

export async function pick(prisma: PrismaClient, list: string, label: string) {
  return (await prisma.picklistItem.findUniqueOrThrow({ where: { list_label: { list, label } } })).id;
}
