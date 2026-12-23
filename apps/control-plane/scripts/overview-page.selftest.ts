// Self-test: Overview (components/overview/Overview.tsx), drawn without a browser.
//   - a number that isn't known is a dash, one read in part says "at least", and only a change that is known is shown;
//   - Health says "Check result" for a run whose result needs a look, puts a failure first and folds into one line when all is well;
//   - a source that can't be read is named at its own part, and the other parts stay.
// The numbers are in overview.selftest.ts, the rest in e2e/specs/36-overview.spec.mjs.
// Run: node --import tsx scripts/overview-page.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { JobTrouble, RunDot } from "../lib/data/overview";
import type { OverviewNumber, OverviewPage } from "../lib/pages/overview";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const number = (value: number | null, over: Partial<OverviewNumber> = {}): OverviewNumber => ({ value, partial: false, note: "", days: Array(14).fill(value), ...over });
const trouble = (label: string, at: string, over: Partial<JobTrouble> = {}): JobTrouble => ({ job: label, label, at, href: `/system?job=${label.replace(" ", "-")}`, is: "failed", since: false, ...over });
const dots: RunDot[] = ["ok", "failed", "degraded"];
const QUIET: OverviewPage = {
  timeZone: "UTC", waiting: number(0), overdue: number(0, { change: 0 }), dueToday: number(0), failing: { ...number(0), latest: null },
  projects: { rows: [], more: 0, quiet: 3, unsure: false }, coming: [], flow: [{ date: "2026-12-15", opened: 1, closed: 2 }],
  health: { jobs: { dots: ["ok", "ok"], ok: 2, ended: 2, trouble: [] }, packs: { names: ["core-payments"], behind: [] }, backup: { at: "2026-12-14T23:28:00Z" } }, done: [], missing: {},
};

test("Overview", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { Overview } = await import("../components/overview/Overview");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const render = (view?: unknown) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(SearchParamsContext.Provider, { value: new URLSearchParams() as never }, h(Overview, { view: view as never }))));
  const draw = (over: Partial<OverviewPage> = {}) => {
    const html = render({ ...QUIET, ...over, asOf: new Date(NOW).toISOString() });
    const text = (part: string) => (html.split(`data-part="${part}"`)[1]?.split("<section")[0] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    return { html, text };
  };

  const quiet = draw();
  for (const words of ["No project needs attention", "and 3 quieter projects", "Nothing is due in the next 7 days", "Nothing changed since yesterday"]) assert.ok(quiet.html.includes(words), words);
  assert.match(quiet.text("health"), /All healthy.*2 job runs ok in 24h.*1 pack current.*last backup yesterday 23:28/);
  assert.doesNotMatch(quiet.html, /dodd-alert|data-tone="(amber|coral)"|lower is better/, "zero is a plain number");

  const mixed = draw({ waiting: number(12, { partial: true }), overdue: number(null), failing: { ...number(1, { change: 1 }), latest: { label: "Nightly review", at: "2026-12-15T03:00:00Z" } } });
  const cards = mixed.html.split(/class="dodd-metric[ "]/).slice(1, 5).map((card) => card.replace(/<[^>]+>/g, " "));
  assert.match(cards[0]!, /at least 12/);
  assert.match(cards[1]!, /–/);
  assert.doesNotMatch(cards[1]!, /\b0\b/, "a number that can't be read is no zero");
  assert.match(cards[3]!, /Nightly review failed 03:00/);

  const jobs = (list: JobTrouble[]) => draw({ health: { ...QUIET.health, jobs: { dots, ok: 45, ended: 47, trouble: list } } });
  const bad = jobs([trouble("Nightly review", "2026-12-15T03:00:00Z"), trouble("Usage report", "2026-12-15T01:00:00Z", { is: "check" }), trouble("Sync", "2026-12-14T23:00:00Z", { since: true })]);
  assert.match(bad.text("health"), /Jobs.*45 of 47 ok in 24h.*Nightly review · 03:00.*Usage report.*Check result.*Sync.*failed, ok since/);
  assert.ok(bad.html.includes('href="/system?job=Nightly-review"'), "a failure leads to its job");
  assert.doesNotMatch(bad.html.replace(/data-[a-z]+="degraded"/g, "").replace(/<span[^>]*data-part="spoken"[^>]*>[^<]*/g, ""), />[^<]*Degraded/, "the word is Check result");
  assert.match(jobs(["A", "B", "C", "D", "E"].map((name) => trouble(name, "2026-12-15T03:00:00Z", { is: "check" }))).text("health"), /2 more jobs with a result to look at/);

  const blind = draw({ coming: null, projects: null, done: null, missing: { numbers: [{ name: "Tasks", reason: "Not allowed" }], done: [{ name: "Activity log", reason: "Damaged" }] } });
  assert.match(blind.html, /read in full: Tasks</);
  assert.match(blind.text("done"), /read in full: Activity log/);
  assert.doesNotMatch(blind.html, /Nothing changed since yesterday|No project needs attention|Nothing is due/, "what isn't known is not called empty");
  assert.match(blind.text("health"), /All healthy/, "the other parts stay");
  assert.match(render(), /Reading…/, "before anything is read");
});
