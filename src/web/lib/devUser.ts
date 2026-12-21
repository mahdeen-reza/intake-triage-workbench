/**
 * Local development only: which demo user to act as. The server ignores X-Dev-User unless
 * NODE_ENV is development/test, and always prefers the real SSO header.
 */
const KEY = 'is-intake.dev-user';

export function getDevUser(): string | null {
  return window.localStorage.getItem(KEY);
}

export function setDevUser(email: string | null): void {
  if (email) window.localStorage.setItem(KEY, email);
  else window.localStorage.removeItem(KEY);
}
