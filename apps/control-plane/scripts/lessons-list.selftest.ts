// Self-test: the Lessons list and its panel (components/lessons/), drawn without a browser.
//   - a row is one link with how the lesson is delivered, how often, how often its problem came back and how it stands;
//   - a number that is not known is "–", and one that waits, has a problem or is not in use says so;
//   - the lines above the list lead to what waits, and say when lessons are paused;
//   - the panel says the same, and offers only what can be done with the lesson.
// The rest is in e2e/specs/34-lessons-list.spec.mjs. Run: node --import tsx scripts/lessons-list.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { LessonsPage, ListedLesson } from "../lib/pages/lessons";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const lesson = (id: string, over: Partial<ListedLesson> = {}): ListedLesson => ({
  id, title: `Title of ${id}`, summary: `Summary of ${id}.`, category: "action", state: "working", status: "active", rung: 2, delivery: "Injected as advice when a prompt matches (1).",
  deliveries: 18, last: new Date(NOW - 2 * 3600_000).toISOString(), recurrences: 0, cases: [], verified: "2026-12-01", writable: true, file: { label: `vault/lessons/${id}/README.md`, abs: null }, sources: [], ...over,
});
const ROWS = [
  lesson("new-one", { state: "waiting", deliveries: 0, last: null, category: "topic" }),
  lesson("came-back", { state: "recurring", recurrences: 1, rung: 4, cases: [{ what: "Bank B timeout", date: "2026-12-20", href: "/library?item=a" }, { what: "", date: null, href: "/library?item=b" }], proposal: { next: 5, reason: "recurred 1 time", auto: true } }),
  lesson("works", { deliveries: 1, rung: 5 }),
  lesson("changed", { waits: "change", proposal: { next: 5, reason: "recurred 1 time", auto: true } }),
  lesson("broken", { problem: "Its file has a problem: title: missing", writable: false, proposal: { next: 4, reason: "recurred 1 time", auto: true } }),
  lesson("not-known", { state: "unknown", deliveries: null, last: null, recurrences: null }),
  lesson("never", { state: "unused", deliveries: 0, last: null, rung: 1 }),
  lesson("old", { state: "inactive", status: "superseded", deliveries: 0 }),
];

