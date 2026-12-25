// Self-test: what the Jobs list and its panel show of the schedules that Claude Code, Codex and T3 keep themselves, without a browser
// (lib/outside-rows.ts, components/jobs/OutsideGroup.tsx and OutsidePanel.tsx).
//   - a row says when it runs in words, with its own zone where the clock differs, and its next run, also from a damaged entry;
//   - a tool that can't be read has its group with an alert, its number has a "+" or is "–", and it is never 0; one with none has no group;
//   - search, filters and the count take these rows as the others, and nothing here switches or starts one;
//   - the panel only shows, and an address whose schedule is gone says so.
// The rest is in e2e/specs/33-jobs-outside.spec.mjs. Run: node --import tsx scripts/jobs-outside.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OutsideSchedule, OutsideSchedules, OutsideTool } from "../lib/jobs-data-types";
import { allUnread, groupCount, isOutside, noSchedule, outsideNext, outsideRows, outsideWhen, toolOf, unreadWords, type OutsideRow } from "../lib/outside-rows";
import type { JobsView } from "../lib/pages/jobs";

type OutsideToolState = OutsideSchedules["tools"][number];

const NOW = Date.parse("2026-12-24T10:00:00Z");
const clock = { now: NOW, timeZone: "Asia/Yerevan" };
const schedule = (id: string, over: Partial<OutsideSchedule> = {}): OutsideSchedule => ({ id, title: id.split(":")[1]!, firstLine: "Do the work.", words: "Daily at 07:00", cron: "0 7 * * *", zone: null, on: true, nextRun: "2026-12-25T03:00:00Z", editIn: "Edit in Codex", ...over });
const tool = (name: OutsideTool, state: OutsideToolState["state"], schedules: OutsideSchedule[] = [], reason?: string) => ({ tool: name, state, schedules, ...(reason === undefined ? {} : { reason }) }) as OutsideToolState;

test("the rows of the tools", () => {
  const { outside, unread } = outsideRows({
    tools: [
      tool("t3", "none"),
      tool("codex", "unreadable", [schedule("codex:nightly", { title: "Nightly triage" }), schedule("codex:blank", { title: "  " })], "A schedule of Codex isn't in a form Dodd knows."),
      tool("claude-code", "ok", [schedule("claude-code:brief")]),
    ],
  });
  assert.deepEqual(outside.map((r) => [r.tool, r.id, r.name]), [["claude-code", "claude-code:brief", "brief"], ["codex", "codex:nightly", "Nightly triage"], ["codex", "codex:blank", "blank"]], "in the order of the groups");
  assert.deepEqual(unread, [{ tool: "codex", reason: "A schedule of Codex isn't in a form Dodd knows." }]);
  assert.deepEqual(outsideRows({ tools: [tool("t3", "unreadable", [], " "), tool("codex", "unreadable")] }).unread.map((u) => u.reason), ["The reason is not known.", "The reason is not known."]);
  assert.deepEqual(outsideRows({ tools: [{ ...tool("codex", "unreadable", [], "A prompt."), whole: true }] }).unread, [{ tool: "codex", reason: "A prompt.", whole: true }]);
  assert.deepEqual(outsideRows({ tools: [] }), { outside: [], unread: [] });
  assert.deepEqual(allUnread("No.").unread.map((u) => u.tool), ["claude-code", "codex", "t3"]);
  assert.deepEqual([outside[0]!, { name: "a job of Dodd" }].map(isOutside), [true, false]);
  assert.deepEqual(["codex:nightly", "t3:a:b", "claude-code:x", "codex", "codex-review", "nightly", "", null].map(toolOf), ["codex", "t3", "claude-code", null, null, null, null, null]);
});

test("a number is never 0 where a tool can't be read", () => {
  assert.deepEqual([groupCount(2, false), groupCount(2, true), groupCount(0, true)], [{ count: 2, atLeast: false }, { count: 2, atLeast: true }, { count: null, atLeast: true }]);
  assert.equal(unreadWords({ tool: "t3", reason: "It is locked." }), "More may be scheduled in T3 Code than is shown here. It is locked.");
  assert.equal(unreadWords({ tool: "codex", reason: "A prompt of Codex can't be read.", whole: true }), "A prompt of Codex can't be read. All that is scheduled in Codex is shown here.");
});

