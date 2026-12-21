import { describe, expect, it } from 'vitest';
import { resolveIdentity, nameFromEmail } from '../../src/server/auth/identity';

const prod = { allowedDomain: 'example.com', devAuth: false, devDefaultEmail: '' };
const dev = {
  allowedDomain: 'example.com',
  devAuth: true,
  devDefaultEmail: 'demo.admin@example.com',
};

describe('resolveIdentity — production (platform SSO)', () => {
  it('accepts the SSO email header, normalised to lower case', () => {
    expect(resolveIdentity({ ssoEmail: '  Jane.Doe@example.com ', ssoUser: '123' }, prod)).toEqual({
      ok: true,
      email: 'jane.doe@example.com',
      externalId: '123',
      source: 'sso',
    });
  });

  it('rejects a request with no SSO header (401)', () => {
    expect(resolveIdentity({}, prod)).toMatchObject({ ok: false, status: 401 });
  });

  it('ignores the dev switcher header entirely', () => {
    expect(resolveIdentity({ devUser: 'demo.admin@example.com' }, prod)).toMatchObject({
      ok: false,
      status: 401,
    });
  });

  it('rejects emails outside the allowed domain (403)', () => {
    expect(resolveIdentity({ ssoEmail: 'someone@gmail.com' }, prod)).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(resolveIdentity({ ssoEmail: 'x@example.com.evil.io' }, prod)).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(resolveIdentity({ ssoEmail: 'x@sub.example.com' }, prod)).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it('rejects malformed emails (403)', () => {
    expect(resolveIdentity({ ssoEmail: 'not-an-email' }, prod)).toMatchObject({ ok: false, status: 403 });
    expect(resolveIdentity({ ssoEmail: 'a@b@example.com' }, prod)).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it('treats a blank header as missing', () => {
    expect(resolveIdentity({ ssoEmail: '   ' }, prod)).toMatchObject({ ok: false, status: 401 });
  });
});

describe('resolveIdentity — local development', () => {
  it('falls back to DEV_USER_EMAIL when no header is present', () => {
    expect(resolveIdentity({}, dev)).toMatchObject({
      ok: true,
      email: 'demo.admin@example.com',
      source: 'dev',
    });
  });

  it('uses the dev switcher header when present', () => {
    expect(resolveIdentity({ devUser: 'demo.pm@example.com' }, dev)).toMatchObject({
      ok: true,
      email: 'demo.pm@example.com',
      source: 'dev',
    });
  });

  it('always prefers the SSO header over the dev switcher', () => {
    expect(
      resolveIdentity({ ssoEmail: 'real.person@example.com', devUser: 'demo.admin@example.com' }, dev),
    ).toMatchObject({ ok: true, email: 'real.person@example.com', source: 'sso' });
  });

  it('still enforces the domain for dev identities', () => {
    expect(resolveIdentity({ devUser: 'hacker@outside.invalid' }, dev)).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it('returns 401 when dev auth is on but no fallback is configured', () => {
    expect(resolveIdentity({}, { ...dev, devDefaultEmail: '' })).toMatchObject({ ok: false, status: 401 });
  });
});

describe('nameFromEmail', () => {
  it('derives a display name from the email local part', () => {
    expect(nameFromEmail('jane.doe@example.com')).toBe('Jane Doe');
    expect(nameFromEmail('mary-kate.o.brien@example.com')).toBe('Mary-Kate O Brien');
    expect(nameFromEmail('solo@example.com')).toBe('Solo');
  });
});
