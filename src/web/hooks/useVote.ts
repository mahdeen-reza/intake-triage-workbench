import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { BoardIdea } from '../../lib/schema/request';
import type { VoteResult } from '../../lib/schema/board';
import { api } from '../lib/api';

/** Put the server's new count and the viewer's state on every cached copy of this idea. */
function applyVote(queryClient: QueryClient, result: VoteResult) {
  const patch = (idea: BoardIdea): BoardIdea =>
    idea.refCode === result.refCode
      ? { ...idea, voteCount: result.voteCount, viewerHasVoted: result.viewerHasVoted }
      : idea;
  const patchList = (data: { ideas: BoardIdea[] } | undefined) =>
    data ? { ...data, ideas: data.ideas.map(patch) } : data;
  queryClient.setQueriesData<{ ideas: BoardIdea[] }>({ queryKey: ['board'] }, patchList);
  queryClient.setQueriesData<{ ideas: BoardIdea[] }>({ queryKey: ['search-ideas'] }, patchList);
  queryClient.setQueryData<{ idea: BoardIdea }>(['idea', result.refCode], (data) =>
    data ? { idea: patch(data.idea) } : data,
  );
  // My requests shows vote counts on the submitter's own published ideas.
  void queryClient.invalidateQueries({ queryKey: ['my-requests'] });
}

/** Upvote or remove your vote on a published idea. The server decides who votes: always you. */
export function useVote(refCode: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vote: boolean) =>
      api<VoteResult>(`/api/ideas/${refCode}/vote`, { method: vote ? 'POST' : 'DELETE' }),
    onSuccess: (result) => applyVote(queryClient, result),
  });
}
