import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/lib/env';

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };

describe('loadEnv', () => {
  it('enables dev auth only for NODE_ENV development or test', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'development' }).devAuth).toBe(true);
    expect(loadEnv({ ...base, NODE_ENV: 'test' }).devAuth).toBe(true);
  });

  it('is production-safe when NODE_ENV is production, blank or missing', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'production' }).devAuth).toBe(false);
    expect(loadEnv({ ...base, NODE_ENV: '' }).devAuth).toBe(false);
    expect(loadEnv({ ...base }).devAuth).toBe(false);
    expect(loadEnv({ ...base, NODE_ENV: 'staging' }).devAuth).toBe(false);
  });

  it('parses BOOTSTRAP_ADMINS into a normalised list', () => {
    expect(
      loadEnv({ ...base, BOOTSTRAP_ADMINS: ' A@example.com, b@example.com ,,' }).bootstrapAdmins,
    ).toEqual(['a@example.com', 'b@example.com']);
  });

  it('reads EXTRA_ADMINS like BOOTSTRAP_ADMINS, in its own list, and counts entries that can never sign in', () => {
    const env = loadEnv({
      ...base,
      BOOTSTRAP_ADMINS: 'a@example.com',
      EXTRA_ADMINS: ' Dan@example.com ,,typo@example.co, someone@gmail.com',
    });
    expect(env.bootstrapAdmins).toEqual(['a@example.com']);
    expect(env.extraAdmins).toEqual(['dan@example.com', 'typo@example.co', 'someone@gmail.com']);
    expect(env.invalidAdminEntries).toBe(2);
    expect(loadEnv(base).extraAdmins).toEqual([]);
    expect(loadEnv(base).invalidAdminEntries).toBe(0);
  });

  it('defaults AI to off and the domain to example.com', () => {
    const env = loadEnv(base);
    expect(env.AI_ENABLED).toBe(false);
    expect(env.ALLOWED_EMAIL_DOMAIN).toBe('example.com');
  });

  it('fails fast when DATABASE_URL is missing', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });
});
