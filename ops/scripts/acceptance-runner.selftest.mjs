#!/usr/bin/env node
// Self-test for the pure parts of the dashboard acceptance runner: route parsing,
// the overflow and axe filters, the dialog verdict, the summary table and the
// synthetic workspace. No browser and no server (the runner itself is opt-in).
//
//   node ops/scripts/acceptance-runner.selftest.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VIEWPORTS, blocking, dialogProblems, overflows, parseRoutes, routeSlug, summarize, syntheticWorkspace } from "./acceptance-runner.mjs";

assert.deepEqual(parseRoutes("/, tasks,/library/lessons ,"), ["/", "/tasks", "/library/lessons"]);
assert.equal(routeSlug("/"), "home");
assert.equal(routeSlug("/library/project-context/updates"), "library-project-context-updates");
assert.deepEqual(VIEWPORTS.map((v) => v.width), [390, 1024, 1440]);

assert.equal(overflows({ scrollWidth: 390 }, VIEWPORTS[0]), false, "equal to the viewport is not overflow");
assert.equal(overflows({ scrollWidth: 391 }, VIEWPORTS[0]), true);

const found = [{ id: "a", impact: "critical" }, { id: "b", impact: "serious" }, { id: "c", impact: "moderate" }, { id: "d", impact: "minor" }];
assert.deepEqual(blocking(found).map((v) => v.id), ["a", "b"], "only serious and critical fail the run");

const good = { opened: true, focusInside: true, escaped: [], orderMismatch: [], closed: true, focusReturned: true, activeAfter: "button" };
assert.deepEqual(dialogProblems(good), []);
assert.deepEqual(dialogProblems({ opened: false }), ["the dialog did not open"]);
assert.equal(dialogProblems({ ...good, escaped: [2] }).length, 1);
assert.equal(dialogProblems({ ...good, orderMismatch: ["step 1: 3, expected 1"] }).length, 1);
assert.match(dialogProblems({ ...good, focusReturned: false, activeAfter: "body" })[0], /return to the opener \(it is on body\)/);
assert.deepEqual(dialogProblems({ ...good, closed: false, focusReturned: false }), ["Escape did not close the dialog"]);

const table = summarize([
  { route: "/a", status: 200, checks: [{ viewport: VIEWPORTS[0], overflow: { scrollWidth: 400 }, axe: [{ id: "color-contrast", impact: "serious" }] }], dialogs: [] },
  { route: "/b", status: 404, checks: [{ viewport: VIEWPORTS[2], overflow: null, axe: [] }], dialogs: [{ viewport: VIEWPORTS[2], problems: ["x"] }] },
]);
assert.match(table, /`\/a` \| 200 \| color-contrast \(serious\) \| 390: 400 \| - \|/);
assert.match(table, /`\/b` \| 404 \| - \| - \| 1440: x \|/);

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "acceptance-selftest-"));
try {
  syntheticWorkspace(ws);
  for (const f of ["dodd.config.yaml", "content/tasks/T-0001-sample-todo.md", "content/inbox/2026-12-01-first-note.md", "content/missions/2026-12-01-sample-mission/README.md"]) {
    assert.ok(fs.existsSync(path.join(ws, f)), `${f} exists`);
  }
} finally {
  fs.rmSync(ws, { recursive: true, force: true });
}
console.log("Acceptance runner helpers: routes, overflow, axe filter, dialog verdict, summary and synthetic workspace.");
