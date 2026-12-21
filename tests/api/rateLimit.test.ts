import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/lib/env';
import { createLogger } from '../../src/lib/logger';
import { createTestPrisma, resetTables, TEST_DATABASE_URL } from './testDb';
import { SSO } from './helpers';

const prisma = createTestPrisma();
const app = createApp({
  env: loadEnv({ DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: 'production' }),
  prisma,
  logger: createLogger('silent'),
  rateLimitPerMinute: 3,
});

beforeEach(async () => {
  await resetTables(prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe('per-user API rate limit', () => {
  it('answers 429 with a JSON message once a user exceeds the limit', async () => {
    const user = 'busy.person@example.com';
    for (let i = 0; i < 3; i++) {
      expect((await request(app).get('/api/me').set(SSO, user)).status).toBe(200);
    }
    const blocked = await request(app).get('/api/me').set(SSO, user);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/too many requests/i);
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('counts each user separately', async () => {
    for (let i = 0; i < 4; i++) await request(app).get('/api/me').set(SSO, 'first@example.com');
    expect((await request(app).get('/api/me').set(SSO, 'second@example.com')).status).toBe(200);
  });

  it('does not count unauthenticated requests or health checks', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await request(app).get('/api/me')).status).toBe(401);
      expect((await request(app).get('/api/health')).status).toBe(200);
    }
  });
});
