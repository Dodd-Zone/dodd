// Self-test: the task inspector's read mode (components/tasks/TaskRead.tsx) shows a linked worktree's branch once
// (V60-79): a package chip that names the branch is the Branch row, with its state, not a second row.
// Run: node --import tsx scripts/tasks-views.selftest.ts
import assert from "node:assert/strict";
import type { Task } from "@dodd/tasks";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { TaskRead } = await import("../components/tasks/TaskRead");

  const task = { id: "T-0001", status: "todo", owner: "me", title: "Offline cache", body: "", branch: "feat/offline-cache", repo: "github.com/example/app", created: "2026-12-01T00:00:00Z", updated: "2026-12-01T00:00:00Z" } as unknown as Task;
  const render = (chips: { label: string; tone?: "ok" | "warn" | "danger" }[]) =>
    renderToStaticMarkup(h(TaskRead, { task, body: "", statuses: [{ id: "todo", label: "To do", category: "open" }] as never[], priorities: [], projects: [], chips }));
  const count = (html: string, text: string) => html.split(text).length - 1;

  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  };

  check("a chip that names the branch replaces the Branch row: the branch is shown once, with its state", () => {
    const html = render([{ label: "feat/offline-cache", tone: "warn" }]);
    assert.equal(count(html, "feat/offline-cache"), 2, "once as text and once as the chip's tooltip, in the one chip");
    assert.equal(count(html, "<dt>Branch</dt>"), 1);
    assert.doesNotMatch(html, /<code>feat\/offline-cache<\/code>/);
    assert.doesNotMatch(html, /<dt>State<\/dt>/);
  });
  check("another chip stays under State, beside the branch", () => {
    const html = render([{ label: "feat/offline-cache" }, { label: "2 ahead", tone: "ok" }]);
    assert.equal(count(html, "<dt>Branch</dt>"), 1);
    assert.match(html, /<dt>State<\/dt><dd>.*2 ahead/);
    assert.equal(count(html, ">feat/offline-cache<"), 1);
  });
  check("with no chip the branch is the plain Branch row", () => {
    const html = render([]);
    assert.match(html, /<dt>Branch<\/dt><dd><code>feat\/offline-cache<\/code><\/dd>/);
  });

  console.log(`\n${passed} task read checks passed`);
})();
