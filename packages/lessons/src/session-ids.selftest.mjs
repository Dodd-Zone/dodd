// sessionIdsInHead reads the session ids from a log's frontmatter: which rows count, and that the
// time per call grows in proportion to the row length.
import assert from "node:assert/strict";
import { scaling } from "../../core-lib/src/scaling-cost.mjs";
import { sessionIdsInHead } from "./session-roots.mjs";

const id = "abcd1234-0000-1111";
const other = "efgh5678-x";
const rows = [
  [`session_id: ${id}`, [id]],
  [`session_id:${id}`, [id]],
  [`session_id:\t${id}\t# a note`, [id]],
  [`session_id: ${id}# not a comment`, []],
  [`session_id: ${id} #c`, [id]],
  [`session_id: '${id}'`, [id]],
  [`session_ids: ["${id}", '${other}'] # both`, [id, other]],
  [`session_ids:\n  - ${id}\n  - "${other}"`, [id, other]],
  [`session_ids:   \n  - ${id}`, [id]],
  [`session_ids: # list follows\n  - ${id}`, []],
  [`session_id: \r${id}`, [id]],
  [`session_id: ${id}\u2028x`, []],
  [`session_id: \u2028${id}`, [id]],
  [`session_id: ${id}${" ".repeat(5000)}`, [id]],
  [`session_id: ${" ".repeat(5000)}${id}`, [id]],
  [`session_id: ${id}${" ".repeat(5000)}#`, [id]],
  [`session_idx: ${id}`, []],
  [` session_id: ${id}`, []],
  ["session_id: short", []],
  [`session_id: ${"x".repeat(81)}`, []],
  ["session_id: ZZZZ_zzzz_9999", ["ZZZZ_zzzz_9999"]],
  ["session_id: 12345678", ["12345678"]],
  ["session_id: 1234567", []],
  [`session_id: ${"x".repeat(80)}`, ["x".repeat(80)]],
  [`session_id: ${id}\ntitle: t\ncodex_session: ${other}`, [id, other]],
  [`session_id: ${id}\nsession_ids: [${id}, ${other}]`, [id, other]],
  [`session_ids:\n- ${id}`, []],
  [`claude_session: ${id}\nantigravity_session: ${other}`, [id, other]],
  [`session_ids: ['a#b', ${id}] # c`, [id]],
  ...["\r", "\u2028", "\u2029"].map((end) => [`session_ids: [${id},${end}${other}]`, []]),
];
for (const [row, want] of rows) assert.deepEqual(sessionIdsInHead(`---\n${row}\n---\n`), want, JSON.stringify(row.slice(0, 80)));
assert.deepEqual(sessionIdsInHead(`---\r\nsession_id: ${id}\r\n---\r\n`), [id]);
assert.deepEqual(sessionIdsInHead(`\uFEFF---\r\nsession_id: ${id}\r\ntitle: t\r\n---\r\n`), [id], "a byte-order mark, and CRLF inside");
assert.deepEqual(sessionIdsInHead(`session_id: ${id}\n`), [], "no frontmatter");
assert.deepEqual(sessionIdsInHead(`x\n---\nsession_id: ${id}\n---\n`), [], "frontmatter only at the start");

const SHAPES = {
  "run after the id": (n) => `---\nsession_id: ${id}${" ".repeat(n)}\n---\n`,
  "run before a line separator": (n) => `---\nsession_id:${" ".repeat(n)}x\u2028y\n---\n`,
  "tab run after a list": (n) => `---\nsession_ids: [${id}]${"\t".repeat(n)}x\n---\n`,
};
for (const [name, make] of Object.entries(SHAPES)) {
  const r = scaling(sessionIdsInHead, make, 1 << 10);
  assert.ok(r.linear, `${name}: ${r.text}`);
}

console.log(`session-ids selftest: ${rows.length + 4} rows; cost is linear in row length`);