test("the Lessons list and its panel", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { LessonsList } = await import("../components/lessons/LessonsList");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const draw = (query = "", over: Partial<LessonsPage> = {}) => {
    const view = { rows: ROWS, waiting: { candidates: ["c1", "c2"], approvals: ["changed"] }, intake: [], activation: "ok" as const, partial: [], counts: {}, asOf: new Date(NOW).toISOString(), ...over };
    const html = renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: "/library/lessons" }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, h(LessonsList, { view })))));
    const [list, panel = ""] = html.split('data-part="panel"');
    const words = (s: string) => s.replace(/<span[^>]*class="dodd-tip".*?<\/span>/g, "").replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
    return { html, list: words(list!), panel: words(panel.slice(1)), rows: list!.split('<li class="dodd-row"').slice(1).map((r) => ({ html: r.split("</li>")[0]!, text: words(`<li${r.split("</li>")[0]!}`) })), count: /data-part="count"[^>]*>([^<]*)/.exec(html)?.[1] };
  };

  const all = draw();
  assert.equal(all.count, "8 of 8");
  assert.deepEqual(all.rows.map((r) => r.text), [
    "new-one Title of new-one On prompt 0 deliveries 0 recurrences Never Waiting",
    "came-back Title of came-back Always 18 deliveries 1 recurrence 2h ago Recurring",
    "works Title of works Guard 1 delivery 0 recurrences 2h ago Working",
    "changed Title of changed A change waits for approval On prompt 18 deliveries 0 recurrences 2h ago Working",
    "broken Title of broken Its file has a problem On prompt 18 deliveries 0 recurrences 2h ago Working",
    "not-known Title of not-known On prompt – deliveries – recurrences – ? Unknown",
    "never Title of never No trigger 0 deliveries 0 recurrences Never Never used",
    "old Title of old On prompt 0 deliveries 0 recurrences 2h ago Superseded",
  ]);
  assert.ok(all.rows.every((r) => r.html.match(/<a /g)?.length === 1), "one row is one link");
  for (const head of ["Waiting for approval · 1", "Recurring · 1", "Working · 3", "Unknown · 1", "Never used · 1", "Not in use · 1"]) assert.ok(all.list.includes(head), head);
  assert.equal(all.html.match(/<details[^>]*data-variant="group"[^>]*open/g)?.length, 6, "every group is open");
  assert.deepEqual([draw("status=recurring").count, draw("category=topic").count, draw("q=summary+never").count, draw("status=unknown").count], ["1 of 8", "1 of 8", "1 of 8", "1 of 8"]);

  assert.match(all.html, /href="\/review\?kind=candidate"[^>]*>.*?2 lesson candidates wait</);
  assert.match(all.html, /href="\/review\?kind=lesson&amp;item=lesson%3Achanged"[^>]*>.*?1 change waits for approval</, "one alone opens at once");
  assert.match(draw("", { waiting: { candidates: ["c1"], approvals: ["changed", "new-one"] } }).html, /item=candidate%3Ac1"[^>]*>.*?1 lesson candidate waits<.*href="\/review\?kind=lesson"[^>]*>.*?2 changes wait for approval</);
  for (const candidates of [null, []]) assert.ok(!draw("", { waiting: { candidates, approvals: [] } }).html.includes('href="/review'), "nothing that waits, or not known: no line");
  const intake = draw("", { intake: [{ name: "missions/a/summary.md", reason: "title is required" }] }).list;
  assert.match(intake, /1 session log or report could not be read for new lessons\. Correct what is named, and the next intake reads it again .*missions\/a\/summary\.md.*title is required/);
  assert.ok(!all.list.includes("could not be read"));
  assert.ok(!all.list.includes("paused"));
  for (const activation of ["none", "corrupt"] as const) assert.match(draw("", { activation }).list, /Lessons are paused: .* Review/);
  assert.ok(!draw("", { activation: "none", rows: [] }).list.includes("paused"), "without a lesson nothing is paused");

  const back = draw("lesson=came-back").panel;
  for (const words of ["Title of came-back", "came-back · Recurring", "Summary of came-back.", "18 deliveries", "2 recurrences, 1 since it was made stronger", "Bank B timeout · 2026-12-20", "Session log", "Proposed: Guard, because it recurred 1 time.", "Verified", "Escalate: Guard"]) assert.ok(back.includes(words), `${words}: ${back}`);
  assert.ok(!back.includes("Review"));
  const waits = draw("lesson=new-one");
  assert.ok(waits.panel.includes("No session gets it before you approve it.") && !waits.panel.includes("Verified"), waits.panel);
  const toReview = (html: string) => /href="([^"]*)"[^>]*>Review</.exec(html.split('data-part="panel"')[1]!)?.[1];
  assert.equal(toReview(waits.html), "/review?kind=lesson&amp;item=lesson%3Anew-one");
  for (const activation of ["none", "corrupt"] as const) assert.equal(toReview(draw("lesson=new-one", { activation }).html), "/review/lessons", "while lessons are paused Review has no single one");
  assert.ok(waits.html.includes('href="/review?kind=lesson&amp;item=lesson%3Anew-one"'));
  const changed = draw("lesson=changed").panel;
  assert.ok(changed.includes("Verified") && changed.includes("Review") && !changed.includes("Escalate"), "a lesson with a change that waits can be verified, but not made stronger");
  // No press that can't work: the file is not valid, can't be read, or is gone.
  for (const [what, over, review] of [["broken", {}, false], ["works", { writable: false, problem: "Its file can't be read: the system says EACCES" }, false], ["works", { writable: false, waits: "removal" }, true]] as const) {
    const { panel } = draw(`lesson=${what}`, { rows: ROWS.map((r) => (r.id === what ? { ...r, ...over } : r)) });
    assert.deepEqual([panel.includes("Verified"), panel.includes("Escalate:"), panel.includes("Review")], [false, false, review], panel);
  }
  assert.ok(draw("lesson=broken").panel.includes("Its file has a problem: title: missing"));
  assert.ok(draw("lesson=broken").panel.includes("Proposed: Always, because"));
  assert.ok(draw("lesson=nothing-like-it").panel.includes("There is no lesson with this name."));
  const shut = draw("lesson=shut", { partial: [{ name: "shut", reason: "why", item: true }] });
  assert.ok(shut.panel.includes("This lesson can't be read. See the message above the list.") && shut.list.includes("1 lesson can't be read: shut"), shut.list);
  assert.ok(draw("status=working&q=works").list.includes("Working · 1"), "a header counts the rows under it");
});
