// Self-test: the mission register (components/missions/MissionRegister.tsx),
// rendered to static markup (frames 0158 and 0105):
//   - a table with column headers, one row per mission and no per-row
//     Inspect control (D5): the row selects its record into the R4 inspector
//     (?mission=<slug>), never the Library (B09);
//   - a status is the kit tag (glyph, word, tint); flags keep their rank and link;
//   - the phone list (the split's page form) carries the same missions;
//   - an empty set says why instead of drawing an empty table;
//   - the stylesheet shows the table beside the rail and the cards at 760px.
// Run: node --import tsx scripts/mission-register.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MissionCard } from "../lib/data/missions";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { MissionRegister, rowId } = await import("../components/missions/MissionRegister");
  const { inspectorFor } = await import("../components/missions/MissionsView");
  const { RegisterSplitView } = await import("../components/register/RegisterSplit");
  const { inspectMission } = await import("../lib/mission-checkpoints");
  const { keepCards, showOpenGround } = await import("../lib/missions-filter");

  const card = (over: Partial<MissionCard>): MissionCard => ({
    id: "m", kind: "mission", slug: "2026-12-01-deploy", title: "Deployment hardening", href: "/library?item=missions/2026-12-01-deploy",
    status: "active", project: "ATL", mtime: 0, tasks: [], next: null, flags: [], recent: false, ...over,
  });
  const cards = [
    card({ id: "a", tasks: [{ id: "T-1", title: "x", owner: "me", status: "open", late: false }], next: "Verify the health checks", flags: [{ rank: 2, severity: "attention", title: "Answer Q-017", href: "/?need=2" }] }),
    card({ id: "b", slug: "2026-11-20-relay", title: "Webhook signing", status: "on-hold", project: undefined, href: "/library?item=missions/2026-11-20-relay" }),
  ];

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
  const m = renderToStaticMarkup(h(MissionRegister, { label: "Missions", noun: "mission", cards, empty: "none" }));
  const count0 = (t: string, re: RegExp) => (t.match(re) ?? []).length;
  const count = (re: RegExp) => (m.match(re) ?? []).length;

  check("table: scoped column headers, one row per mission, labelled", () => {
    assert.match(m, /<table class="mr-table" aria-label="Missions register">/);
    assert.equal(count(/<th scope="col"/g), 5);
    assert.match(m, /<th scope="col">Mission<\/th><th scope="col" class="mr-st">Status<\/th><th scope="col" class="mr-num">Open tasks<\/th><th scope="col" class="mr-cp mr-wide">Checkpoints<\/th><th scope="col" class="mr-wide">Next step<\/th>/);
    assert.equal(count(/<tr><td>/g), 2);
  });

  check("a narrow list gets the checkpoint count and next step as one line under the name, only when filled in (V60-16)", () => {
    assert.match(m, /<small class="mr-compact">Next: Verify the health checks<\/small>/);
    assert.equal(count(/class="mr-compact"/g), 1, "the second mission has neither, so no empty line");
    const css = readFileSync(new URL("../app/styles/missions.css", import.meta.url), "utf8");
    assert.match(css, /\.missions \.rg-list \{ container: mr-list \/ inline-size; \}/, "the list is the container");
    assert.match(css, /@container mr-list \(max-width: 1099px\) \{\s*\.missions \.mr-table \.mr-wide \{ display: none; \}/);
    const withCp = renderToStaticMarkup(h(MissionRegister, { label: "Missions", noun: "mission", cards: [card({ checkpoints: { done: 3, total: 5 } as MissionCard["checkpoints"] })], empty: "none" }));
    assert.match(withCp, /<small class="mr-compact">3 of 5 checkpoints<\/small>/);
  });

  check("no per-row Inspect control, and the Library is not linked from the row (D5, B09)", () => {
    assert.doesNotMatch(m, /mr-inspect|>Inspect</);
    assert.doesNotMatch(m, /href="\/library/);
    assert.match(m, /<span class="mr-title">Deployment hardening<\/span>/);
  });

  check("an investigation sharing a mission's slug is its own row and opens its own inspector with the workbench link (D5)", () => {
    const mis = card({ id: "a", slug: "dup", title: "Mission dup", href: "/library?item=missions/dup" });
    const inv = card({ id: "i", kind: "investigation", slug: "dup", title: "Investigation dup", href: "/missions/investigations?slug=dup", project: undefined });
    const data = { missions: [mis], initiatives: [], investigations: [inv], openGround: { flags: [], tasks: [], moreTasks: 0 } };
    const inspects = { dup: inspectMission("dup", data, new Map(), 0) };
    assert.notEqual(rowId(mis), rowId(inv));
    assert.equal(rowId(mis), "dup", "a mission keeps its bare slug, so old ?mission= links still open it");
    const view = (selected: string) => renderToStaticMarkup(h(RegisterSplitView, {
      label: "Missions", ids: [mis, inv].map(rowId),
      list: () => h("div", null, h(MissionRegister, { label: "Missions", noun: "mission", cards: [mis], empty: "none" }), h(MissionRegister, { label: "Investigations", noun: "investigation", cards: [inv], empty: "none" })),
      inspector: (id: string) => inspectorFor(id, data, inspects, 0),
      mode: "split", selection: { id: selected, implicit: false }, href: (id: string) => `/missions?mission=${encodeURIComponent(id)}`, onSelect: () => {}, onMove: () => {}, onClose: () => {},
    }));
    const onInv = view("inv:dup");
    assert.equal(count0(onInv, /data-selected=""/g), 1, "one row selected");
    assert.match(onInv, /<tr data-register-row="inv:dup" data-selected=""/);
    assert.match(onInv, /href="\/missions\/investigations\?slug=dup"[^>]*>Open in workbench<\/a>/);
    assert.doesNotMatch(onInv, /Open the mission document/);
    const onMis = view("dup");
    assert.equal(count0(onMis, /data-selected=""/g), 1, "one row selected");
    assert.match(onMis, /<tr data-register-row="dup" data-selected=""/);
    assert.match(onMis, /Open the mission document/);
    assert.doesNotMatch(onMis, /Open in workbench/);
  });

  check("a status is the kit tag: glyph, word and tone", () => {
    assert.match(m, /<span class="c-tag" data-tone="doing"><span class="c-tag-glyph" aria-hidden="true">◐<\/span><span class="c-tag-word">Active<\/span><\/span>/);
    assert.match(m, /data-tone="waiting"><span class="c-tag-glyph" aria-hidden="true">◷<\/span><span class="c-tag-word">On hold/);
  });

  check("a flag keeps its rank and link; none shows a dash", () => {
    assert.equal(count(/aria-label="Needs you 2: Attention, Answer Q-017"/g), 1);
    assert.equal(count(/href="\/\?need=2"/g), 1);
    assert.match(m, /<td class="mr-cp mr-wide">—<\/td><td class="mr-wide">—<\/td>/, "the quiet mission has no checkpoints and no next step");
  });

  check("the phone list (page form) carries project, key, tasks and the next step, and rows select", () => {
    const cardsHtml = renderToStaticMarkup(h(RegisterSplitView, {
      label: "Missions", ids: cards.map((c) => c.slug), list: () => h(MissionRegister, { label: "Missions", noun: "mission", cards, empty: "none" }), inspector: () => null,
      mode: "page", selection: { id: null, implicit: false }, href: (id: string) => `/missions?mission=${id}`, onSelect: () => {}, onMove: () => {}, onClose: () => {},
    }));
    assert.match(cardsHtml, /<ul class="mr-cards" aria-label="Missions register"/);
    assert.match(cardsHtml, /data-register-row="2026-12-01-deploy"/);
    assert.match(cardsHtml, /href="\/missions\?mission=2026-12-01-deploy"/);
    assert.match(cardsHtml, /ATL · 2026-12-01-deploy/);
    assert.match(cardsHtml, /1 open task/);
    assert.match(cardsHtml, /Next: Verify the health checks/);
    assert.match(cardsHtml, /No open tasks/);
    assert.doesNotMatch(cardsHtml, /<table/);
  });

  check("nothing to show: the reason, not an empty table", () => {
    const e = renderToStaticMarkup(h(MissionRegister, { label: "Missions", noun: "mission", cards: [], empty: "No missions match that filter." }));
    assert.equal(e, '<p class="empty-note">No missions match that filter.</p>');
  });

  check("the filter keeps what the map keeps: search overrides status, project narrows both", () => {
    const set = [card({ id: "a", status: "active", project: "ATL" }), card({ id: "b", status: "draft", project: "BCN", title: "Beta thing" }), card({ id: "c", status: "active", project: "BCN" })];
    assert.deepEqual(keepCards(set, "active", "", "").map((m) => m.id), ["a", "c"]);
    assert.deepEqual(keepCards(set, "active", "", "BCN").map((m) => m.id), ["c"]);
    assert.deepEqual(keepCards(set, "active", "beta", "").map((m) => m.id), ["b"], "a search finds across statuses");
    assert.deepEqual(keepCards(set, "draft", "beta", "ATL").map((m) => m.id), [], "a project still narrows a search");
  });

  check("Open ground shows on the default view only, with something in it, so the register cannot hide it", () => {
    const some = { openGround: { flags: [{ rank: 3, severity: "attention" as const, title: "x", href: "/" }], tasks: [], moreTasks: 0 } };
    const none = { openGround: { flags: [], tasks: [], moreTasks: 0 } };
    assert.equal(showOpenGround(some, "active", "", ""), true);
    assert.equal(showOpenGround(none, "active", "", ""), false);
    assert.equal(showOpenGround(some, "draft", "", ""), false);
    assert.equal(showOpenGround(some, "active", "x", ""), false);
    assert.equal(showOpenGround(some, "active", "", "ATL"), false, "a project filter hides it, as on the map");
  });

  const css = readFileSync(new URL("../app/styles/missions.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  check("missions.css: rules, not frames; role variables only", () => {
    assert.match(css, /\.mr-cards \{ display: none;/);
    assert.match(css.slice(css.indexOf("@media (max-width: 760px)")), /\.mr-cards \{ display: grid; \}/);
    assert.doesNotMatch(css, /\.mr-inspect|\.land\b|\.peg\b/);
    assert.doesNotMatch(css.slice(css.indexOf(".mr-table")), /#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
  });

  check("missions.css: phone targets are 44px (card title, flags, status switch, project, filter, Open ground rows)", () => {
    const phone = css.slice(css.indexOf("@media (max-width: 760px)"));
    for (const sel of [".mr-card-title", ".missions .flag", ".a-seg button", ".mr-project", ".a-field", ".og-row"]) {
      const rule = phone.match(new RegExp(`${sel.replace(/[.[\]]/g, "\\$&")} \\{[^}]*\\}`));
      assert.ok(rule, `a phone rule for ${sel}`);
      assert.match(rule![0], /min-height: 44px/, sel);
    }
  });

  console.log(`\nmission register selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log(`failed: ${failed.join("; ")}`);
    process.exit(1);
  }
})();
