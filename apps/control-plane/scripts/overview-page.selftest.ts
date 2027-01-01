// Self-test: Overview (components/overview/Overview.tsx), drawn without a browser.
//   - a number that isn't known is a dash, one read in part has a "+" and its reason, and only a change that is known is shown;
//   - Health says "Check result" for a run whose result needs a look, puts a failure first, says of one that ended well since when it
//     failed, without a check beside it, and folds into one line when all is well;
//   - one alert above the numbers names every source that can't be read, once; the parts say what isn't known, and the others stay.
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
const trouble = (label: string, at: string, over: Partial<JobTrouble> = {}): JobTrouble => ({ job: label, label, at, href: `/system?job=${label.replace(" ", "-")}`, is: "failed", refused: false, since: false, ...over });
const dots: RunDot[] = ["ok", "failed", "degraded"];
const QUIET: OverviewPage = {
  timeZone: "UTC", waiting: number(0), overdue: number(0, { change: 0 }), dueToday: number(0), failing: { ...number(0), latest: null },
  projects: { rows: [], more: 0, quiet: 3, unsure: false }, coming: [], flow: [{ date: "2026-12-15", opened: 1, closed: 2 }],
  health: { jobs: { dots: ["ok", "ok"], ok: 2, ended: 2, trouble: [], idle: null }, packs: { names: ["core-payments"], behind: [], partial: false }, backup: { at: "2026-12-14T23:28:00Z" }, push: null }, done: [], start: null, missing: {},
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
  for (const words of ["No project needs attention", "All 3 projects", "Nothing is due in the next 7 days", "No release, mission, roadmap step or agent task was finished since yesterday"]) assert.ok(quiet.html.includes(words), words);
  assert.match(quiet.text("health"), /All healthy.*2 job runs ok in 24h.*1 pack current.*last backup yesterday 23:28/);
  assert.doesNotMatch(quiet.html, /dodd-alert|data-tone="(amber|coral)"|lower is better/, "zero is a plain number");

  // A project's row is that of the Projects list: "3+", and a 0 from which something may be missing isn't known.
  const row = { key: "ATLAS", name: "Payments platform", status: "active", state: "Needs attention", open: 2, overdue: 0, dueToday: 0, decisions: 3, atLeast: true, tasksUnread: true, lastActivity: NOW, weight: 9 } as const;
  assert.match(draw({ projects: { rows: [row], more: 0, quiet: 0, unsure: true } }).text("projects"), /2\+ open .*– overdue .*– due today .*3\+ waiting/);

  const mixed = draw({
    waiting: number(12, { partial: true, note: "12 questions · GitHub isn't loaded yet" }), overdue: number(null), dueToday: number(0, { partial: true, note: "1 task file can't be read" }),
    failing: { ...number(1, { partial: true, note: "The last run of 1 job isn't known" }), latest: { label: "Nightly review", at: "2026-12-15T03:00:00Z" } },
  });
  const cards = mixed.html.split(/class="dodd-metric[ "]/).slice(1, 5).map((card) => card.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'"));
  assert.match(cards[0]!, /\b12\+.*12 questions · GitHub isn't loaded yet/);
  assert.match(cards[1]!, /–/);
  assert.match(cards[2]!, /–.*1 task file can't be read/, "nothing found in what could be read is not known, as at the menu's count");
  for (const card of cards.slice(1, 3)) assert.doesNotMatch(card, /\b0\b/, "a number that can't be read is no zero");
  assert.match(cards[3]!, /1\+.*Nightly review failed 03:00 · The last run of 1 job isn't known/);
  assert.doesNotMatch(mixed.html, /dodd-alert/, "what only makes a number uncertain is said at that number");

  // The first steps: only while the loader has some, a check only for what is done, and what can't be read is said and not checked.
  assert.doesNotMatch(quiet.html, /First steps/);
  const start = (connected: boolean | null, project: string | null = null) => draw({ start: { agent: { connected, command: "npx made-up sync codex" }, project, workspace: "/ws" } }).html;
  const states = (html: string) => [...(html.split('data-part="start"')[1]!.split("</ol>")[0]!).matchAll(/dodd-status" data-kind="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(states(start(false)), ["todo", "todo", "todo"]);
  assert.ok(start(false).includes("npx made-up sync codex") && start(false).includes("Add my project at &lt;folder&gt; to Dodd and make a task for what I want to do next."));
  assert.deepEqual(states(start(null)), ["todo", "todo", "todo"], "not known is not done");
  assert.match(start(null).replaceAll("&#x27;", "'"), /Whether an agent is connected can't be read/);
  assert.deepEqual(states(start(true, "Sample ledger")), ["done", "done", "todo"]);
  assert.match(start(true, "Sample ledger"), /Make a task in Dodd for what I want to do next in Sample ledger\./);
  assert.doesNotMatch(start(true, "Sample ledger"), /npx made-up|Add project/, "a step that is done says no more what to do");

  const jobs = (list: JobTrouble[]) => draw({ health: { ...QUIET.health, jobs: { dots, ok: 45, ended: 47, trouble: list, idle: null } } });
  const bad = jobs([trouble("Nightly review", "2026-12-15T03:00:00Z"), trouble("Usage report", "2026-12-15T01:00:00Z", { is: "check" }), trouble("Sync", "2026-12-14T23:00:00Z", { since: true })]);
  assert.match(bad.text("health"), /Jobs.*45 of 47 ok in 24h.*Nightly review · 03:00.*Usage report · its report can(?:'|&#x27;)t be read, check the result.*recovered: Sync · failed yesterday 23:00, ok since/);
  const results = jobs([trouble("Digest", "2026-12-15T03:00:00Z", { is: "check", refused: true }), trouble("Mail", "2026-12-15T02:00:00Z", { is: "check", refused: true, since: true }), trouble("Sync", "2026-12-15T01:00:00Z", { is: "check", since: true })]).text("health").replaceAll("&#x27;", "'");
  assert.match(results, /stale: Digest · a tool was refused, check the result.*recovered: Mail · a tool was refused 02:00, ok since.*recovered: Sync · its report couldn't be read 01:00, ok since/, "what was wrong, and what to do");
  assert.match(bad.html, /<a[^>]*href="\/system\?job=Sync"[^>]*>(<span[^>]*>recovered: <\/span>)?Sync · failed/, "its words lead to the run");
  assert.match(bad.html, /aria-label="The last run of each job, 3 runs: 1 ok, 1 failed, 1 degraded"/);
  assert.ok(bad.html.includes('href="/system?job=Nightly-review"'), "a failure leads to its job");
  assert.doesNotMatch(bad.html.replace(/data-[a-z]+="degraded"/g, "").replace(/<span[^>]*data-part="spoken"[^>]*>[^<]*/g, ""), />[^<]*Degraded/, "no word of the code");
  const some = (names: string, over: Partial<JobTrouble>, last = over) => jobs([...names].map((name, i) => trouble(name, "2026-12-15T03:00:00Z", i < names.length - 1 ? over : last))).text("health");
  assert.match(some("ABCDE", { is: "check" }), /stale: 2 more jobs · a result to look at/);
  assert.match(some("ABCDE", { since: true }), /recovered: 2 more jobs · failed earlier, ok since/, "nothing to look at when all of them are well");
  assert.match(some("ABCDE", { since: true }, { since: true, is: "check" }), /recovered: 2 more jobs · a bad result earlier, ok since/);
  const four = some("ABCD", { since: true });
  assert.match(four, /recovered: D · failed 03:00, ok since/, "a single job that is left has the line for itself");
  assert.doesNotMatch(four, /more job/);

  // Nothing wrong, and nothing unknown: only then is one green line true.
  const { jobs: calm, packs } = QUIET.health, weekly = trouble("Weekly report", "2026-12-13T08:00:00Z", { href: "/system?job=weekly&run=7" });
  const failing = (value: number | null, over: Partial<OverviewNumber> = {}, latest: OverviewPage["failing"]["latest"] = null) => ({ ...number(value, over), latest });
  const older = draw({ failing: failing(1, {}, weekly), health: { ...QUIET.health, jobs: { ...calm!, trouble: [weekly] } } });
  assert.match(older.text("health"), /failed: Jobs · 2 of 2 ok in 24h.*Weekly report · 13 Dec 08:00/, "a failure of before the 24 hours");
  assert.ok(older.html.includes('href="/system?job=weekly&amp;run=7"'), "leads to its log");
  for (const [state, over, words] of [
    ["a failing job", { failing: failing(1, {}, weekly) }, /failed: Jobs.*Weekly report/],
    ["failing jobs that aren't known", { failing: failing(null) }, /unavailable: Jobs/],
    ["failing jobs known in part", { failing: failing(0, { partial: true }) }, /unavailable: Jobs/],
    ["a scheduler that is off", { health: { ...QUIET.health, jobs: { ...calm!, idle: "off" } } }, /stale: Jobs · 2 of 2 ok in 24h · scheduler is off/],
    ["a job that failed and runs again", { health: { ...QUIET.health, jobs: { ...calm!, trouble: [{ ...weekly, now: "running" }] } } }, /stale: Jobs · 2 of 2 ok in 24h.*stale: Weekly report · failed, runs again now.*13 Dec 08:00/],
    ["a job that failed and was switched off", { health: { ...QUIET.health, jobs: { ...calm!, trouble: [{ ...weekly, now: "off" }] } } }, /stale: Weekly report · failed, is switched off now/],
    ["paused jobs", { health: { ...QUIET.health, jobs: { ...calm!, idle: "paused" } } }, /stale: Jobs.*all jobs are paused/],
    ["a pack that can't be read", { health: { ...QUIET.health, packs: { ...packs!, partial: true } } }, /stale: Packs · 1 current, not all can be read/],
    ["only packs that can't be read", { health: { ...QUIET.health, packs: { names: [], behind: null, partial: true } } }, /unavailable: Packs/],
    ["no backup", { health: { ...QUIET.health, backup: "none" } }, /stale: Backups · none yet/],
    ["an old backup", { health: { ...QUIET.health, backup: { at: "2026-12-01T00:00:00Z" } } }, /stale: Backups/],
    ["a source that is named", { missing: { health: [{ name: "Packs", reason: "Not allowed" }] } }, /healthy: Jobs/],
  ] as [string, Partial<OverviewPage>, RegExp][]) {
    const text = draw(over).text("health");
    assert.doesNotMatch(text, /All healthy/, state);
    assert.match(text, words, state);
  }
  assert.match(draw({ projects: { rows: [], more: 0, quiet: 3, unsure: true } }).text("projects"), /No project is known to need attention(?!.*(?:All|other)).* 3 projects/, "not all of them, where some may be missing");
  assert.match(draw({ projects: { rows: [], more: 0, quiet: 1, unsure: false } }).text("projects"), /No project needs attention.* 1 project\b/);
  assert.match(draw({ projects: { rows: [row], more: 2, quiet: 3, unsure: false } }).text("projects"), /and 2 more with work waiting, and 3 quieter projects/);
  assert.match(draw({ missing: { coming: [{ name: "Tasks", reason: "Damaged" }] } }).text("coming"), /Nothing is known to be due in the next 7 days/);

  // In one column the rest waits behind a button, so a dated step after the 20th row can be reached.
  const comes = (n: number) => draw({ coming: Array.from({ length: n }, (_, i) => ({ id: String(i), date: "2026-12-16", key: null, title: `Step ${i}`, owner: null, status: { is: "todo", label: "To do" }, href: "/roadmaps/plan" })) }).html;
  assert.match(comes(23), /Step 22<[\s\S]*>Show 3 more</);
  assert.doesNotMatch(comes(20), /Show \d+ more/);

  // A push of the content that was stopped on purpose: one amber notice with the reason and what to do, and Health is not "All healthy".
  const stop = (why: string, files: string[] = [], more = 0) => draw({ health: { ...QUIET.health, push: { why, files, more } } });
  const held = stop("key", ["content/inbox/note.md"]);
  assert.match(held.html, /class="dodd-alert" data-tone="warning"[\s\S]*role="status"/, "amber, and announced like its neighbours");
  assert.match(held.text("top"), /Warning: The last push of your content was stopped: there is what looks like a key in content\/inbox\/note\.md\. Take it out, then let Dodd push again\. .*Decisions waiting/);
  assert.doesNotMatch(held.text("health"), /All healthy/);
  const says = (...args: Parameters<typeof stop>) => stop(...args).text("top").replaceAll("&#x27;", "'");
  assert.match(says("key", [], 1), /a key in a file\. Take/, "a name that isn't safe to show");
  assert.match(says("key", ["a.md", "b.md", "c.md", "d.md"], 2), /a key in a\.md, b\.md, c\.md and 3 more\. Take/);
  assert.match(says("key", ["a.md"], 1), /a key in a\.md and 1 more\. Take/);
  assert.match(says("staged", ["a.md"]), /: a\.md is staged/);
  for (const why of ["key-in-commit", "commits", "waiting", "diverged", "staged", "branch", "link", "commit-hook", "hook", "server"]) assert.doesNotMatch(says(why), /: let Dodd push again in a terminal/, why);
  for (const why of ["key", "key-in-commit", "waiting", "diverged", "staged", "branch", "link", "commit-hook", "of-a-newer-dodd"]) assert.match(says(why), /let Dodd push (again|all)/i, `${why}: a git push by hand would skip the scan for keys`);
  for (const why of ["hook", "server"]) assert.match(says(why), /Run git push in a terminal to see why\./, `${why}: Dodd's own push doesn't show their words`);
  assert.match(says("commits"), /hasn't checked them all for keys\. Check them, then push/, "nobody is told to push a key");
  for (const why of ["of-a-newer-dodd", "constructor"]) assert.match(says(why), /was stopped: let Dodd push again in a terminal to see why\./, why);
  // One that failed: the same notice, other words.
  const unsent = stop("network");
  assert.match(unsent.html, /class="dodd-alert" data-tone="warning"/);
  assert.doesNotMatch(unsent.text("health"), /All healthy/);
  assert.match(says("network"), /Warning: The last push of your content failed: there was no connection to the remote\. Check the network/);
  assert.match(says("sign-in"), /failed: the sign-in to the remote is missing or was refused, .* Run git push --dry-run origin main .* until it works without asking; .* docs\/maintenance\.md says/);
  assert.match(says("rights"), /failed: this sign-in has no right to write to the remote\. Ask the owner/);
  assert.match(says("other"), /failed for another reason\. The log of the content-commit job \(System &gt; Jobs\)/);
  for (const why of ["network", "sign-in", "rights", "other"]) assert.doesNotMatch(says(why), /was stopped|git push(?! --dry-run)/, `${why}: a git push by hand would skip the scan for keys`);

  const TASKS = { name: "Tasks", reason: "Not allowed" };
  const blind = draw({ coming: null, projects: null, done: null, missing: { numbers: [TASKS], coming: [TASKS], done: [{ name: "Activity log", reason: "Damaged" }] } });
  assert.equal(blind.html.split("dodd-alert ").length + blind.html.split('dodd-alert"').length - 2, 1, "one alert");
  assert.match(blind.text("top").replaceAll("&#x27;", "'"), /Some of this page can't be read: Tasks, Activity log .*Retry.*Decisions waiting/, "above the numbers, each source once");
  assert.equal(blind.html.split("Not allowed").length, 2, "and each reason once");
  assert.match(blind.text("done"), /Nothing is known to have been finished since yesterday/);
  assert.doesNotMatch(blind.html, /was finished since yesterday|No project needs attention|Nothing is due/, "what isn't known is not called empty");
  assert.match(blind.text("health"), /All healthy/, "the other parts stay");
  const { eachOnce } = await import("../lib/pages/words");
  const plan = "The roadmap plan can't be read in full", steps = "a dated step may be missing.";
  assert.deepEqual(eachOnce([{ name: "Roadmaps", reason: plan }, { name: "Packs", reason: "Not allowed" }, { name: "Roadmaps", reason: `${plan}, so ${steps}` }, { name: "Roadmaps", reason: `The roadmap other can't be read, so ${steps}` }]), [
    { name: "Roadmaps", reason: `${plan}. A dated step may be missing. The roadmap other can't be read, so ${steps}` }, { name: "Packs", reason: "Not allowed" },
  ], "a fault once, and nothing that has to be corrected is left out");
  const { inWords, projectFileFault } = await import("../lib/pages/words");
  assert.deepEqual(["ENOTDIR: not a directory, scandir 'C:\\w\\content'", "ENOSPC: no space left on device, write", "ELOOP: too many symbolic links", "The file is locked", "EACH: of them"].map(inWords),
    ["a file stands where a folder should be (ENOTDIR)", "the disk is full (ENOSPC)", "the system says ELOOP", "The file is locked", "the system says EACH"], "a message of the file system says what it means, without a path");
  const [kite, lark] = ["kite", "lark"].map((name) => `content/projects/${name}/project.yaml`), fault = "can't be read or has a mistake in it.";
  assert.deepEqual([
    `Project manifest ${kite} is invalid.`, `Project manifest ${kite} is invalid (line 3). Project manifest ${lark} is invalid.`, "Duplicate project key KITE in project manifests.",
    "Project manifests must be valid, safe version 1 files or legacy Worktrees profiles.", "Something else",
  ].map(projectFileFault), [
    `${kite} ${fault} Correct the file, then retry.`, `${kite} can't be read or has a mistake in it (line 3). ${lark} ${fault} Correct these files, then retry.`, "Two project files have the key KITE. Give one of them another key, then retry.",
    "This folder or a file in it can't be read. Check it, then retry.", "Something else",
  ], "each project file by its name, and what to do");
  assert.deepEqual(eachOnce([{ name: "Missions", reason: "bad indentation at line 2, column 1:\n" }, { name: "Missions", reason: "Some rows have no title:" }]), [{ name: "Missions", reason: "bad indentation at line 2, column 1. Some rows have no title" }]);

  const failed = render({ ...QUIET, projects: null, coming: null, done: null, asOf: new Date(NOW).toISOString(), error: { name: "Overview", reason: "It broke" } }).replaceAll("&#x27;", "'");
  assert.equal(failed.split("Not known: Overview can't be read.").length, 4, "one sentence in each part, and it isn't known that the tasks are at fault");
  assert.doesNotMatch(failed, /the tasks can't be read/);
  assert.match(blind.html.replaceAll("&#x27;", "'"), /Not known: the tasks can't be read\./);
  assert.match(render(), /Loading…/, "before anything is read");
  // The list behind this link has tasks alone, so it doesn't promise all that comes up.
  assert.match(quiet.html, /href="\/tasks\?due=week"[^>]*>(<span[^>]*>)?Tasks due this week/);
  assert.doesNotMatch(quiet.html + bad.html + blind.html, /All upcoming|[→←▸›]/, "and no arrow is a character");
});
