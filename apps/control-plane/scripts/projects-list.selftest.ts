// Self-test: the Projects list (components/projects/ProjectsList.tsx), drawn without a browser.
//   - a row is one link with its numbers, the last change and how the project stands; what can't be read is a dash;
//   - Active is shown first, sorted by what needs the owner;
//   - names on tasks that are no project, and project files that can't be read, are named above the rows.
// The numbers and the rule are in project-hub.selftest.ts, the rest in e2e/specs/29-projects-list.spec.mjs.
// Run: node --import tsx scripts/projects-list.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ListedProject, ProjectsPage } from "../lib/pages/projects";
import { firstNames, notDone } from "../lib/pages/words";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const project = (key: string, name: string, weight: number, hoursAgo: number, over: Partial<ListedProject> = {}): ListedProject => ({
  key, name, weight, purpose: `What ${name} is for`, status: "active", state: "Quiet", open: 3, overdue: 0, dueToday: 0, decisions: 0, lastActivity: NOW - hoursAgo * 3600_000, ...over,
});
const ROWS = [
  project("CORAL", "Billing exports", 0, 50),
  project("HELIX", "Identity service", 1, 5, { dueToday: 1, state: "On track" }),
  project("PULSE", "Metrics pipeline", 0, 20, { state: "On track" }),
  project("ATLAS", "Payments platform", 8, 1, { open: 9, overdue: 1, decisions: 2, state: "Needs attention" }),
  project("VERGE", "Mobile checkout", 9, 1, { status: "paused", state: "Paused" }),
  project("LUMEN", "Search index", 0, 1, { status: "archived", state: "Archived" }),
];

test("the Projects list", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { ProjectsList } = await import("../components/projects/ProjectsList");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const draw = (query = "", over: Partial<ProjectsPage & { partial: { name: string; reason: string; item?: boolean }[] }> = {}) => {
    const view = { rows: ROWS, labels: [], partial: [], counts: {}, asOf: new Date(NOW).toISOString(), ...over };
    const html = renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, h(ProjectsList, { view }))));
    return { html, rows: html.split('class="dodd-row"').slice(1), keys: [...html.matchAll(/href="\/projects\/([^"]+)"/g)].map((m) => m[1]), count: /data-part="count"[^>]*>([^<]*)/.exec(html)?.[1] };
  };

  const plain = draw();
  assert.deepEqual([plain.keys, plain.count], [["ATLAS", "HELIX", "PULSE", "CORAL"], "4 of 6"], "by what waits, then by the last change");
  for (const words of ["Payments platform", "What Payments platform is for", "9 open", "1 overdue", "0 due today", "2 waiting", "1h ago", "Needs attention"]) assert.ok(plain.rows[0]!.includes(words), words);
  assert.ok(plain.rows.every((row) => row.match(/<a /g)?.length === 1), "one row is one link");
  assert.doesNotMatch(plain.html, /dodd-alert/, "nothing is wrong, nothing is said");

  assert.deepEqual(draw("status=all&sort=name").keys, ["CORAL", "HELIX", "PULSE", "VERGE", "ATLAS", "LUMEN"]);
  assert.deepEqual(draw("sort=activity").keys, ["ATLAS", "HELIX", "PULSE", "CORAL"]);
  assert.deepEqual(draw("status=paused").keys, ["VERGE"]);
  assert.ok(draw("status=paused").rows[0]!.includes("Paused"));
  assert.deepEqual([draw("q=helix").keys, draw("q=identity").keys, draw("q=metrics+for").keys], [["HELIX"], ["HELIX"], ["PULSE"]], "the key, the name and the description");
  const unread = draw("", { rows: [project("ATLAS", "Payments platform", 0, 1, { decisions: null, state: "Unknown" })] });
  for (const words of ["– waiting", "Unknown"]) assert.ok(unread.rows[0]!.includes(words), words);
  // Read in part: the number says so, as the project's page does.
  const some = draw("", { rows: [project("ATLAS", "Payments platform", 0, 1, { decisions: 3, atLeast: true, state: "Needs attention" })] });
  assert.ok(some.rows[0]!.includes("3+ waiting"), some.rows[0]);
  const tasks = draw("", { rows: [project("ATLAS", "Payments platform", 0, 1, { tasksUnread: true, state: "Unknown" })] });
  for (const words of ["3+ open", "– overdue", "– due today", "0 waiting"]) assert.ok(tasks.rows[0]!.includes(words), words);

  const strays = draw("", { labels: [{ label: "OLD", open: 3 }, { label: "side project", open: 1 }] }).html;
  assert.match(strays, /4 tasks use project labels that are not projects: OLD, side project</);
  for (const link of ["OLD", "side+project"]) assert.ok(strays.includes(`href="/tasks?view=list&amp;scope=open&amp;project=${link}"`), link);
  assert.match(draw("", { labels: [{ label: "OLD", open: 1 }] }).html, /1 task uses a project label that is not a project: OLD</);
  const many = draw("", { labels: ["A", "B", "C", "D"].map((label) => ({ label, open: 1 })) }).html;
  assert.match(many, /4 tasks use [^<]*: A, B, C and 1 more<[\s\S]*Details[\s\S]*4 labels/);
  assert.deepEqual([...many.split("4 labels")[1]!.matchAll(/project=(\w)"/g)].map((m) => m[1]), ["A", "B", "C", "D"], "every label has its link in the fold");
  assert.match(draw("", { partial: [{ name: "KITE", reason: "content/projects/kite/project.yaml is not valid", item: true }] }).html, /1 project can&#x27;t be read: KITE</);
  assert.deepEqual([firstNames([]), firstNames(["A"]), firstNames(["A", "B", "C", "D", "E"])], ["", "A", "A, B, C and 2 more"]);
  assert.deepEqual(
    [notDone("Not marked read", "The file is locked"), notDone("Not made stronger", 'no lesson "test-first"'), notDone("Not marked verified", "Dodd isn't answering. If it doesn't come back in a minute, start Dodd again."), notDone("Not made stronger", "Lesson a has a change waiting for approval: approve or undo it before escalating.")],
    ["Not marked read: The file is locked. Try again.", 'Not made stronger: no lesson "test-first". Try again.', "Not marked verified: Dodd isn't answering. If it doesn't come back in a minute, start Dodd again.", "Not made stronger: Lesson a has a change waiting for approval: approve or undo it before escalating."],
  );

  const none = draw("", { rows: [] });
  assert.match(none.html, /No projects yet/);
});
