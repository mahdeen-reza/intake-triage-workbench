import { getDevUser } from './devUser';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Parsed JSON error body, when the server sent one (e.g. validation issues). */
    public readonly body: unknown = null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** JSON fetch against our own /api. Errors carry the server's message and status. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const devUser = getDevUser();
  if (devUser) headers.set('X-Dev-User', devUser);
  if (init.body) headers.set('Content-Type', 'application/json');

  const res = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let body: unknown = null;
    try {
      body = await res.json();
      const error = (body as { error?: unknown }).error;
      if (typeof error === 'string') message = error;
    } catch {
      // non-JSON error body
    }
    throw new ApiError(res.status, message, body);
  }
  return (await res.json()) as T;
}
