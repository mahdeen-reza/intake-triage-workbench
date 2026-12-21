import type { BoardIdea } from '../../../lib/schema/request';
import { REQUEST_TYPE_LABELS } from '../../../lib/schema/request';
import { formatDate, timingText } from '../../lib/format';

const isOnly = (values: string[], only: string) => values.length === 1 && values[0] === only;

/** The labelled chips on a board card. "All" business and "Global" region add no information, so they are hidden. */
export function cardFacts(idea: BoardIdea): string[] {
  const facts = [`Type: ${REQUEST_TYPE_LABELS[idea.type]}`, `Function: ${idea.functionLabel}`];
  if (idea.businessUnits.length > 0 && !isOnly(idea.businessUnits, 'All')) {
    facts.push(`Business: ${idea.businessUnits.join(', ')}`);
  }
  if (idea.regions.length > 0 && !isOnly(idea.regions, 'Global')) {
    facts.push(`Region: ${idea.regions.join(', ')}`);
  }
  facts.push(`Timing: ${timingText(idea.timing)}`);
  if (idea.status === 'planned' && idea.plannedQuarter) facts.push(`Planned: ${idea.plannedQuarter}`);
  if (idea.status === 'delivered' && idea.releasedOn) facts.push(`Released: ${formatDate(idea.releasedOn)}`);
  if (idea.ticketKeys.length > 0) facts.push(`Ticket: ${idea.ticketKeys.join(', ')}`);
  return facts;
}
