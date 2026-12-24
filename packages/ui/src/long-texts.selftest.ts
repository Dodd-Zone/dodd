// Self-test: a text of 100,000 repetitions, made to be slow to read, is read at once. A page that hangs on it can't be used.
import assert from 'node:assert/strict';
import { parseDate } from './date-picker/calendar.ts';
import { cleanPath, nameOfPath, samePath, splitPath } from './path-picker/paths.ts';
import { piecesOf } from './transcript/words.ts';

const MANY = 100_000;
/** The best of three tries counts: another program may hold up one of them. */
function quick(what: string, read: () => void): void {
  let ms = Infinity;
  for (let i = 0; i < 3 && ms >= 200; i += 1) {
    const start = performance.now();
    read();
    ms = Math.min(ms, performance.now() - start);
  }
  assert.ok(ms < 200, `${what}: ${Math.round(ms)} ms`);
  console.log(`ok - quick: ${what}`);
}

quick('a date with many dots in the middle and one more line', () => assert.equal(parseDate(`24 Dec ${'·'.repeat(MANY)}\n`, 20_000), null));
const slashes = `docs${'/'.repeat(MANY)}a`;
quick('a path with many separators', () => {
  assert.equal(cleanPath(slashes), slashes);
  assert.equal(nameOfPath(slashes), 'a');
  assert.deepEqual(splitPath(slashes), ['docs', 'a']);
  assert.equal(samePath(slashes, 'docs/a'), false);
});
quick('a message with many empty lines', () => assert.deepEqual(piecesOf(`a${'\n'.repeat(MANY)}b`), [{ kind: 'prose', text: `a${'\n'.repeat(MANY)}b` }]));
quick('a line of many "~" that opens no code', () => assert.equal(piecesOf(`${'~'.repeat(MANY)}\``)[0].kind, 'prose'));
quick('a line of many spaces that opens no code', () => assert.equal(piecesOf(`\`\`\`${' \t'.repeat(MANY)}\``)[0].kind, 'prose'));
