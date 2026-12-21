/**
 * Admin console data. Every change answers with the fresh row (or list); lists are refetched after a change so the
 * page never shows a stale role or state. Errors carry the server's own message, which is written for people.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AiAdminState,
  UpdateAiSettingsBody,
  AdminCycle,
  AuditList,
  AdminUser,
  AdminUserList,
  CreateCycleBody,
  CreateItemBody,
  CreateUserBody,
  PicklistDetail,
  PicklistItem,
  PicklistSummary,
  UpdateCycleBody,
  UpdateFunctionBody,
  UpdateItemBody,
  UpdateUserBody,
} from '../../lib/schema/admin';
import { api, ApiError } from '../lib/api';
import { getDevUser } from '../lib/devUser';

export function useAdminUsers(search: string) {
  return useQuery({
    queryKey: ['admin-users', search],
    queryFn: () => api<AdminUserList>(`/api/admin/users${search ? `?${search}` : ''}`),
    placeholderData: keepPreviousData,
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateUserBody }) =>
      api<AdminUser>(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
  });
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateUserBody) =>
      api<AdminUser>('/api/admin/users', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
  });
}

// ------------------------------------------------------------------------------------------------
// Planning cycles
// ------------------------------------------------------------------------------------------------

/** Everything that shows quarters, so a change here is visible there without a reload. */
function refreshCycleViews(queryClient: ReturnType<typeof useQueryClient>) {
  for (const key of ['admin-cycles', 'form-options', 'cutoff', 'triage-options', 'dashboard']) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export function useAdminCycles() {
  return useQuery({
    queryKey: ['admin-cycles'],
    queryFn: () => api<{ cycles: AdminCycle[] }>('/api/admin/cycles'),
  });
}

export function useCreateCycle() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCycleBody) =>
      api<AdminCycle>('/api/admin/cycles', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => refreshCycleViews(queryClient),
  });
}

export function useUpdateCycle() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateCycleBody }) =>
      api<AdminCycle>(`/api/admin/cycles/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSettled: () => refreshCycleViews(queryClient),
  });
}

// ------------------------------------------------------------------------------------------------
// Picklists
// ------------------------------------------------------------------------------------------------

/** The request form and the workbench read these lists, so a change here refreshes them too. */
function refreshPicklistViews(queryClient: ReturnType<typeof useQueryClient>, list: string) {
  for (const key of ['admin-picklists', 'admin-picklist', 'form-options', 'triage-options']) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
  void list;
}

export function useAdminPicklists() {
  return useQuery({
    queryKey: ['admin-picklists'],
    queryFn: () => api<{ lists: PicklistSummary[] }>('/api/admin/picklists'),
  });
}

export function useAdminPicklist(list: string) {
  return useQuery({
    queryKey: ['admin-picklist', list],
    queryFn: () => api<PicklistDetail>(`/api/admin/picklists/${list}`),
  });
}

export function useCreateItem(list: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateItemBody) =>
      api<PicklistItem>(`/api/admin/picklists/${list}`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => refreshPicklistViews(queryClient, list),
  });
}

export function useUpdateItem(list: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateItemBody | UpdateFunctionBody }) =>
      api<PicklistItem>(`/api/admin/picklists/${list}/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSettled: () => refreshPicklistViews(queryClient, list),
  });
}

export function useReorderItems(list: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) =>
      api<PicklistDetail>(`/api/admin/picklists/${list}/reorder`, {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }),
    onSettled: () => refreshPicklistViews(queryClient, list),
  });
}

// ------------------------------------------------------------------------------------------------
// Audit log
// ------------------------------------------------------------------------------------------------

export function useAuditLog(search: string) {
  return useQuery({
    queryKey: ['admin-audit', search],
    queryFn: () => api<AuditList>(`/api/admin/audit${search ? `?${search}` : ''}`),
    placeholderData: keepPreviousData,
  });
}

/**
 * Downloads the filtered log as a CSV file. A plain link would not carry the local dev identity header, so this
 * fetches the file and hands it to the browser; the server's own message is shown when it refuses.
 */
export function useAuditExport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (search: string) => {
      const headers = new Headers();
      const devUser = getDevUser();
      if (devUser) headers.set('X-Dev-User', devUser);
      const res = await fetch(`/api/admin/audit/export.csv${search ? `?${search}` : ''}`, {
        headers,
        credentials: 'same-origin',
      });
      if (!res.ok) {
        let message = `The export failed (${res.status}).`;
        try {
          const body = (await res.json()) as { error?: unknown };
          if (typeof body.error === 'string') message = body.error;
        } catch {
          // not JSON
        }
        throw new ApiError(res.status, message);
      }
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'audit-log.csv';
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    },
    // The export is itself an entry in the log.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['admin-audit'] }),
  });
}

// ------------------------------------------------------------------------------------------------
// AI settings
// ------------------------------------------------------------------------------------------------

export function useAiAdmin() {
  return useQuery({ queryKey: ['admin-ai'], queryFn: () => api<AiAdminState>('/api/admin/ai') });
}

export function useUpdateAi() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateAiSettingsBody) =>
      api<AiAdminState>('/api/admin/ai', { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (state) => {
      queryClient.setQueryData(['admin-ai'], state);
      void queryClient.invalidateQueries({ queryKey: ['triage-detail'] });
    },
  });
}
