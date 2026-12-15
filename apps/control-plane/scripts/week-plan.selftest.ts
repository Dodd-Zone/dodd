// Self-test: the weekly plan on Tasks (components/tasks/WeekPlan.tsx), rendered to
// static markup from buildWorkPlan, the plan Today summarises (owner decision 31):
//   - Overdue first, then Today and each later day, then Later, then No dates;
//   - every open task is in exactly one column: waiting and blocked ones (dated or not) in
//     "Waiting or blocked" with their status, so the columns add up to the "N open" heading;
//   - nothing is capped: every task of a busy day is a button, no "+N more";
//   - a planned day is marked, the open task is aria-current;
//   - the empty plan still says so (no dates, nothing planned).
// Run: node --import tsx scripts/week-plan.selftest.ts
import assert from "node:assert/strict";
import type { Task } from "@dodd/tasks";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { WeekPlan, weekPlanOf } = await import("../components/tasks/WeekPlan");

  let n = 0;
  const task = (f: Partial<Task> & { title: string }): Task =>
    ({ id: `T-${String(++n).padStart(4, "0")}`, status: "todo", owner: "me", body: "", created: "2026-12-01T00:00:00Z", updated: "2026-12-01T00:00:00Z", ...f }) as unknown as Task;
  const TODAY = "2026-12-14";
  const STATUSES = [{ id: "todo", label: "To do", category: "open" }, { id: "waiting", label: "Waiting", category: "waiting" }, { id: "blocked", label: "Blocked", category: "blocked" }] as never[];
  const plan = (tasks: Task[]) => weekPlanOf(tasks, TODAY, [], []);
  const html = (p: ReturnType<typeof plan>, selected: string | null = null) => renderToStaticMarkup(h(WeekPlan, { plan: p, statuses: STATUSES, selected, onOpen: () => {}, listHref: "/tasks?view=list" }));

  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  };

  const late = task({ title: "Renew the signing certificate before the audit", due: "2026-12-10", priority: "p1" });
  const busy = Array.from({ length: 9 }, (_, i) => task({ title: `Review the migration step ${i + 1}, a title long enough to wrap on a phone`, due: "2026-12-15" }));
  const planned = task({ title: "Draft the release notes", scheduled: "2026-12-16" });
  const far = task({ title: "Archive last quarter's reports", due: "2027-02-01" });
  const undated = task({ title: "Tidy the brain dump" });
  const waiting = task({ title: "Waiting on legal", status: "waiting", due: "2026-12-15", waiting_on: "legal" });
  const blockedUndated = task({ title: "Blocked on the vendor", status: "blocked" });
  const readyUndated = task({ title: "Agent can take this", owner: "ai", body: "## Brief\nDo it.\n" });
  const all = [late, ...busy, planned, far, undated, waiting, blockedUndated, readyUndated];
  const markup = html(plan(all), busy[0].id);

  check("columns run Overdue, Today, the later days, Later, Waiting or blocked, No dates", () => {
    const labels = [...markup.matchAll(/<h[23] class="wk-col-h"><span>([^<]+)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(labels, ["Overdue", "Today", "Tue 15", "Wed 16", "Later", "Waiting or blocked", "No dates"]);
  });
  check("Later, Waiting or blocked and No dates are their own labelled section under the dated grid, each count linked from the summary", () => {
    const grid = markup.slice(markup.indexOf('<div class="wk-grid">'), markup.indexOf('<section class="wk-apart"'));
    assert.deepEqual([...grid.matchAll(/<h2 class="wk-col-h"><span>([^<]+)<\/span>/g)].map((m) => m[1]), ["Overdue", "Today", "Tue 15", "Wed 16"]);
    const apart = markup.slice(markup.indexOf('<section class="wk-apart"'));
    assert.match(apart, /<h2 class="wk-apart-h">Not on a day<\/h2>/);
    assert.deepEqual([...apart.matchAll(/<h3 class="wk-col-h"><span>([^<]+)<\/span>/g)].map((m) => m[1]), ["Later", "Waiting or blocked", "No dates"]);
    const summary = markup.slice(0, markup.indexOf('<div class="wk-grid">'));
    for (const id of ["wk-later", "wk-stuck", "wk-none"]) {
      assert.match(summary, new RegExp(`href="#${id}"`));
      assert.match(markup, new RegExp(`<section id="${id}" class="wk-col"`));
    }
  });
  check("a busy day lists every task: nothing is hidden behind +N more", () => {
    assert.equal((markup.match(/<span class="wk-task-title">Review the migration step/g) ?? []).length, 9);
    assert.doesNotMatch(markup, /\+\d+ more/);
  });
  check("each task is a button with its key and title", () => {
    assert.match(markup, /<button type="button" class="wk-task"[^>]*title="T-0001 Renew the signing certificate before the audit"/);
  });
  check("the open task is aria-current, and only that one", () => {
    assert.equal((markup.match(/aria-current="true"/g) ?? []).length, 1);
  });
  check("a late task says how late, a planned day is marked", () => {
    assert.match(markup, /p1 · 4 days late/);
    assert.match(markup, /planned day/);
  });
  check("waiting and blocked tasks have their own column, with status, dated or not", () => {
    const col = markup.slice(markup.indexOf('data-kind="stuck"'), markup.indexOf('data-kind="none"'));
    assert.match(col, /Waiting on legal/);
    assert.match(col, /Blocked on the vendor/);
    assert.match(col, /Waiting · waiting on legal/);
    assert.match(col, /Blocked/);
  });
  check("no dates lists the undated open tasks, ready-for-an-agent ones too", () => {
    assert.match(markup, /aria-label="No dates, 2 tasks"[\s\S]*Tidy the brain dump/);
    assert.match(markup, /Agent can take this/);
  });
  check("every open task is in exactly one column, so the columns add up to the open count", () => {
    const refs = [...markup.matchAll(/<span class="wk-task-ref">([^<]+)<\/span>/g)].map((m) => m[1]);
    assert.equal(refs.length, all.length);
    assert.equal(new Set(refs).size, all.length);
    assert.deepEqual([...refs].sort(), all.map((t) => t.id).sort());
  });
  check("an empty plan shows Today and No dates, both saying so", () => {
    const m = html(plan([]));
    assert.match(m, /Nothing planned/);
    assert.match(m, /Everything open has a date/);
    assert.doesNotMatch(m, /Overdue/);
  });
  check("undated tasks past the cap link to the list", () => {
    const m = html(plan(Array.from({ length: 15 }, (_, i) => task({ title: `Idea ${i}` }))));
    assert.match(m, /3 more in the list/);
    assert.match(m, /href="\/tasks\?view=list"/);
  });

  console.log(`\n${passed} week plan checks passed`);
})();
