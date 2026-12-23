// Self-test: the mission inspector (frame 0103, J8b).
//   - a checkpoint is a roadmap step whose stream names the mission (erratum E12), by any of the
//     ways a mission is written (path, folder, bare slug); a stream with no mission belongs to its
//     roadmap's one mission, and to none when the roadmap names several;
//   - unreadable roadmaps are skipped (and counted by the loader), done steps count, order is kept;
//   - the inspector shows checkpoints grouped by stream, the dependency path of open steps with an
//     unresolved blocker, a completion preview that says Not ready until every step is done, and
//     an empty state when there are none; an unknown slug says so;
//   - the register's rows select ?mission=<slug> into the R4 inspector; the inspector reads only.
// Run: node --import tsx scripts/mission-inspector.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResolvedRoadmap, ResolvedRoadmapItem } from "@dodd/roadmaps/types";
import type { MissionCard, MissionsData } from "../lib/data/missions";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const lib = await import("../lib/mission-checkpoints");
  const { inspectorParts } = await import("../components/missions/MissionInspector");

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

  const item = (title: string, status: ResolvedRoadmapItem["effectiveStatus"], over: Partial<ResolvedRoadmapItem> = {}): ResolvedRoadmapItem =>
    ({ title, status, effectiveStatus: status, ...over }) as ResolvedRoadmapItem;
  const stream = (id: string, mission: string | undefined, items: ResolvedRoadmapItem[], over: Record<string, unknown> = {}) =>
    ({ id, title: `Stream ${id}`, mission, phases: [{ id: "p1", title: "Phase 1", items }], ...over }) as unknown as ResolvedRoadmap["streams"][number];
  const roadmap = (slug: string, streams: ResolvedRoadmap["streams"], over: Partial<ResolvedRoadmap> = {}): ResolvedRoadmap =>
    ({ slug, title: `Roadmap ${slug}`, missions: [], streams, ...over }) as ResolvedRoadmap;

  const A = "2026-11-03-deploy";
  const roadmaps = [
    roadmap("r1", [
      stream("hard", `content/missions/${A}/README.md`, [
        item("Scheduler restart", "done", { task: "T-0001", linkedTask: { id: "T-0001", key: "ATL-1", title: "x", status: "done", category: "closed", owner: "ai" } }),
        item("Health checks", "doing", { owner: "me", due: "2026-12-20" }),
        item("Rollback dry-run", "todo", { blockers: [{ ref: "2", kind: "step", title: "Health checks", status: "doing", resolved: false }] }),
        item("Evidence retention", "blocked", { blockers: [{ ref: "T-0005", kind: "task", status: "open", resolved: false }, { ref: "1", kind: "step", resolved: true }] }),
      ]),
      stream("tele", `missions/${A}`, [item("Spans", "done")]),
      stream("other", "missions/2026-12-01-core/README.md", [item("Core step", "done")]),
      stream("bad", `missions/${A}/README.md`, [item("never shown", "todo")], { error: "bad json" }),
    ]),
    roadmap("r2", [stream("loose", undefined, [item("Owned by the roadmap", "todo")])], { missions: ["missions/2026-11-20-relay/README.md"] }),
    roadmap("r3", [stream("loose", undefined, [item("Two missions, so nobody's", "todo")])], { missions: ["missions/a/README.md", "missions/b/README.md"] }),
    roadmap("r4", [stream("s", `missions/${A}/README.md`, [item("unreadable", "todo")])], { error: "broken" }),
  ];

  check("a mission is named by a path, a folder or a bare slug", () => {
    assert.equal(lib.missionSlugOf(`content/missions/${A}/README.md`), A);
    assert.equal(lib.missionSlugOf(`missions\\${A}\\README.md`), A);
    assert.equal(lib.missionSlugOf(A), A);
    assert.equal(lib.missionSlugOf(undefined), null);
    assert.equal(lib.missionSlugOf("some/other/place.md"), null);
  });

  const by = lib.checkpointsBySlug(roadmaps);
  check("checkpoints are the steps of the streams that name the mission, in order, across roadmaps", () => {
    assert.deepEqual(by.get(A)?.map((c) => c.title), ["Scheduler restart", "Health checks", "Rollback dry-run", "Evidence retention", "Spans"]);
    assert.deepEqual(by.get("2026-12-01-core")?.map((c) => c.title), ["Core step"], "another mission keeps its own steps");
  });

  check("a stream without a mission goes to its roadmap's one mission, and to nobody's when it names several", () => {
    assert.deepEqual(by.get("2026-11-20-relay")?.map((c) => c.title), ["Owned by the roadmap"]);
    assert.equal(by.has("a") || by.has("b"), false);
  });

  check("a stream or roadmap that could not be read adds nothing", () => {
    assert.equal([...by.values()].flat().some((c) => c.title === "never shown" || c.title === "unreadable"), false);
  });

  check("counts: done of total; none for a mission with no steps", () => {
    assert.deepEqual(lib.countCheckpoints(by.get(A)), { done: 2, total: 5 });
    assert.deepEqual(lib.countCheckpoints(undefined), { done: 0, total: 0 });
  });

  check("a dropped checkpoint is neither done nor open, and is not in the total", () => {
    const [first, ...rest] = by.get(A)!;
    const list = [{ ...first, status: "dropped" as const }, ...rest];
    assert.equal(lib.countCheckpoints(list).total, lib.countCheckpoints(by.get(A)).total - 1);
    assert.equal(lib.countCheckpoints(list).done + lib.unresolved(list).length, list.length - 1);
    assert.ok(!lib.unresolved(list).includes(list[0]) && !lib.dependencyPath(list).includes(list[0]));
  });

  check("the dependency path is the open steps with an unresolved blocker", () => {
    assert.deepEqual(lib.dependencyPath(by.get(A)!).map((c) => c.title), ["Rollback dry-run", "Evidence retention"]);
  });

  const card = (over: Partial<MissionCard> = {}): MissionCard => ({
    id: "m", kind: "mission", slug: A, title: "Deployment hardening", href: `/library?item=missions/${A}`, status: "active", project: "ATL", mtime: 0,
    tasks: [{ id: "T-9", title: "Verify the probes", owner: "me", status: "todo", due: "2026-12-20", late: false }], next: null,
    flags: [{ rank: 2, severity: "attention", title: "Answer Q-017", href: "/?need=2" }], recent: false, ...over,
  });
  const data: MissionsData = { missions: [card(), card({ id: "q", slug: "quiet", title: "Quiet" })], openGround: { flags: [], tasks: [], moreTasks: 0 } };
  const joined = lib.withCheckpoints(data, by);
  const html = (slug: string, unreadable = 0) => {
    const p = inspectorParts(lib.inspectMission(slug, joined, by, unreadable), "/missions");
    return { p, markup: renderToStaticMarkup(h(Fragment, null, p.children, p.actions)) };
  };

  check("the register's cards carry their counts", () => {
    assert.deepEqual(joined.missions[0].checkpoints, { done: 2, total: 5 });
    assert.deepEqual(joined.missions[1].checkpoints, { done: 0, total: 0 });
  });

  const { p, markup } = html(A);
  check("header: title, key, status and project", () => {
    assert.equal(p.title, "Deployment hardening");
    assert.equal(p.meta, `${A} · active · ATL`);
  });

  check("checkpoints are grouped by stream, each with a status word and a glyph, never colour alone", () => {
    assert.match(markup, /Checkpoints <small>2 of 5 done<\/small>/);
    assert.match(markup, /Stream hard/);
    assert.match(markup, /Stream tele/);
    assert.match(markup, /<span aria-hidden="true">✓<\/span> Done/);
    assert.match(markup, /<span aria-hidden="true">◐<\/span> In progress/);
    assert.match(markup, /<span aria-hidden="true">■<\/span> Blocked/);
    assert.match(markup, /href="\/roadmaps\/r1#stream-hard"/);
  });

  check("a linked task shows its key and links to the task; a yours/due line is kept", () => {
    assert.match(markup, /href="\/tasks\?task=T-0001">ATL-1<\/a> done/);
    assert.match(markup, /yours · due 2026-12-20/);
  });

  check("the dependency path names what each open step waits on, and skips what resolved", () => {
    assert.match(markup, /Dependency path <small>2 waiting<\/small>/);
    assert.match(markup, /waits on <code>2<\/code> Health checks <small>\(doing\)<\/small>/);
    assert.match(markup, /waits on <code>T-0005<\/code>/);
    assert.doesNotMatch(markup, /waits on <code>1<\/code>/);
  });

  check("completion preview: Not ready while a checkpoint is open, listing them", () => {
    assert.match(markup, /<b>Not ready:<\/b> 3 of 5 checkpoints are not done/);
    assert.match(markup, /Health checks <small>\(in progress\)<\/small>/);
  });

  check("completion preview: Ready only when every checkpoint is done, and still the owner's call", () => {
    const done = lib.checkpointsBySlug([roadmap("r", [stream("s", "missions/quiet", [item("a", "done"), item("b", "done")])])]);
    const q = inspectorParts(lib.inspectMission("quiet", lib.withCheckpoints(data, done), done, 0), "/missions");
    const m = renderToStaticMarkup(h(Fragment, null, q.children));
    assert.match(m, /<b>Ready:<\/b> all 2 checkpoints are done\. Completing the mission is still your decision/);
  });

  check("completion preview: nothing is ready when every checkpoint was dropped", () => {
    const gone = lib.checkpointsBySlug([roadmap("r", [stream("s", "missions/quiet", [item("a", "dropped"), item("b", "dropped")])])]);
    const q = inspectorParts(lib.inspectMission("quiet", lib.withCheckpoints(data, gone), gone, 0), "/missions");
    const m = renderToStaticMarkup(h(Fragment, null, q.children));
    assert.match(m, /<b>Nothing to finish:<\/b> every checkpoint was dropped/);
    assert.doesNotMatch(m, /<b>Ready:|data-ready/);
  });

  check("open tasks and Needs-you flags are listed with their links", () => {
    assert.match(markup, /href="\/tasks\?task=T-9">Verify the probes<\/a>/);
    assert.match(markup, /aria-label="Needs you 2: Attention, Answer Q-017"/);
  });

  check("actions: the document and the roadmap, and a sentence that nothing here changes", () => {
    assert.match(markup, new RegExp(`href="/library\\?item=missions/${A}">Open the mission document`));
    assert.match(markup, /Reading only: nothing here changes the mission/);
    assert.doesNotMatch(markup, /<button/, "the inspector has no controls that write");
  });

  check("no checkpoints: an empty state that says what a checkpoint is, and no preview to read as ready", () => {
    const m = html("quiet").markup;
    assert.match(m, /No checkpoints yet/);
    assert.match(m, /Cannot be previewed: the mission has no checkpoints/);
    assert.doesNotMatch(m, /Dependency path/);
  });

  check("unreadable roadmaps are said, not hidden", () => {
    assert.match(html(A, 2).markup, /2 roadmaps could not be read, so checkpoints from them may be missing/);
    assert.doesNotMatch(markup, /could not be read/);
  });

  check("an unknown slug says so and offers the way back", () => {
    const u = html("nope");
    assert.equal(u.p.title, "Mission not found");
    assert.match(u.markup, /No mission called nope/);
    assert.match(u.markup, /href="\/missions">Back to the register/);
  });

  const css = readFileSync(new URL("../app/styles/missions.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const inspectorCss = css.slice(css.indexOf(".mi-sec"));
  check("missions.css: inspector styles use role variables only; phone targets are 44px", () => {
    assert.doesNotMatch(inspectorCss, /#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
    const phone = inspectorCss.slice(inspectorCss.indexOf("@media (max-width: 760px)"));
    for (const sel of [".mi-task a, .mi-stream-head a, .mi-cp a", ".rg-ins-actions .a-link"]) assert.ok(phone.includes(sel), sel);
    assert.equal((phone.match(/min-height: 44px/g) ?? []).length >= 2, true);
  });

  const { MissionRegister } = await import("../components/missions/MissionRegister");
  check("the register shows checkpoints per mission and has no per-row Inspect control (D5)", () => {
    const m = renderToStaticMarkup(h(MissionRegister, { label: "Missions", noun: "mission", cards: joined.missions, empty: "none" }));
    assert.doesNotMatch(m, />Inspect</);
    assert.match(m, /<td class="mr-cp mr-wide">2 of 5<\/td>/);
    assert.match(m, /<td class="mr-cp mr-wide">none<\/td>/);
  });

  check("phone card meta items share a centre line; a phone reader hides the picker, overview and updates", () => {
    assert.match(css, /\.mr-card-top, \.mr-card-meta \{[^}]*align-items: center/);
    const pc = readFileSync(new URL("../app/projects/[key]/tabs/context/project-context.module.css", import.meta.url), "utf8");
    assert.match(pc, /\.page\[data-reading\] \.sources, \.page\[data-reading\] \.picker, \.page\[data-reading\] \.overview, \.page\[data-reading\] \.updates \{ display: none; \}/);
  });

  check("the page adopts the R4 register split: ?mission= on the client, every inspector ready, the first row by default", () => {
    const view = readFileSync(new URL("../components/missions/MissionsView.tsx", import.meta.url), "utf8");
    assert.match(view, /<RegisterSplit[\s\S]*param="mission"/);
    assert.doesNotMatch(view, /defaultFirst=\{false\}/);
    assert.match(view, /<MissionInspector inspect=/);
  });

  console.log(`\nmission inspector selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log(`failed: ${failed.join("; ")}`);
    process.exit(1);
  }
})();
