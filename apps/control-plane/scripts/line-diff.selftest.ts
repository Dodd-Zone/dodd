// Self-test: line diff for the LineDiff component (lib/line-diff.ts).
// Checks: unchanged text; pure insertion and deletion; a changed line is its
// removal then its addition; line numbers in both gutters; CRLF and LF compare
// equal; a final newline adds no empty line; empty inputs; a change in the
// middle of a long file keeps the context; inputs over MAX_CELLS fall back to
// remove-all/add-all with exact=false; the REV-024 r07 deployment.md change
// from fixture v3 gives +2 −1 at the right lines.
// Run: node --import tsx scripts/line-diff.selftest.ts
import assert from "node:assert/strict";
import { diffLines, MAX_CELLS, splitLines } from "../lib/line-diff";

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
  }
};
const shape = (t: string, u: string) => diffLines(t, u).rows.map((r) => `${r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}${r.oldNo ?? "."}:${r.newNo ?? "."} ${r.text}`);

check("unchanged text is all context", () => {
  const d = diffLines("a\nb\n", "a\nb\n");
  assert.equal(d.added, 0);
  assert.equal(d.removed, 0);
  assert.ok(d.exact);
  assert.deepEqual(shape("a\nb\n", "a\nb\n"), [" 1:1 a", " 2:2 b"]);
});

check("insertion and deletion carry one gutter each", () => {
  assert.deepEqual(shape("a\nc", "a\nb\nc"), [" 1:1 a", "+.:2 b", " 2:3 c"]);
  assert.deepEqual(shape("a\nb\nc", "a\nc"), [" 1:1 a", "-2:. b", " 3:2 c"]);
});

check("a changed line is its removal then its addition", () => {
  assert.deepEqual(shape("a\nold\nc", "a\nnew\nc"), [" 1:1 a", "-2:. old", "+.:2 new", " 3:3 c"]);
});

check("CRLF equals LF and a final newline adds no line", () => {
  assert.deepEqual(splitLines("a\r\nb\r\n"), ["a", "b"]);
  assert.deepEqual(splitLines("a\nb"), ["a", "b"]);
  const d = diffLines("a\r\nb\r\n", "a\nb\n");
  assert.equal(d.added + d.removed, 0);
});

check("empty inputs", () => {
  assert.deepEqual(diffLines("", "").rows, []);
  assert.deepEqual(shape("", "x\ny"), ["+.:1 x", "+.:2 y"]);
  assert.deepEqual(shape("x\ny", ""), ["-1:. x", "-2:. y"]);
});

check("a middle change in a long file keeps the context around it", () => {
  const lines = Array.from({ length: 2000 }, (_, i) => `line ${i + 1}`);
  const changed = [...lines];
  changed[999] = "line 1000 edited";
  const d = diffLines(lines.join("\n"), changed.join("\n"));
  assert.equal(d.added, 1);
  assert.equal(d.removed, 1);
  assert.equal(d.rows.length, 2001);
  const del = d.rows.find((r) => r.kind === "del")!;
  const add = d.rows.find((r) => r.kind === "add")!;
  assert.equal(del.oldNo, 1000);
  assert.equal(add.newNo, 1000);
  assert.deepEqual(d.rows[d.rows.length - 1], { kind: "context", oldNo: 2000, newNo: 2000, text: "line 2000" });
});

check("inputs too large to diff line by line are marked inexact", () => {
  const n = Math.ceil(Math.sqrt(MAX_CELLS)) + 1;
  const a = Array.from({ length: n }, (_, i) => `a${i}`).join("\n");
  const b = Array.from({ length: n }, (_, i) => `b${i}`).join("\n");
  const d = diffLines(a, b);
  assert.equal(d.exact, false);
  assert.equal(d.removed, n);
  assert.equal(d.added, n);
  assert.equal(d.rows[0].kind, "del");
  assert.equal(d.rows[n].kind, "add");
});

check("fixture v3 REV-024 r07 deployment.md: +2 −1 at lines 3-4", () => {
  const before = "# Deployment instructions\n\n- Confirm migration tests pass.\n";
  const after = "# Deployment instructions\n\n- Confirm migration tests pass and verify that a rollback checkpoint exists.\n- Record the checkpoint reference in the deployment evidence.\n";
  const d = diffLines(before, after);
  assert.equal(d.added, 2);
  assert.equal(d.removed, 1);
  assert.deepEqual(
    d.rows.filter((r) => r.kind !== "context").map((r) => [r.kind, r.oldNo, r.newNo]),
    [
      ["del", 3, null],
      ["add", null, 3],
      ["add", null, 4],
    ],
  );
});

console.log(`\nline-diff selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