test("when it runs, in words", () => {
  const when = (over: Partial<OutsideRow>) => outsideWhen({ words: "Daily at 07:00", zone: null, on: true, nextRun: null, ...over }, clock);
  assert.deepEqual([when({}), when({ on: false }), when({ words: " " }), when({ words: "", on: false })], ["Daily at 07:00", "Would run daily at 07:00", "Schedule unknown", "Schedule unknown"]);
  assert.deepEqual([when({ zone: "Asia/Yerevan" }), when({ zone: "Asia/Dubai" }), when({ zone: "Europe/Paris" }), when({ zone: "Mars/Base" })], ["Daily at 07:00", "Daily at 07:00", "Daily at 07:00 (Europe/Paris)", "Daily at 07:00 (Mars/Base)"], "a zone is named where its clock differs");
  assert.equal(when({ words: "Every 30 minutes", zone: "Europe/Paris" }), "Every 30 minutes", "no time of the day");
  assert.deepEqual(["Europe/Paris", "Asia/Kolkata", "Asia/Kathmandu", "Mars/Base"].map((zone) => when({ words: "Every hour at :05", zone })), ["Every hour at :05", "Every hour at :05 (Asia/Kolkata)", "Every hour at :05 (Asia/Kathmandu)", "Every hour at :05 (Mars/Base)"], "the same minute, but not half an hour off");
  assert.deepEqual(["Asia/Dubai", "Europe/Paris"].map((zone) => when({ words: "Every hour at :05 on Mon, Fri", zone })), ["Every hour at :05 on Mon, Fri", "Every hour at :05 on Mon, Fri (Europe/Paris)"], "its days begin at another hour");
  assert.deepEqual([when({ words: "Once on 5 Jan", on: false }), when({ words: "Custom schedule", on: false })], ["Once on 5 Jan", "Custom schedule"]);
  const next = (nextRun: string | null, on = true) => outsideNext({ on, nextRun }, NOW);
  assert.deepEqual([next("2026-12-25T03:00:00Z"), next("2026-12-24T09:00:00Z"), next(null), next("soon"), next("2026-12-25T03:00:00Z", false)], [Date.parse("2026-12-25T03:00:00Z"), "due now", "none known", "none known", null]);
});

const dodd = (id: string, source: string) => ({
  id, name: id, source: { id: source, label: source }, state: { name: id, display: { name: id, category: "Reports" }, runner: "node", managedBy: "jobs", enabled: true, late: false, scheduleError: null, lastRun: { status: "success" }, recent: [], cron: "0 8 * * *", frequency: "cron" },
  about: { runner: "node", display: { name: id, category: "Reports" } }, restart: null, starts: true,
});
const ALL = [
  tool("claude-code", "ok", [schedule("claude-code:brief", { title: "Morning brief", editIn: "Edit in Claude Code" }), schedule("claude-code:tidy", { title: "Weekly tidy", on: false, nextRun: null, editIn: "Edit in Claude Code" })]),
  tool("codex", "ok", [schedule("codex:nightly", { title: "Nightly triage", firstLine: "Sort the new issues." })]),
  tool("t3", "ok", [schedule("t3:check", { title: "Dependency check", editIn: "Edit in T3 Code" })]),
];

async function draw(tools: OutsideToolState[], query = "", own = [dodd("daily-brief", "studio-tools"), dodd("release-check", "core")]) {
  (globalThis as { React?: unknown }).React = await import("react");
  const { JobsList } = await import("../components/jobs/JobsList");
  const { outside, unread } = outsideRows({ tools });
  const view = { rows: [...own, ...outside], unread, scheduler: { running: true, state: "running", reason: null, message: null }, paused: false, configError: null, partial: [], counts: {}, asOf: new Date(NOW).toISOString() } as unknown as JobsView;
  const html = await page(h(JobsList, { view: view as never }), query);
  const text = (s: string) => s.split(/<[^>]*>/).join("").replace(/&#x27;/g, "'");
  const heads = [...html.matchAll(/<h([23])[^>]*data-part="label".*?<\/h\1>/gs)].map((m) => text(m[0]));
  return { html, heads, count: /data-part="count"[^>]*>(.*?)<\/span>/s.exec(html)?.[1], rows: html.match(/class="dodd-row dodd-job"/g)?.length ?? 0, text: text(html) };
}
async function page(what: ReactNode, query = "") {
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  return renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, what)));
}

test("three groups at the end of the list", async () => {
  const all = await draw(ALL);
  assert.deepEqual([all.heads.slice(-3), all.rows, all.count], [["Scheduled in Claude Code · 2", "Scheduled in Codex · 1", "Scheduled in T3 Code · 1"], 6, "6 of 6"]);
  assert.match(all.text, /Edit in Claude Code.*Edit in Codex.*Edit in T3 Code/s);
  assert.match(all.text, /Would run daily at 07:00/);
  assert.doesNotMatch(all.html, /role="switch"|>Run now</);
  assert.doesNotMatch(all.text, /than is shown here/);
  const some = await draw([ALL[0]!, tool("codex", "none"), tool("t3", "none")]);
  assert.deepEqual([some.heads.filter((l) => /^Scheduled/.test(l)), some.count], [["Scheduled in Claude Code · 2"], "4 of 4"], "a tool with none has no group");
  assert.deepEqual((await draw(ALL, "", [])).rows, 4, "without a job of Dodd");
});

