// Self-test: one history contract for details (lib/use-detail-param.ts) and the
// Inspector's overlay form (the v0.52 phone bug hunt, B01 to B03).
//   - withoutParam drops the record's parameter(s) and keeps the rest of the query;
//   - close goes Back only when the entry before is this page without the record
//     (opened from the list), in any query order; never after a deep link, a
//     different page, another record, or with no Navigation API;
//   - an overlay Inspector is a modal dialog at every width (Today, a roadmap and
//     System's not-found sheet have no register column), and an ordinary one is
//     still the panel beside the list until the width says otherwise.
// Run: node --import tsx scripts/detail-param.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { previousEntryIs, withoutParam } from "../lib/use-detail-param";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { Inspector } = await import("../components/ui/Inspector");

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

const ORIGIN = "http://127.0.0.1:4000";
const nav = (...urls: (string | null)[]) => ({
  currentEntry: { index: urls.length - 1 },
  entries: () => urls.map((u) => ({ url: u === null ? null : `${ORIGIN}${u}` })),
});

check("withoutParam drops the record and keeps the other query", () => {
  assert.equal(withoutParam("/tasks?view=board&task=T-0003&q=run", "task"), "/tasks?view=board&q=run");
  assert.equal(withoutParam("/system?job=notes-digest", "job"), "/system");
  assert.equal(withoutParam("/review/activation?group=skill%3Aa&state=new", ["group", "state"]), "/review/activation");
});

check("close goes Back when the list is the entry before, whatever the query order", () => {
  // The list entry's query is in another order than the target built from here: only the sorted compare matches them.
  const here = `${ORIGIN}/tasks?view=board&task=T-0003&q=run`;
  const target = "/tasks?view=board&q=run";
  assert.equal(previousEntryIs(target, nav("/tasks?q=run&view=board", "/tasks?view=board&task=T-0003&q=run"), here), true);
  assert.equal(previousEntryIs(target, nav("/tasks?q=run&view=list", "/tasks?view=board&task=T-0003&q=run"), here), false, "a different value is not the list");
});

check("close replaces after a deep link, another page or another record", () => {
  const here = `${ORIGIN}/sessions?id=abc`;
  assert.equal(previousEntryIs("/sessions", nav("/sessions?id=abc"), here), false, "first entry: nothing before it");
  assert.equal(previousEntryIs("/sessions", nav("/inbound", "/sessions?id=abc"), here), false, "came from another page");
  assert.equal(previousEntryIs("/sessions", nav("/sessions?id=old", "/sessions?id=abc"), here), false, "came from another record");
  assert.equal(previousEntryIs("/sessions", nav(null, "/sessions?id=abc"), here), false, "an entry with no url (cross-document)");
  assert.equal(previousEntryIs("/sessions", undefined, here), false, "no Navigation API");
});

check("an overlay Inspector is a modal dialog at every width", () => {
  const m = renderToStaticMarkup(h(Inspector, { title: "Lessons Intake", meta: "lessons-intake", open: true, overlay: true, onClose: () => {}, children: "detail" }));
  // The scrim comes first (a tap on it closes the sheet), then the sheet itself.
  assert.match(m, /^<div class="c-scrim" aria-hidden="true"><\/div><div[^>]*class="c-inspector"/);
  assert.match(m, /role="dialog"/);
  assert.match(m, /aria-modal="true"/);
  assert.match(m, /data-overlay="true"/);
});

check("without overlay the Inspector is still the panel beside the list (until the width says otherwise)", () => {
  const m = renderToStaticMarkup(h(Inspector, { title: "T-0003", open: true, onClose: () => {}, children: "detail" }));
  assert.match(m, /^<aside[^>]*role="complementary"/);
  assert.doesNotMatch(m, /data-overlay|aria-modal/);
});

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
})();
