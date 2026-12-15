export type ProposalSourceFilter = 'all' | 'structured' | 'summary';

export function proposalSourceFilter(value: unknown): ProposalSourceFilter {
  return value === 'structured' || value === 'summary' ? value : 'all';
}

export function matchesProposalSource(kind: string, filter: ProposalSourceFilter): boolean {
  if (filter === 'summary') return kind === 'summary';
  if (filter === 'structured') return kind === 'log' || kind === 'report';
  return true;
}
