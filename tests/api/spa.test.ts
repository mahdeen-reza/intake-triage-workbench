import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { loadEnv } from '../../src/lib/env';
import { createLogger } from '../../src/lib/logger';
import { createTestPrisma, TEST_DATABASE_URL } from './testDb';

const prisma = createTestPrisma();
const webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'is-intake-web-'));
fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><div id="root"></div>');
fs.mkdirSync(path.join(webDir, 'assets'));
fs.writeFileSync(path.join(webDir, 'assets', 'app.js'), 'console.log(1)');

const app = createApp({
  env: loadEnv({ DATABASE_URL: TEST_DATABASE_URL, NODE_ENV: 'production' }),
  prisma,
  logger: createLogger('silent'),
  webDir,
});

afterAll(async () => {
  await prisma.$disconnect();
  fs.rmSync(webDir, { recursive: true, force: true });
});

describe('built SPA serving', () => {
  it('serves static assets', async () => {
    const res = await request(app).get('/assets/app.js');
    expect(res.status).toBe(200);
    expect(res.text).toContain('console.log');
  });

  it('serves index.html for client-side routes (GET deep link)', async () => {
    const res = await request(app).get('/triage/123');
    expect(res.status).toBe(200);
    expect(res.text).toContain('id="root"');
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('does not answer non-GET requests with the SPA', async () => {
    const res = await request(app).post('/triage/123');
    expect(res.status).toBe(404);
  });

  it('never serves the SPA for unknown /api paths', async () => {
    const res = await request(app).get('/api/unknown').set('X-Auth-Request-Email', 'jane.doe@example.com');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });
});
