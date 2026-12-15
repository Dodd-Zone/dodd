// Self-test: the fixes from the final v0.52 UI review (S2, S6).
//   - S2: one hand-written inbox note with an unquoted colon in its title is skipped and named; the other notes
//     are still listed, so Tasks and Inbox are not blanked; the warning row names the file.
//   - S6: a provider table that fails validation reads as a sentence, never as the schema's raw JSON; a message
//     that already ends in a period does not get a second one.
// Run: node --import tsx scripts/final-ui-fixes.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { captureNote, listNotes, readNotes } from "@dodd/tasks";
import { describeIssues, parseDashboardTable, parseTaskChip } from "../lib/dashboard-table";
import { joinMessages } from "../lib/page-format";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { SkippedNotes } = await import("../components/inbox/SkippedNotes");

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

// ---- S2: a note nobody could read does not hide the others ----

const content = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-final-ui-"));
try {
  captureNote(content, "Call the vendor about the invoice");
  captureNote(content, "Idea: weekly digest");
  fs.writeFileSync(path.join(content, "inbox", "2026-12-13-ledger.md"), "---\ntitle: Ledger: ask the accountant\n---\nAsk whether the VAT return is due.\n");

  check("a hand-written note with an unquoted colon is skipped, with the file and the reason", () => {
    const { notes, skipped } = readNotes(content);
    assert.equal(notes.length, 2);
    assert.deepEqual(skipped.map((s) => s.id), ["inbox/2026-12-13-ledger.md"]);
    assert.match(skipped[0].reason, /Nested mappings|compact mapping/i);
  });

  check("listNotes (the MCP and the counts) still lists the readable notes", () => {
    assert.equal(listNotes(content).length, 2);
  });

  check("the warning row is one row that names the file; nothing is drawn when every note was read", () => {
    const row = renderToStaticMarkup(h(SkippedNotes, { skipped: ["inbox/2026-12-13-ledger.md"] }));
    assert.match(row, /1 note could not be read: <code>2026-12-13-ledger\.md<\/code>/);
    assert.equal(row.match(/role="status"/g)?.length, 1);
    const two = renderToStaticMarkup(h(SkippedNotes, { skipped: ["inbox/a.md", "inbox/b.md"] }));
    assert.match(two, /2 notes could not be read: <code>a\.md, b\.md<\/code>/);
    assert.equal(renderToStaticMarkup(h(SkippedNotes, { skipped: [] })), "");
  });
} finally {
  fs.rmSync(content, { recursive: true, force: true });
}

// ---- S6: validation errors as a sentence ----

const badTable = {
  version: 1,
  columns: [{ header: "Name" }],
  filters: [{ id: "x", label: "Only" }],
  empty: "Nothing.",
  items: { a: { group: "", sort: "1", filters: ["x"], cells: [[{ text: "A" }], [{ text: "extra" }]] } },
};

check("a table that fails validation says so in a sentence, with no JSON", () => {
  let message = "";
  try { parseDashboardTable(badTable); } catch (e) { message = (e as Error).message; }
  assert.match(message, /^Dashboard table is invalid: /);
  assert.match(message, /Filters need unique IDs and an All filter/);
  assert.match(message, /\.$/);
  assert.ok(!/[\[\]{}"]/.test(message.replace(/\(at [^)]*\)/g, "")), `no raw JSON in: ${message}`);
  assert.ok(!message.includes(".."), "one period at the end");
});

check("at most three problems are named and the rest are counted", () => {
  const out = describeIssues("Dashboard table", { issues: [1, 2, 3, 4, 5].map((n) => ({ path: ["items", `r${n}`], message: `Problem ${n}.` })) } as never);
  assert.equal(out, "Dashboard table is invalid: Problem 1 (at items.r1); Problem 2 (at items.r2); Problem 3 (at items.r3); and 2 more.");
});

check("a bad task chip reads as a sentence too", () => {
  assert.throws(() => parseTaskChip({ label: "" }), /^Error: Task chip is invalid: .*\.$/);
});

check("a message that ends in a period is not given a second one", () => {
  assert.equal(joinMessages(["broken: Dashboard provider returned an invalid source result.", "Inbound: slow"]), "broken: Dashboard provider returned an invalid source result; Inbound: slow");
  assert.equal(`These could not be read in full: ${joinMessages(["a."])}.`, "These could not be read in full: a.");
});

console.log(`\nfinal UI fixes selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
})();
