import type { AiCompletionRequest, AiCompletionResult, AiProvider } from '../types';

/** Counts every model call (including a retry) for the monthly budget. A failed call still counts: it cost time or money. */
export class CountingProvider implements AiProvider {
  readonly name: string;
  readonly model: string;

  constructor(
    private readonly inner: AiProvider,
    private readonly onCall: () => void | Promise<void>,
  ) {
    this.name = inner.name;
    this.model = inner.model;
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    try {
      await this.onCall();
    } catch {
      // Counting must never stop a call; the budget check happens before a job starts.
    }
    return this.inner.complete(request);
  }
}
