// @selftest own-step
import assert from 'node:assert/strict';
import { matchesProposalSource, proposalSourceFilter } from '../lib/proposal-source-filter';

const kinds = ['log', 'report', 'summary'];
assert.deepEqual(kinds.filter((k) => matchesProposalSource(k, 'all')), kinds);
assert.deepEqual(kinds.filter((k) => matchesProposalSource(k, 'structured')), ['log', 'report']);
assert.deepEqual(kinds.filter((k) => matchesProposalSource(k, 'summary')), ['summary']);
assert.equal(proposalSourceFilter('unrecognized'), 'all');
assert.equal(proposalSourceFilter(['summary']), 'all');
assert.equal(proposalSourceFilter('summary'), 'summary');
console.log('proposal source filter: 6 checks passed');
