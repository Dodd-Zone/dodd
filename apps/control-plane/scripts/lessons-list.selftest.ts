// Self-test: the Lessons list and its panel (components/lessons/), drawn without a browser.
//   - a row is one link with how the lesson is delivered, how often, how often its problem came back and how it stands;
//   - a number that is not known is "–", and one that waits, has a problem or is not in use says so;
//   - the lines above the list lead to what waits, and say when lessons are paused;
//   - the open lesson says it in full, and offers only what can be done with it.
// The rest is in e2e/specs/34-lessons-list.spec.mjs. Run: node --import tsx scripts/lessons-list.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { asCleanHtml } from "@dodd/ui/document/html";
import type { LessonRecord, LessonsPage } from "../lib/pages/lessons";
import type { RecordView } from "../lib/pages/record-view";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const lesson = (id: string, over: Partial<LessonRecord> = {}): LessonRecord => ({
  id, title: `Title of ${id}`, summary: `Summary of ${id}.`, category: "action", state: "working", status: "active", rung: 2, delivery: "A session gets it as advice when a message matches it.",
  setOff: { words: [], tools: [], inputs: [], folders: [] },
  deliveries: 18, last: new Date(NOW - 2 * 3600_000).toISOString(), recurrences: 0, cases: [], verified: "2026-12-01", writable: true, text: asCleanHtml(`<p>The story of ${id}.</p>`), paused: false,
  sources: [{ label: `vault/lessons/${id}/README.md`, href: `/library?item=${id}`, copy: `content/vault/lessons/${id}/README.md` }], ...over,
});
const ROWS = [
  lesson("new-one", { state: "waiting", deliveries: 0, last: null, category: "topic" }),
  lesson("came-back", { state: "recurring", recurrences: 1, rung: 4, cases: [{ what: "Bank B timeout", date: "2026-12-20", href: "/library?item=a" }, { what: "", date: null, href: "/library?item=b" }], proposal: { next: 5, why: "It came back.", auto: true } }),
  lesson("works", { deliveries: 1, rung: 5 }),
  lesson("changed", { waits: "change", proposal: { next: 5, why: "It came back.", auto: true } }),
  lesson("broken", { problem: "Its file has a problem: title: missing", writable: false, proposal: { next: 4, why: "It came back.", auto: true } }),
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
    const [list] = html.split('data-part="panel"');
    return { html, list: words(list!), rows: list!.split('<li class="dodd-row"').slice(1).map((r) => ({ html: r.split("</li>")[0]!, text: words(`<li${r.split("</li>")[0]!}`) })), count: /data-part="count"[^>]*>([^<]*)/.exec(html)?.[1] };
  };
  const words = (s: string) => s.replace(/<span[^>]*class="dodd-tip".*?<\/span>/g, "").replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

  const all = draw();
  assert.equal(all.count, "8 of 8");
  assert.deepEqual(all.rows.map((r) => r.text), [
    "new-one Title of new-one On prompt 0 deliveries 0 recurrences Never Waiting",
    "came-back Title of came-back Always 18 deliveries 1 recurrence 2h ago Recurring",
    "works Title of works Guard 1 delivery 0 recurrences 2h ago Working",
    "changed Title of changed A change waits for approval On prompt 18 deliveries 0 recurrences 2h ago Working",
    "broken Title of broken Its file has a problem On prompt 18 deliveries 0 recurrences 2h ago Working",
    "not-known Title of not-known On prompt – deliveries – recurrences – Unknown",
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
  for (const activation of ["none", "corrupt"] as const) assert.match(draw("", { activation }).list, /Lessons are paused on this machine\. .* Review/);
  assert.ok(!draw("", { activation: "none", rows: [] }).list.includes("paused"), "without a lesson nothing is paused");

  const { LESSON } = await import("../components/lessons/LessonPanel");
  const { canChange, LessonActions } = await import("../components/lessons/LessonActions");
  const { ListContext } = await import("../components/page/record-context");
  // The buttons stand in the footer, which a page without a browser doesn't have.
  const opened = (id: string, over: Partial<LessonRecord> = {}) => {
    const l = { ...ROWS.find((r) => r.id === id)!, ...over };
    const view = { ...l, partial: [], counts: {}, asOf: new Date(NOW).toISOString() } as RecordView<LessonRecord>;
    const around = (...what: Parameters<typeof h>[2][]) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(ListContext.Provider, { value: { rows: ROWS, asOf: view.asOf } }, ...what)));
    const html = around(LESSON.sections(view, { level: 3 }));
    return { html, text: words(html), head: LESSON.header(view), buttons: canChange(l) ? [...around(h(LessonActions, { lesson: l })).matchAll(/data-part="label">([^<]*)/g)].map((m) => m[1]) : [] };
  };
  const back = opened("came-back");
  assert.deepEqual([back.head.title, back.head.recordKey, back.head.status], ["Title of came-back", "came-back", { kind: "late", label: "Recurring" }]);
  for (const said of [
    "The lesson Summary of came-back. The story of came-back.", "Delivery Always A session gets it as advice", "Deliveries in 14 days 18", "Last delivered 2h ago", "Last verified 2 weeks ago",
    "Recurrences 2, 1 since it was made stronger", "Bank B timeout 20 Dec", "Session log", "Proposed: Guard It came back.", "Sources 1 vault/lessons/came-back/README.md",
  ]) assert.ok(back.text.includes(said), `${said}: ${back.text}`);
  assert.ok(back.html.includes("Copy content/vault/lessons/came-back/README.md<"));
  assert.ok(!back.text.includes("Review"));
  assert.deepEqual(back.buttons, ["Mark verified", "Ask before matching tool calls"], "a button says what it does");

  const waits = opened("new-one");
  assert.ok(waits.text.startsWith("Warning: No session gets it before you approve it. Review The lesson") && waits.text.includes("Delivery once approved"), waits.text);
  assert.ok(waits.html.includes('href="/review?kind=lesson&amp;item=lesson%3Anew-one"'));
  assert.ok(opened("new-one", { paused: true }).html.includes('href="/review?kind=lesson"'), "the whole set is approved at once");
  assert.deepEqual([waits.buttons, waits.head.status], [[], { kind: "waiting", label: "Waiting" }]);
  assert.ok(opened("changed").text.startsWith("Warning: A change of this lesson waits for your approval."));
  assert.deepEqual(opened("changed").buttons, ["Mark verified"], "a lesson with a change that waits can be verified, but not made stronger");
  assert.deepEqual(opened("old").head.status, { kind: "skipped", label: "Superseded" });
  // No press that can't work: the file is not valid, can't be read, or is gone.
  for (const [what, over, review] of [["broken", {}, false], ["works", { writable: false, problem: "Its file can't be read: the system says EACCES" }, false], ["works", { writable: false, waits: "removal" }, true]] as const) {
    const { buttons, text } = opened(what, over);
    assert.deepEqual([buttons, text.includes("Review")], [[], review], text);
  }
  const advice = "Correct the file, the first one under Sources, or ask an agent to.";
  assert.ok(opened("broken").text.startsWith(`Warning: Its file has a problem: title: missing. ${advice}`));
  assert.ok(opened("works", { writable: false, problem: "Its file can't be read: the system says EACCES" }).text.startsWith("Warning: Its file can't be read: the system says EACCES. Check the file, the first one under Sources, or ask an agent to."));
  const gone = opened("broken", { problem: "Its file has a problem: README.md is missing", waits: "removal", sources: [{ label: "missions/a/README.md", href: "/library?item=a", copy: "content/missions/a/README.md" }] }).text;
  assert.ok(gone.startsWith("Warning: Its file has a problem: README.md is missing") && !gone.includes(advice), "a file that is gone can't be corrected, and the first source is another one");
  const unknown = opened("not-known").text;
  for (const said of ["Deliveries in 14 days Not known", "Last delivered Not known", "Recurrences Not known"]) assert.ok(unknown.includes(said), unknown);
  assert.ok(waits.text.includes("Category Topic "), "a value of the file begins with a capital, as in the filter");
  assert.ok(!opened("works", { text: null, sources: [] }).text.includes("Sources"));
  // What sets it off: the words as they are, the patterns in a fold, and nothing where there is nothing.
  const set = opened("works", { setOff: { words: ["payout", "cut-off time"], tools: ["^Bash$"], inputs: ["deploy"], folders: ["C:/work"] } });
  assert.match(set.text, /Words in a message “payout”, “cut-off time” Only in these folders C:\/work Which tool calls 2 patterns .* one fits what the call says\. The tool's name \^Bash\$ What the call says deploy Numbers/);
  assert.match(set.html, /<details class="dodd-disclosure"(?![^>]* open)/, "the patterns are folded away");
  assert.ok(!/Words in a message|folders|Which tool calls/.test(opened("works").text));
  assert.ok(draw("status=working&q=works").list.includes("Working · 1"), "a header counts the rows under it");
});
