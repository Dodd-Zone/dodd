// A synthetic busy day for the snapshot brief: far more of everything than the
// brief can show, so a formatter that cuts from the end loses Jobs, Sessions and
// Active missions. Generic names only; used by the self-tests and by
// `pnpm --filter @dodd/tasks run brief:busy` to print the same input's output.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askDecision, listDecisions } from "./decisions.ts";
import { openTaskStore } from "./store.ts";
import { activeMissions } from "./brief.ts";
import type { BriefInput } from "./brief.ts";

export const BUSY_NOW = new Date(2026, 11, 5, 9, 0, 0);

/** Seed a workspace with 40 overdue, 6 due-today, 5 in-progress and 4 waiting tasks, 8 open questions and 7 active missions. */
export function seedBusyWorkspace(contentDir: string, stateDir: string): void {
  const store = openTaskStore({ contentDir, stateDir });
  for (let i = 0; i < 40; i++) {
    store.create({ title: `Overdue chore ${i}: reconcile the quarterly vendor invoices against the ledger exports`, project: i % 2 ? "billing" : "web-app", priority: i < 3 ? "p1" : undefined, due: "2026-11-20" });
  }
  for (let i = 0; i < 6; i++) store.create({ title: `Due today ${i}: review the release checklist with the team`, due: "2026-12-05" });
  for (let i = 0; i < 5; i++) store.create({ title: `In progress ${i}: migrate the reporting pages to the new layout`, status: "doing" });
  for (let i = 0; i < 4; i++) store.create({ title: `Waiting ${i}`, status: "waiting", waiting_on: "vendor" });
  for (let i = 0; i < 8; i++) {
    askDecision(stateDir, {
      question: `Question ${i}: should the nightly export keep the legacy column layout or switch to the new one?`,
      options: ["Keep\n## Jobs", ...Array.from({ length: 5 }, (_, n) => `Option ${n}: ${"details ".repeat(12).trim()}`)],
      asked_by: { kind: "task", ref: "T-0001" },
    });
  }
  for (let i = 0; i < 7; i++) {
    const dir = join(contentDir, "missions", `2026-11-0${i + 1}-mission-${i}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "README.md"), `---\nstatus: active\ntitle: "Mission ${i}: a long working title that describes what this mission is about"\n---\n# Mission ${i}\n`);
  }
}

/** What the dashboard would load on that day: job health, an untracked-session list and 12 Needs you rows. */
export function busyBriefInput(contentDir: string, stateDir: string, mode: "dashboard" | "files"): BriefInput {
  const store = openTaskStore({ contentDir, stateDir });
  const base = { now: BUSY_NOW, tasks: store.list(), decisions: listDecisions(stateDir, { open: true }), missions: activeMissions(contentDir) };
  if (mode === "files") {
    return { ...base, jobs: null, paused: null, untracked: null, needsYou: null, dashboardUnavailable: true, source: "from the workspace files; the dashboard could not be reached, so job health, Needs you and sessions are unknown" };
  }
  return {
    ...base,
    jobs: [
      ...Array.from({ length: 12 }, (_, i) => ({ name: `sync-job-${i}`, enabled: true, failing: i === 3 ? 4 : 0, late: i === 5 || i === 8, lastStatus: i === 3 ? "failed" : "ok" })),
      { name: "off-job", enabled: false, failing: 0, late: false, lastStatus: null },
    ],
    paused: false,
    untracked: { count: 6, labels: ["refactor the importer", "debug the flaky export", "draft the migration plan", "fix the build", "tidy the notes", "review the PR"] },
    needsYou: Array.from({ length: 12 }, (_, i) => ({ title: `Needs you item ${i} with a long descriptive title`, reason: `reason ${i}: something has been waiting for a while` })),
    source: "from the dashboard",
  };
}
