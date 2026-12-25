// Self-test: the Roadmaps list (components/roadmaps/RoadmapsList.tsx), drawn without a browser.
//   - a row is one link with its steps, streams, at most one warning, the last change and the status;
//   - Active is shown first, and the count is over all of them;
//   - the project has a column and a filter only once a roadmap has one, and a choice for those without;
//   - the list of one project shows only its own.
// The rest is in e2e/specs/28-roadmaps-list.spec.mjs. Run: node --import tsx scripts/roadmap-list.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ListedRoadmap } from "../lib/pages/roadmaps";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const roadmap = (title: string, status: string, over: Partial<ListedRoadmap> = {}): ListedRoadmap => ({
  slug: title.toLowerCase().replaceAll(" ", "-"), title, status, kind: "program", streamCount: 2, streams: [{ id: "s", title: "Release train", pct: 0 }],
  waiting: { actions: 0, decisions: 0, total: 0 }, waitingCount: 0, driftCount: 0, readyCount: 0, unprovenCount: 0,
  counts: { done: 9, doing: 2, waiting: 1, blocked: 0, todo: 2, dropped: 0, total: 14, pct: 64 }, mtime: NOW - 2 * 3600_000, ...over,
});
const ROWS = [
  roadmap("Payments", "active", { driftCount: 3 }),
  roadmap("Search", "active", { driftCount: 1, streamCount: 1 }),
  roadmap("Pilot", "draft"),
  roadmap("Ledger", "complete"),
  roadmap("Old reports", "archived"),
];

test("the Roadmaps list", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { RoadmapsList } = await import("../components/roadmaps/RoadmapsList");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const draw = (rows: ListedRoadmap[], query = "", project?: string) => {
    const view = { rows, partial: [], counts: {}, asOf: new Date(NOW).toISOString() };
    const html = renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, h(RoadmapsList, { view, project }))));
    return {
      html,
      rows: html.split('class="dodd-row"').slice(1),
      titles: [...html.matchAll(/href="\/roadmaps\/([^"]+)"/g)].map((m) => m[1]),
      count: /data-part="count"[^>]*>([^<]*)/.exec(html)?.[1],
      keys: [...html.matchAll(/class="dodd-key"[^>]*>([^<]*)/g)].map((m) => m[1]),
    };
  };

  const plain = draw(ROWS);
  assert.deepEqual([plain.titles, plain.count], [["payments", "search"], "2 of 5"]);
  for (const words of ["9 of 14", "2 streams", "Drifting: 3 steps<", "2h ago", "Active"]) assert.ok(plain.rows[0]!.includes(words), words);
  for (const words of ["1 stream<", "Drifting: 1 step<"]) assert.ok(plain.rows[1]!.includes(words), words);
  assert.ok(plain.rows.every((row) => row.match(/<a /g)?.length === 1), "one row is one link");

  assert.equal(draw(ROWS, "status=all").count, "5 of 5", "one with another status is under All");
  assert.deepEqual(draw(ROWS, "status=draft").titles, ["pilot"]);
  assert.deepEqual(draw([...ROWS, roadmap("Exports", "active", { streams: [] })], "q=release+train&status=all").titles.length, 5, "the search also reads the names of the streams");
  assert.deepEqual(draw(ROWS, "status=all").rows.filter((row) => row.includes("Drifting")).length, 2, "no warning is no text");

  // One that stands still says since when, beside its drift, and its time is that day: not the day a file of it was last touched.
  const stalledSince = "2026-11-03T12:00:00Z";
  const still = draw([roadmap("Payments", "active", { driftCount: 1, stalledSince }), roadmap("Search", "active", { stalledSince }), roadmap("Exports", "active")]);
  assert.ok(still.rows[0]!.includes("Drifting: 1 step · No change since 3 Nov<"), still.rows[0]);
  assert.ok(still.rows[1]!.includes("No change since 3 Nov<") && !still.rows[1]!.includes("2h ago"), still.rows[1]);
  assert.ok(!still.rows[2]!.includes("No change") && still.rows[2]!.includes("2h ago"), "one that moves says nothing");

  assert.deepEqual([plain.keys, plain.html.includes("Project")], [[], false], "no roadmap has a project: no column, no filter");
  const gone = draw(ROWS, "project=GONE");
  assert.deepEqual([gone.titles, gone.html.includes("Project: GONE")], [[], true], "a link to a project that no roadmap has shows none, and a way to take it away");
  const mixed = [roadmap("Payments", "active", { project: "ATLAS" }), roadmap("Search", "active")];
  const some = draw(mixed);
  assert.deepEqual([some.keys, some.html.includes("Project")], [["ATLAS"], true], "the key of one without a project is empty");
  assert.deepEqual(draw(mixed, "project=none").titles, ["search"]);
  assert.deepEqual(draw(mixed, "project=ATLAS").titles, ["payments"]);

  const own = draw(mixed, "project=none", "ATLAS");
  assert.deepEqual([own.titles, own.count, own.html.includes("Project")], [["payments"], "1 of 1", false], "the list of one project");
  assert.deepEqual([own, some].map((list) => list.rows.map((row) => row.includes('data-part="actions"'))), [[true], [false, false]], "beside tabs whose rows open in place, a row says that it leads to another page");
  assert.deepEqual(draw(ROWS, "", "ATLAS").titles, [], "also while no roadmap has one");
});
