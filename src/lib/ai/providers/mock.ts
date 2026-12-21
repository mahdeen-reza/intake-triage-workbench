import { phrasesOf, sharedPhrases } from '../phrases';
import type { AiCompletionRequest, AiCompletionResult, AiProvider } from '../types';

export type MockResponder = (request: AiCompletionRequest) => string;

/**
 * Deterministic provider for local development, demos and tests. It reads the same JSON the real model would
 * and returns a cautious answer, so the whole pipeline runs with no credentials.
 */
export class MockProvider implements AiProvider {
  readonly name = 'mock';
  readonly model = 'mock-1';

  constructor(private readonly responder: MockResponder = defaultResponder) {}

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    return { text: this.responder(request) };
  }
}

type Candidate = { ref: string; title: string | null; problem: string | null; ticketKeys: string[] };

const textOf = (c: Candidate) => `${c.title ?? ''} ${c.problem ?? ''}`.toLowerCase();

/** The longest run of three words (each 4+ letters) that both requests contain. */
function sharedPhrase(a: Candidate, b: Candidate): string | null {
  const words = textOf(a).match(/[a-z]{4,}(?: [a-z]{4,}){2}/g) ?? [];
  const other = textOf(b);
  return words.find((w) => other.includes(w)) ?? null;
}

function defaultResponder(request: AiCompletionRequest): string {
  const input = JSON.parse(request.user) as Record<string, unknown>;

  if (input.functions) {
    const req = input.request as Record<string, string | null>;
    const requestPhrases = phrasesOf(req.title, req.problem, req.desiredOutcome, req.expectedBenefit);
    const suggestions = (
      input.functions as Array<{ name: string; definition: string | null; examples: string[] }>
    )
      .map((f) => ({ f, shared: sharedPhrases(requestPhrases, phrasesOf(f.definition, ...f.examples)) }))
      .filter((m) => m.shared.length > 0)
      .sort((a, b) => b.shared.length - a.shared.length)
      .slice(0, 2)
      .map(({ f, shared }) => ({
        function: f.name,
        requestQuote: shared[0],
        definitionQuote: shared[0],
        reason: `The request and the ${f.name} definition both mention "${shared[0]}".`,
      }));
    return JSON.stringify({ suggestions });
  }

  if (input.candidates) {
    const subject = input.subject as Candidate;
    const verdicts = (input.candidates as Candidate[]).map((c) => {
      const phrase = sharedPhrase(subject, c);
      return phrase
        ? {
            ref: c.ref,
            verdict: 'same_problem',
            sharedPhrase: phrase,
            reason: 'Describes a similar problem.',
          }
        : { ref: c.ref, verdict: 'different', sharedPhrase: null, reason: '' };
    });
    return JSON.stringify({ verdicts });
  }

  const text = (key: string) =>
    typeof input[key] === 'string' && input[key] ? (input[key] as string) : null;
  const gaps = (
    [
      ['problem', 'problem'],
      ['desired_outcome', 'desiredOutcome'],
      ['expected_benefit', 'expectedBenefit'],
    ] as const
  )
    .filter(([, key]) => !text(key))
    .map(([field]) => ({ field, issue: 'Not provided by the requester.', quote: null }));
  return JSON.stringify({
    oneLineAsk: text('title'),
    oneLineOutcome: text('desiredOutcome'),
    summary: [text('problem')].filter(Boolean),
    gaps,
    draftPublicSummary: null,
  });
}
