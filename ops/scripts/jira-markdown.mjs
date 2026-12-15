// Prepare markdown for a Jira description (lib/jira-markdown.mjs says why):
//
//   node ops/scripts/jira-markdown.mjs <file.md> [--out <file>] [--drop-code] [--keep-sha] [--budget 31000]
//
// Writes the safe text (to --out, else stdout) and reports on stderr what it
// changed and whether it fits the budget; exits 1 when it does not fit. After
// pushing it, re-fetch the issue and check that links and tables survived: the
// import's success reply does not mean they did.

import fs from 'node:fs';
import { DEFAULT_BUDGET, checkBudget, sanitizeForJira } from './lib/jira-markdown.mjs';

const argv = process.argv.slice(2);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 ? argv[i + 1] : undefined;
};
const file = argv.find((a, i) => !a.startsWith('--') && !['--out', '--budget'].includes(argv[i - 1]));
if (!file) {
  console.error('usage: node ops/scripts/jira-markdown.mjs <file.md> [--out <file>] [--drop-code] [--keep-sha] [--budget 31000]');
  process.exit(2);
}
const budget = Number(opt('--budget') ?? DEFAULT_BUDGET);
const { text, changes } = sanitizeForJira(fs.readFileSync(file, 'utf8'), { dropCode: argv.includes('--drop-code'), shortSha: !argv.includes('--keep-sha') });
const b = checkBudget(text, budget);
const out = opt('--out');
if (out) fs.writeFileSync(out, text);
else process.stdout.write(text);

const fixed = Object.entries(changes).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ');
console.error(`\n[jira-markdown] ${fixed ? `fixed: ${fixed}` : 'nothing to fix'}; ${b.length} characters, budget ${b.budget}: ${b.fits ? 'fits' : `${b.over} over (try --drop-code, or a trimmed Jira variant)`}`);
console.error('[jira-markdown] after pushing: re-fetch the issue and check its links and tables survived.');
process.exit(b.fits ? 0 : 1);
