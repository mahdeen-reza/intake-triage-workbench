/**
 * Workbench data. Every PM action answers with the fresh TriageDetail, which replaces the cached detail;
 * lists and the idea board are refetched. A 409 (someone else changed the request) refetches the detail
 * so the PM sees the latest before trying again.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  EditBody,
  PublishBody,
  RelationBody,
  RequestPick,
  TransitionBody,
  TriageDetail,
  TriageList,
  TriageOptions,
} from '../../lib/schema/triage';
import type { OwnerRequest } from '../../lib/schema/request';
import { api, ApiError } from '../lib/api';

/** `search` = the workbench URL query string (view, queue, q, filters, closed, sort). */
export function useTriageList(search: string) {
  return useQuery({
    queryKey: ['triage', search],
    queryFn: () => api<TriageList>(`/api/triage/requests${search ? `?${search}` : ''}`),
    placeholderData: keepPreviousData,
  });
}

export function useTriageDetail(ref: string | null | undefined) {
  return useQuery({
    queryKey: ['triage-detail', ref],
    queryFn: () => api<TriageDetail>(`/api/triage/requests/${ref}`),
    enabled: Boolean(ref),
    // AI runs in the background: check back while its answer is still on the way.
    refetchInterval: (query) => {
      const ai = query.state.data?.ai;
      return ai?.enabled && (ai.summaryStatus === 'pending' || ai.relatedStatus === 'pending') ? 4000 : false;
    },
  });
}

export function useTriageOptions() {
  return useQuery({
    queryKey: ['triage-options'],
    queryFn: () => api<TriageOptions>('/api/triage/options'),
    staleTime: 5 * 60_000,
  });
}

/** Find a request to mark as the original or to link as related (3+ characters, or a reference code). */
export function useTriagePick(q: string) {
  const query = q.trim();
  return useQuery({
    queryKey: ['triage-pick', query],
    queryFn: () => api<{ requests: RequestPick[] }>(`/api/triage/search?q=${encodeURIComponent(query)}`),
    enabled: query.length >= 3,
    placeholderData: keepPreviousData,
  });
}

/** Version is added from the cached detail unless the caller passes one (board drags pass the card's). */
type WithOptionalVersion<T> = Omit<T, 'version'> & { version?: string };

export type TriageAction =
  | { kind: 'transition'; body: WithOptionalVersion<TransitionBody> }
  | { kind: 'edit'; body: WithOptionalVersion<EditBody> }
  | { kind: 'publish'; body?: WithOptionalVersion<PublishBody> }
  | { kind: 'unpublish'; body?: { version?: string } }
  | { kind: 'relation'; body: WithOptionalVersion<RelationBody> }
  | { kind: 'note'; body: { body: string } }
  | { kind: 'review'; body?: { version?: string } }
  | { kind: 'claim'; body?: { version?: string } }
  | { kind: 'ai_refresh'; body?: { version?: string } };

const ACTION_PATH: Record<TriageAction['kind'], { path: string; method: 'POST' | 'PATCH' }> = {
  transition: { path: '/transition', method: 'POST' },
  edit: { path: '', method: 'PATCH' },
  publish: { path: '/publish', method: 'POST' },
  unpublish: { path: '/unpublish', method: 'POST' },
  relation: { path: '/relations', method: 'POST' },
  note: { path: '/notes', method: 'POST' },
  review: { path: '/review', method: 'POST' },
  claim: { path: '/claim', method: 'POST' },
  ai_refresh: { path: '/ai/refresh', method: 'POST' },
};

export function useTriageAction(ref: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: TriageAction) => {
      const cached = queryClient.getQueryData<TriageDetail>(['triage-detail', ref]);
      const body = { ...(action.body ?? {}) } as Record<string, unknown>;
      if (action.kind !== 'note' && body.version === undefined) body.version = cached?.version;
      const { path, method } = ACTION_PATH[action.kind];
      return api<TriageDetail>(`/api/triage/requests/${ref}${path}`, { method, body: JSON.stringify(body) });
    },
    onSuccess: (detail) => {
      queryClient.setQueryData(['triage-detail', ref], detail);
      void queryClient.invalidateQueries({ queryKey: ['triage'] });
      void queryClient.invalidateQueries({
        queryKey: ['triage-detail'],
        predicate: (q) => q.queryKey[1] !== ref,
      });
      void queryClient.invalidateQueries({ queryKey: ['board'] });
      void queryClient.invalidateQueries({ queryKey: ['idea'] });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['triage-detail', ref] });
        void queryClient.invalidateQueries({ queryKey: ['triage'] });
      }
    },
  });
}

/** The requester answers the open needs-info question (My requests). */
export function useAnswerQuestion(ref: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (answer: string) =>
      api<{ request: OwnerRequest }>(`/api/requests/${ref}/answer`, {
        method: 'POST',
        body: JSON.stringify({ answer }),
      }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['my-requests'] }),
  });
}

/** Message for a failed action: the server's own text (it is written for people). */
export function actionError(error: unknown): string | null {
  if (!error) return null;
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

/** Board moves that need no input (drag or "Move to…"): any card, with the version shown on the card. */
export function useTriageMove() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ refCode, to, version }: { refCode: string; to: TransitionBody['to']; version: string }) =>
      api<TriageDetail>(`/api/triage/requests/${refCode}/transition`, {
        method: 'POST',
        body: JSON.stringify({ to, version }),
      }),
    onSuccess: (detail) => {
      queryClient.setQueryData(['triage-detail', detail.card.refCode], detail);
      void queryClient.invalidateQueries({ queryKey: ['board'] });
      void queryClient.invalidateQueries({ queryKey: ['idea'] });
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['triage'] }),
  });
}