test("a tool that can't be read says so in its own group", async () => {
  const locked = await draw([ALL[0]!, tool("codex", "unreadable", [schedule("codex:nightly")], "One is damaged."), tool("t3", "unreadable", [], "It is locked.")]);
  assert.deepEqual([locked.heads.slice(-3), locked.rows, locked.count], [["Scheduled in Claude Code · 2", "Scheduled in Codex · 1+", "Scheduled in T3 Code · –"], 5, "5 of 5+"]);
  assert.match(locked.text, /Scheduled in Codex · 1\+.*More may be scheduled in Codex than is shown here\. One is damaged\..*nightly.*Scheduled in T3 Code · –.*More may be scheduled in T3 Code than is shown here\. It is locked\./s);
  assert.doesNotMatch(locked.text, /Scheduled in [\w ]+ · 0/);
  const prompt = await draw([ALL[0]!, { ...tool("codex", "unreadable", [schedule("codex:nightly")], "A prompt of Codex can't be read."), whole: true }, tool("t3", "none")]);
  assert.deepEqual([prompt.heads.slice(-1), prompt.count], [["Scheduled in Codex · 1"], "5 of 5"], "all of them are here");
  assert.match(prompt.text, /A prompt of Codex can't be read\. All that is scheduled in Codex is shown here\./);
  const bare = await draw([tool("claude-code", "none"), tool("codex", "none"), tool("t3", "unreadable", [], "It is locked.")], "", []);
  assert.match(bare.text, /It is locked/, "also where nothing else is there");
  assert.doesNotMatch(bare.text, /No jobs yet/);
});

test("search, filters and the count take them as the others", async () => {
  const found = async (query: string, tools = ALL) => { const { rows, count, heads } = await draw(tools, query); return [rows, count, heads.filter((l) => /^Scheduled/.test(l)).length]; };
  assert.deepEqual(await found("source=codex"), [1, "1 of 6", 1]);
  assert.deepEqual(await found("source=t3,claude-code"), [3, "3 of 6", 2]);
  assert.deepEqual(await found("runner=script"), [2, "2 of 6", 0]);
  assert.deepEqual(await found("runner=agent"), [4, "4 of 6", 3]);
  assert.deepEqual(await found("status=off"), [1, "1 of 6", 1]);
  assert.deepEqual(await found("status=failing"), [0, "0 of 6", 0]);
  assert.deepEqual(await found("q=issues"), [1, "1 of 6", 1], "the first line of the prompt");
  assert.deepEqual(await found("q=claude"), [2, "2 of 6", 1], "the name of the tool");
  const lost = [ALL[0]!, ALL[1]!, tool("t3", "unreadable", [], "It is locked.")];
  assert.deepEqual(await found("source=t3", lost), [0, "–", 1], "what it may hold is not nothing");
  assert.deepEqual(await found("q=dependency", lost), [0, "–", 1], "nor is what the search would find in it");
  assert.match((await draw(lost, "source=t3")).text, /None of the jobs that could be read match these filters/);
  assert.match((await draw(lost, "status=failing")).text, /No jobs match these filters/, "a schedule of another tool is never failing");
  assert.deepEqual(await found("source=codex", lost), [1, "1 of 5+", 1], "its alert is not among what is asked for");
  assert.deepEqual(await found("runner=script", lost), [2, "2 of 5+", 0]);
});

test("the panel only shows", async () => {
  const { LISTED } = await import("../components/jobs/listed-kind");
  const [row] = outsideRows({ tools: [tool("codex", "ok", [schedule("codex:nightly", { title: "Nightly triage", firstLine: "Sort the new issues.", zone: "Europe/Paris" })])] }).outside;
  const show = async (over = {}) => (await page(LISTED.sections({ ...row!, partial: [], counts: {}, asOf: new Date(NOW).toISOString(), ...over } as never, { level: 2 } as never))).replace(/&#x27;/g, "'");
  const html = await show();
  for (const words of ["Sort the new issues.", "Daily at 07:00 (Europe/Paris)", "Next run: ", "Edit in Codex", "Dodd only shows it."]) assert.ok(html.includes(words), words);
  assert.doesNotMatch(html.replace(/<span class="dodd-time".*?<\/button>/s, ""), /<button|<input|<a |role="switch"/, "the time shows its exact form, and that is all there is to press");
  assert.match(await show({ firstLine: null }), /Its prompt is empty or can't be read\./);
  assert.doesNotMatch(await show({ on: false, nextRun: null }), /Next run/);
  assert.equal(LISTED.of(row! as never), "codex:nightly");
  const missing = LISTED.words!.missing as (id: string) => string;
  assert.equal(missing("codex:old"), "There is no job codex:old in this workspace. It may have been renamed or deleted in Codex.");
  assert.equal(missing("codex:old"), noSchedule("codex:old", "codex"));
  assert.match(missing("old"), /^There is no job old in this workspace\./, "a job of Dodd has the same words");
});
