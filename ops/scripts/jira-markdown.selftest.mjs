// node ops/scripts/jira-markdown.selftest.mjs: the Jira markdown fixes and the budget.

import { checkBudget, sanitizeForJira } from './lib/jira-markdown.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed += 1;
  else failed += 1;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}${!cond && detail ? `  (${detail})` : ''}`);
};

const sha = 'a'.repeat(8) + '0123456789abcdef0123456789abcdef';
const md = [
  'See [`run.ts` line 4](https://example.com/run.ts#L4) and [plain](https://example.com).',
  '',
  '| Step | Result |',
  '| --- | --- |',
  '| 0. seed | ok |',
  '| 1. run | 12 rows |',
  '',
  '```js',
  'const x = 1; // [`not a link`](x)',
  '```',
  '',
  `Commit ${sha}.`,
].join('\n');

const keep = sanitizeForJira(md);
check('backticks leave link labels, the URL stays', keep.text.includes('[run.ts line 4](https://example.com/run.ts#L4)') && keep.changes.linkLabels === 1, keep.text);
check('a cell starting "0." or "1." no longer reads as a list', keep.text.includes('| 0) seed |') && keep.text.includes('| 1) run |') && keep.changes.numberedCells === 2);
check('code blocks are left alone by default, links inside them too', keep.text.includes('[`not a link`](x)') && keep.changes.codeBlocks === 0);
check('a 40-character SHA is cut to 10', keep.text.includes(`Commit ${sha.slice(0, 10)}.`) && keep.changes.shas === 1);
const dropped = sanitizeForJira(md, { dropCode: true, shortSha: false });
check('--drop-code replaces a code block with a note', dropped.text.includes('(code omitted: 1 line)') && !dropped.text.includes('const x') && dropped.changes.codeBlocks === 1);
check('--keep-sha keeps full SHAs', dropped.text.includes(sha));
check('CRLF input comes out as LF', !sanitizeForJira('a\r\nb').text.includes('\r'));
check('the budget: 31,000 fits, 33,600 does not', checkBudget('x'.repeat(31_000)).fits && !checkBudget('x'.repeat(33_600)).fits && checkBudget('x'.repeat(33_600)).over === 2_600);

console.log(`${passed}/${passed + failed} jira-markdown checks passed`);
process.exit(failed ? 1 : 0);
