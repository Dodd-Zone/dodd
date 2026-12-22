// Self-test: the Roadmaps list (components/roadmaps/RoadmapListView.tsx, frames 0185 and 0134) and
// the "Waiting on you" rows (lib/roadmap-waiting.ts, Q94), rendered to static markup:
//   - a register with scoped headers, one row and one card per roadmap, each title a link;
//   - progress, streams, waiting, drift and the last update in the row;
//   - "Waiting on you" lists the steps across roadmaps, each with an "Open step" link into its stream;
//   - nothing points at the deferred timeline, matrix or dependency views;
//   - the stylesheet shows the table beside the rail and cards at 760px, 44px targets.
// Run: node --import tsx scripts/roadmap-list.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResolvedRoadmap, RoadmapSummary } from "@dodd/roadmaps/types";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { RoadmapListView } = await import("../components/roadmaps/RoadmapListView");
  const { waitingRows } = await import("../lib/roadmap-waiting");
  const { roadmapsBriefLine } = await import("@dodd/roadmaps");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const render = (props: { roadmaps: RoadmapSummary[]; waiting: ReturnType<typeof waitingRows>; now: number }) =>
    renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(RoadmapListView, props)));

  const NOW = Date.parse("2026-12-15T10:00:00Z");
  const counts = (done: number, total: number) => ({ done, doing: 0, waiting: 0, blocked: 0, todo: total - done, total, pct: Math.round((done / total) * 100) }) as RoadmapSummary["counts"];
  const summary = (over: Partial<RoadmapSummary>): RoadmapSummary => ({
    slug: "core", title: "Public core", status: "active", kind: "program", streamCount: 2, streams: [], waiting: { actions: 0, decisions: 0, total: 0 }, waitingCount: 0, driftCount: 0, readyCount: 0, unprovenCount: 0, counts: counts(9, 14), mtime: NOW - 2 * 3600_000, ...over,
  });
  const roadmaps = [
    summary({ waiting: { actions: 1, decisions: 1, total: 2 }, waitingCount: 2, driftCount: 1 }),
    summary({ slug: "meridian", title: "Meridian Q4", status: "draft", kind: "mission", streamCount: 1, counts: counts(0, 6), mtime: NOW - 9 * 86400_000 }),
  ];
  const full = { waitingOnOwner: [
    { kind: "action", title: "Approve the release notes", streamId: "rel notes", streamTitle: "Release", taskKey: "S-12" },
    { kind: "decision", title: "Decide the go-public day", streamTitle: "Release" },
  ] } as unknown as ResolvedRoadmap;
  const rows = waitingRows(roadmaps, (slug) => (slug === "core" ? full : null));

  let passed = 0;
  const failed: string[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
    }
  };
  const html = render({ roadmaps, waiting: rows, now: NOW });
  const count = (re: RegExp) => (html.match(re) ?? []).length;

  check("waiting rows: only roadmaps with something waiting, with the task key, stream and roadmap", () => {
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => [r.slug, r.kind, r.taskKey]), [["core", "action", "S-12"], ["core", "decision", undefined]]);
    assert.deepEqual(waitingRows([summary({ status: "complete", waitingCount: 3 })], () => full), [], "a complete roadmap lists none");
  });

  check("the register: scoped headers, a labelled scroll region, a table row per active roadmap", () => {
    assert.match(html, /<div class="rl-wrap" role="region" aria-label="Roadmaps register" tabindex="0">/);
    assert.match(html, /<th scope="col">Roadmap<\/th><th scope="col">Status<\/th><th scope="col">Progress<\/th><th scope="col">Streams<\/th><th scope="col">Waiting on you<\/th><th scope="col">Drift<\/th><th scope="col">Updated<\/th>/);
    assert.equal(count(/<tr><td>/g), 1, "Active is the default filter");
  });

  check("a row shows progress, streams, what waits on you, drift and the age", () => {
    assert.match(html, /9 of 14 · 64%/);
    assert.match(html, /2 streams/);
    assert.match(html, /1 action and 1 decision<\/span>/, "the badge names a decision as a decision");
    assert.match(html, /1 active · 1 action and 1 decision for you/);
    assert.match(html, /1 drifted/);
    assert.match(html, /2h ago/);
  });

  check("the progress bar is completion only: a roadmap with nothing done is an empty bar (V60-28)", () => {
    assert.match(html, /<span class="rm-seg rm-g-done" style="width:64%"><\/span>/, "9 of 14 fills 64%");
    assert.doesNotMatch(html, /rm-g-(doing|waiting|blocked|todo)/, "no other state is drawn in the bar");
    const untouched = render({ roadmaps: [summary({ slug: "fresh", title: "Fresh", counts: counts(0, 6) })], waiting: [], now: NOW });
    assert.match(untouched, /<span class="rm-seg rm-g-done" style="width:0%"><\/span>/);
  });

  check("each title links to its roadmap, in the table and on the phone", () => {
    assert.equal(count(/href="\/roadmaps\/core"[^>]*>Public core<\/a>/g), 2);
  });

  check("Waiting on you: the steps across roadmaps, each with an Open step link into its stream", () => {
    assert.match(html, /<h2 id="rl-waiting-h">Waiting on you <small>2<\/small><\/h2>/);
    assert.match(html, /<span class="rl-wait-key">S-12<\/span>/);
    assert.match(html, /href="\/roadmaps\/core#stream-rel-notes"[^>]*>Open step<\/a>/);
    assert.match(html, /aria-label="Open step: Decide the go-public day"/);
  });

  check("the deferred views are not offered", () => {
    assert.doesNotMatch(html, /Timeline|Matrix|Dependenc/);
  });

  check("a complete or archived roadmap's leftover action counts nowhere across roadmaps: heading, list and brief agree", () => {
    const leftover = { waiting: { actions: 1, decisions: 0, total: 1 }, waitingCount: 1 };
    const set = [summary({ slug: "old", title: "Old", status: "complete", ...leftover }), summary({ slug: "gone", title: "Gone", status: "archived", ...leftover }), summary({ slug: "live", title: "Live" })];
    const rowsDone = waitingRows(set, () => full);
    const page = render({ roadmaps: set, waiting: rowsDone, now: NOW });
    assert.deepEqual(rowsDone, []);
    assert.match(page, /3 roadmaps · 1 active · nothing waiting on you/);
    assert.equal(roadmapsBriefLine(set), "Roadmaps: 1 active -> /roadmaps");
    const withLive = [...set, summary({ slug: "now", title: "Now", ...leftover })];
    assert.equal(waitingRows(withLive, () => ({ waitingOnOwner: [{ kind: "action", title: "Approve" }] }) as unknown as ResolvedRoadmap).length, 1);
    assert.match(render({ roadmaps: withLive, waiting: [], now: NOW }), /1 action for you/);
    assert.equal(roadmapsBriefLine(withLive), "Roadmaps: 2 active, 1 waiting on you -> /roadmaps");
  });

  check("a question on a task two roadmaps use counts once across roadmaps: heading, list and brief agree", () => {
    const asked = { waiting: { actions: 0, decisions: 1, total: 1 }, waitingCount: 1, waitingDecisionIds: ["D-1"] };
    const both = [summary({ slug: "a", title: "A", ...asked }), summary({ slug: "b", title: "B", mtime: NOW - 86400_000, ...asked })];
    const one = { waitingOnOwner: [{ kind: "decision", title: "Ship now?", decisionId: "D-1" }] } as unknown as ResolvedRoadmap;
    const shared = waitingRows(both, () => one);
    assert.deepEqual(shared.map((r) => r.slug), ["a"]);
    assert.match(render({ roadmaps: both, waiting: shared, now: NOW }), /2 roadmaps · 2 active · 1 decision for you/);
    assert.equal(roadmapsBriefLine(both), "Roadmaps: 2 active, 1 waiting on you -> /roadmaps");
  });

  check("nothing waiting: the sentence, not an empty list", () => {
    const e = render({ roadmaps: [], waiting: [], now: NOW });
    assert.match(e, /No roadmaps yet/);
    assert.match(e, /Nothing waits on you right now\./);
  });

  const css = readFileSync(new URL("../app/styles/roadmaps.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  check("roadmaps.css: table by default, cards at 760px; 44px targets; role variables only", () => {
    assert.match(css, /\.rl-cards \{ display: none;/);
    const phone = css.slice(css.lastIndexOf("@media (max-width: 760px)"));
    assert.match(phone, /\.rl-wrap \{ display: none; \}/);
    assert.match(phone, /\.rl-cards \{ display: grid; \}/);
    for (const sel of [".rl-open", ".rl-card-title"]) assert.match((css.match(new RegExp(`${sel.replace(".", "\\.")} \\{[^}]*\\}`, "g")) ?? []).join(" "), /min-height: 44px/, sel);
    assert.doesNotMatch(css.slice(css.indexOf(".rl-wrap")), /#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
  });

  console.log(`\nroadmap list selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log(`failed: ${failed.join("; ")}`);
    process.exit(1);
  }
})();
