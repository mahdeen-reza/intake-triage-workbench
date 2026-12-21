import { useQuery } from '@tanstack/react-query';
import type { Action, Me } from '../../lib/schema/auth';
import { api } from '../lib/api';

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/me'), staleTime: 60_000, retry: false });
}

export function can(me: Me | undefined, action: Action): boolean {
  return !!me?.capabilities.includes(action);
}
