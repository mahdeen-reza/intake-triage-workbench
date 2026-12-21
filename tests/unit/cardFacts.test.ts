import { describe, expect, it } from 'vitest';
import type { BoardIdea } from '../../src/lib/schema/request';
import { cardFacts } from '../../src/web/components/ideas/cardFacts';

const idea: BoardIdea = {
  refCode: 'IS-REQ-0001',
  title: 'T',
  type: 'new',
  functionLabel: 'Not sure',
  businessUnits: ['Mid-Market'],
  regions: ['EMEA'],
  timing: { kind: 'none', quarter: null, date: null },
  status: 'submitted',
  plannedQuarter: null,
  ticketKeys: [],
  publicSummary: null,
  problem: null,
  desiredOutcome: null,
  expectedBenefit: null,
  requesterDepartment: 'Unknown',
  voteCount: 0,
  duplicateVoteCount: 0,
  viewerHasVoted: false,
  releasedOn: null,
  publicReason: null,
  mergedInto: null,
};

describe('cardFacts', () => {
  it('labels every chip', () => {
    expect(cardFacts(idea)).toEqual([
      'Type: New',
      'Function: Not sure',
      'Business: Mid-Market',
      'Region: EMEA',
      'Timing: No deadline',
    ]);
  });

  it('hides All and Global', () => {
    const facts = cardFacts({ ...idea, businessUnits: ['All'], regions: ['Global'] });
    expect(facts.some((f) => f.startsWith('Business:') || f.startsWith('Region:'))).toBe(false);
  });

  it('adds Planned, Released and Ticket', () => {
    const facts = cardFacts({
      ...idea,
      status: 'planned',
      plannedQuarter: 'FY28 Q1',
      ticketKeys: ['ABC-1', 'ABC-2'],
    });
    expect(facts).toContain('Planned: FY28 Q1');
    expect(facts).toContain('Ticket: ABC-1, ABC-2');
    expect(cardFacts({ ...idea, status: 'delivered', releasedOn: '2026-11-20' })).toContain(
      'Released: 20 Nov 2026',
    );
  });
});
