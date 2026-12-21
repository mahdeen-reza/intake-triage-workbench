/**
 * Who is calling? Pure decision logic, no I/O (tested in tests/unit/identity.test.ts).
 *
 * Production: identity comes ONLY from the platform SSO header X-Auth-Request-Email.
 * Development/test (devAuth): if no SSO header, use the dev switcher header, else DEV_USER_EMAIL.
 * The SSO header always wins, so behind the platform proxy the dev path can never be used.
 */
export type IdentityInput = {
  ssoEmail?: string | null;
  ssoUser?: string | null;
  devUser?: string | null;
};

export type IdentityConfig = {
  allowedDomain: string;
  devAuth: boolean;
  devDefaultEmail: string;
};

export type IdentityResult =
  | { ok: true; email: string; externalId: string | null; source: 'sso' | 'dev' }
  | { ok: false; status: 401 | 403; error: string };

const EMAIL = /^[^@\s]+@([^@\s]+)$/;

function clean(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

export function resolveIdentity(input: IdentityInput, config: IdentityConfig): IdentityResult {
  let email = clean(input.ssoEmail);
  let source: 'sso' | 'dev' = 'sso';
  const externalId = (input.ssoUser ?? '').trim() || null;

  if (!email) {
    if (!config.devAuth) return { ok: false, status: 401, error: 'Not signed in' };
    email = clean(input.devUser) || clean(config.devDefaultEmail);
    source = 'dev';
    if (!email)
      return { ok: false, status: 401, error: 'Not signed in (set DEV_USER_EMAIL for local development)' };
  }

  const match = EMAIL.exec(email);
  if (!match || match[1] !== config.allowedDomain.toLowerCase()) {
    return { ok: false, status: 403, error: 'Access is limited to company accounts' };
  }

  return { ok: true, email, externalId: source === 'sso' ? externalId : null, source };
}

/** "mary-kate.o.brien@x" -> "Mary-Kate O Brien". SSO gives no display name, so we derive one. */
export function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  return local
    .split(/[._]+/)
    .filter(Boolean)
    .map((part) =>
      part
        .split('-')
        .map((p) => (p ? p[0]!.toUpperCase() + p.slice(1) : p))
        .join('-'),
    )
    .join(' ');
}
