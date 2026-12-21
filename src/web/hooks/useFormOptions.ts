import { useQuery } from '@tanstack/react-query';
import type { Cutoff, FormOptions } from '../../lib/schema/submit';
import { api } from '../lib/api';

export function useFormOptions() {
  return useQuery({
    queryKey: ['form-options'],
    queryFn: () => api<FormOptions>('/api/form-options'),
    staleTime: 5 * 60_000,
  });
}

export function useCutoff() {
  return useQuery({
    queryKey: ['cutoff'],
    queryFn: async () => (await api<{ cutoff: Cutoff }>('/api/planning/cutoff')).cutoff,
    staleTime: 60 * 60_000,
  });
}
