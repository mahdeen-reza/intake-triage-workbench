import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { DashboardData } from '../../lib/schema/dashboard';
import { api } from '../lib/api';

/** `search` = the dashboard URL query string (from, to, type, timing, businessUnitId, regionId, closed). */
export function useDashboard(search: string) {
  return useQuery({
    queryKey: ['dashboard', search],
    queryFn: () => api<DashboardData>(`/api/dashboard${search ? `?${search}` : ''}`),
    placeholderData: keepPreviousData,
  });
}
