// Self-test: register + inspector v2 (components/register, v0.53 step R4).
//   - the three forms by width: split at 1241px and up, sheet at 761-1240px,
//     a detail page at 760px and less;
//   - the selection: the record the address names when it is listed (or the
//     page keeps unlisted ones), else the first row as an implicit default,
//     never after the owner closed it, never when the page turns it off;
//   - Up/Down/Home/End move one row, stop at the edges, start from the top or
//     bottom when nothing is selected;
//   - a record's address keeps the rest of the query;
//   - rendered: beside the list the default row is marked and the inspector is
//     the complementary pane; on a sheet width the default is not shown at
//     all and a named record is a modal dialog; on a phone it is a page with
//     Back named after the list and no ✕; one row takes Tab; group rows carry
//     counts; columns marked hideInSplit / hideOnPhone say so; the empty case
//     and the notice line render; the row link is the record's address; facts
//     leave out empty values.
// Run: node --import tsx scripts/register-split.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const sel = await import("../components/register/selection");
  const { RegisterSplitView, RegisterTable, RegisterRowLink } = await import("../components/register/RegisterSplit");
  const { RegisterInspector, InspectorSection, InspectorFacts } = await import("../components/register/RegisterInspector");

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

  // ---- pure logic ----

  check("forms by width: split from 1241px, sheet 761-1240px, page at 760px and less", () => {
    assert.equal(sel.splitMode(1440), "split");
    assert.equal(sel.splitMode(1241), "split");
    assert.equal(sel.splitMode(1240), "sheet");
    assert.equal(sel.splitMode(1024), "sheet");
    assert.equal(sel.splitMode(761), "sheet");
    assert.equal(sel.splitMode(760), "page");
    assert.equal(sel.splitMode(390), "page");
  });

  const ids = ["T-1", "T-2", "T-3"];

  check("selection: the address's record when listed", () => {
    assert.deepEqual(sel.resolveSelection({ ids, requested: "T-2" }), { id: "T-2", implicit: false });
  });

  check("selection: the first row, implicit, when the address names none or an unlisted one", () => {
    assert.deepEqual(sel.resolveSelection({ ids, requested: null }), { id: "T-1", implicit: true });
    assert.deepEqual(sel.resolveSelection({ ids, requested: "T-9" }), { id: "T-1", implicit: true });
  });

  check("selection: keepUnlisted keeps a deep-linked record the filters hide", () => {
    assert.deepEqual(sel.resolveSelection({ ids, requested: "T-9", keepUnlisted: true }), { id: "T-9", implicit: false });
  });

  check("selection: none after a close, with the default off, or with no rows", () => {
    assert.deepEqual(sel.resolveSelection({ ids, requested: null, dismissed: true }), { id: null, implicit: false });
    assert.deepEqual(sel.resolveSelection({ ids, requested: null, defaultFirst: false }), { id: null, implicit: false });
    assert.deepEqual(sel.resolveSelection({ ids: [], requested: null }), { id: null, implicit: false });
    // A record the owner names still opens after a close.
    assert.deepEqual(sel.resolveSelection({ ids, requested: "T-3", dismissed: true }), { id: "T-3", implicit: false });
  });

  check("keys: Up/Down one row, stopping at the edges; Home/End; from nothing", () => {
    assert.equal(sel.stepSelection(ids, "T-1", "ArrowDown"), "T-2");
    assert.equal(sel.stepSelection(ids, "T-2", "ArrowUp"), "T-1");
    assert.equal(sel.stepSelection(ids, "T-3", "ArrowDown"), null, "already last");
    assert.equal(sel.stepSelection(ids, "T-1", "ArrowUp"), null, "already first");
    assert.equal(sel.stepSelection(ids, "T-2", "Home"), "T-1");
    assert.equal(sel.stepSelection(ids, "T-2", "End"), "T-3");
    assert.equal(sel.stepSelection(ids, null, "ArrowDown"), "T-1");
    assert.equal(sel.stepSelection(ids, "T-9", "ArrowUp"), "T-3");
    assert.equal(sel.stepSelection([], null, "ArrowDown"), null);
    assert.equal(sel.isStepKey("ArrowLeft"), false);
    assert.equal(sel.isStepKey("End"), true);
  });

  check("a record's address keeps the rest of the query", () => {
    assert.equal(sel.recordHref("/tasks", "view=board&q=run", "task", "T-2"), "/tasks?view=board&q=run&task=T-2");
    assert.equal(sel.recordHref("/tasks", "task=T-1&view=board", "task", "T-2"), "/tasks?task=T-2&view=board");
    assert.equal(sel.recordHref("/library", "", "note", "a b"), "/library?note=a+b");
  });

  // ---- rendered ----

  type Row = { id: string; title: string; due: string; group: string };
  const rows: Row[] = [
    { id: "T-1", title: "First", due: "Nov 24", group: "Missions" },
    { id: "T-2", title: "Second", due: "Nov 25", group: "Missions" },
    { id: "T-3", title: "Third", due: "", group: "Later" },
  ];
  const noop = () => {};
  const render = (mode: "split" | "sheet" | "page", selection: { id: string | null; implicit: boolean }, over: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      h(RegisterSplitView, {
        label: "Tasks",
        ids: rows.map((r) => r.id),
        backLabel: "Tasks",
        mode,
        selection,
        href: (id: string) => sel.recordHref("/tasks", "view=list", "task", id),
        onSelect: noop,
        onMove: noop,
        onClose: noop,
        list: () =>
          h(RegisterTable<Row>, {
            rows,
            rowId: (r) => r.id,
            group: (r) => ({ id: r.group, label: r.group }),
            columns: [
              { id: "key", header: "Key", mono: true, cell: (r) => h(RegisterRowLink, { id: r.id }, r.id) },
              { id: "title", header: "Title", cell: (r) => r.title, primary: true },
              { id: "due", header: "Due", cell: (r) => r.due, hideInSplit: true, hideOnPhone: true, end: true, width: "96px" },
            ],
          }),
        inspector: (id: string) =>
          h(
            RegisterInspector,
            {
              recordKey: id,
              tag: h("span", { className: "tag" }, "Doing"),
              title: `Record ${id}`,
              meta: "asked by cx-21 · Dec 14",
              banner: "Needs you · 1",
              actions: h("button", { type: "button" }, "Mark done"),
              actionNote: "Undo for 5 seconds.",
            },
            h(InspectorSection, { label: "Notes", aside: "2" }, "body"),
          ),
        ...over,
      }),
    );

  check("split, default row: the first row is marked and the inspector is the pane beside the list", () => {
    const m = render("split", { id: "T-1", implicit: true });
    assert.match(m, /<div class="rg-split" data-mode="split" data-open="" data-implicit="">/);
    assert.match(m, /<section class="rg-list" role="region" aria-label="Tasks">/);
    assert.match(m, /<tr class="rg-row" data-register-row="T-1" data-selected="" aria-current="true" tabindex="0">/);
    assert.match(m, /<tr class="rg-row" data-register-row="T-2" tabindex="-1">/);
    assert.match(m, /<div class="rg-inspector" data-mode="split" role="complementary" aria-labelledby="[^"]+">/, "one element type in every form: a div with the role (no remount across 1240px)");
    assert.match(m, /<span class="rg-ins-key">T-1<\/span>/);
    assert.match(m, /aria-label="Close"/);
    assert.doesNotMatch(m, /rg-ins-back/, "no Back beside the list");
    assert.match(m, /<h2 id="[^"]+" tabindex="-1" class="rg-ins-title dodd-focus">Record T-1<\/h2>/);
    assert.match(m, /<p class="rg-ins-meta">asked by cx-21 · Dec 14<\/p>/);
    assert.match(m, /<div class="rg-ins-banner">Needs you · 1<\/div>/);
    assert.match(m, /<footer class="rg-ins-actions"><p class="rg-ins-note">Undo for 5 seconds.<\/p><div class="rg-ins-buttons"><button type="button">Mark done<\/button><\/div><\/footer>/);
    assert.match(m, /<section class="rg-ins-section" aria-labelledby="[^"]+"><h3 class="rg-ins-section-head"><span id="[^"]+">Notes<\/span><span class="rg-ins-section-aside">2<\/span><\/h3>body<\/section>/);
  });

  check("split, a named record: that row is marked, Tab lands on it, not implicit", () => {
    const m = render("split", { id: "T-2", implicit: false });
    assert.match(m, /data-open=""/);
    assert.doesNotMatch(m, /data-implicit/);
    assert.match(m, /data-register-row="T-2" data-selected="" aria-current="true" tabindex="0"/);
    assert.match(m, /data-register-row="T-1" tabindex="-1"/);
  });

  check("sheet width: the default row is not shown; a named record is a modal dialog", () => {
    const quiet = render("sheet", { id: "T-1", implicit: true });
    assert.doesNotMatch(quiet, /rg-inspector|data-selected|data-open/);
    assert.match(quiet, /data-register-row="T-1" tabindex="0"/, "the first row still takes Tab");
    const open = render("sheet", { id: "T-2", implicit: false });
    assert.match(open, /<div class="rg-inspector" data-mode="sheet" role="dialog" aria-modal="true"/);
    assert.match(open, /aria-label="Close"/);
  });

  check("phone: a named record is a detail page with Back named after the list, and no ✕", () => {
    const m = render("page", { id: "T-3", implicit: false });
    assert.match(m, /<div class="rg-inspector" data-mode="page" role="dialog" aria-modal="true"/);
    assert.match(m, /<button type="button" class="rg-ins-back" data-initial-focus="true">.*<span>Tasks<\/span><\/button>/);
    assert.doesNotMatch(m, /aria-label="Close"/);
    assert.doesNotMatch(render("page", { id: "T-1", implicit: true }), /rg-inspector/, "no default on a phone");
  });

  check("table: group rows with counts, column flags, widths, the row link is the record's address", () => {
    const m = render("split", { id: null, implicit: false });
    assert.doesNotMatch(m, /data-open|rg-inspector/);
    assert.match(m, /<tr class="rg-group"><th colSpan="3" scope="colgroup">Missions · 2<\/th><\/tr>/i);
    assert.match(m, /<tr class="rg-group"><th colSpan="3" scope="colgroup">Later · 1<\/th><\/tr>/i);
    assert.match(m, /<th scope="col" class="rg-end" style="width:96px">Due<\/th>/, "with nothing open the full table shows");
    assert.match(m, /<td data-primary="">Second<\/td>/);
    assert.match(m, /<td class="rg-mono"><a href="\/tasks\?view=list&amp;task=T-2" class="rg-row-link" tabindex="-1">T-2<\/a><\/td>/);
  });

  check("hidden columns are left out of the table (not styled away), and group rows span what is left", () => {
    const split = render("split", { id: "T-1", implicit: true });
    assert.doesNotMatch(split, />Due<\/th>|Nov 24/, "hideInSplit: gone beside the inspector");
    assert.match(split, /colSpan="2" scope="colgroup">Missions · 2/i);
    const sheet = render("sheet", { id: "T-2", implicit: false });
    assert.match(sheet, />Due<\/th>/, "a sheet covers the list: the table keeps every column");
    const phone = render("page", { id: null, implicit: false });
    assert.doesNotMatch(phone, />Due<\/th>/, "hideOnPhone: gone on a phone");
  });

  check("modal forms put first focus on their way out (✕ on a sheet, Back on a phone), not on the menu", () => {
    const sheet = renderToStaticMarkup(h(RegisterInspector, { title: "T", mode: "sheet", onClose: noop, menu: h("button", { type: "button" }, "⋯") }, "x"));
    assert.match(sheet, /class="rg-ins-close"[^>]*data-initial-focus="true"/);
    const page = renderToStaticMarkup(h(RegisterInspector, { title: "T", mode: "page", onClose: noop }, "x"));
    assert.match(page, /class="rg-ins-back"[^>]*data-initial-focus="true"/);
    const pane = renderToStaticMarkup(h(RegisterInspector, { title: "T", mode: "split", onClose: noop }, "x"));
    assert.doesNotMatch(pane, /data-initial-focus/, "beside the list focus is not moved");
  });

  check("empty list and the notice line", () => {
    const m = renderToStaticMarkup(
      h(RegisterSplitView, {
        label: "Inbox",
        ids: [],
        mode: "split",
        selection: { id: null, implicit: false },
        href: () => "",
        onSelect: noop,
        onMove: noop,
        onClose: noop,
        notice: "Inbound could not be read in full.",
        toolbar: h("span", null, "filters"),
        empty: h("p", { className: "empty" }, "Nothing here"),
        list: () => {
          throw new Error("list must not render when empty");
        },
        inspector: () => null,
      }),
    );
    assert.match(m, /<div class="rg-toolbar"><span>filters<\/span><\/div><p class="rg-notice" role="status">Inbound could not be read in full.<\/p><div class="rg-rows"><p class="empty">Nothing here<\/p><\/div>/);
  });

  check("outside a split: the inspector takes its form from props; facts leave out empty values", () => {
    const m = renderToStaticMarkup(h(RegisterInspector, { title: "Job", mode: "sheet", onClose: noop }, h(InspectorFacts, { items: [{ label: "Who", value: "AI" }, { label: "Due", value: "" }, { label: "Est", value: null }] })));
    assert.match(m, /data-mode="sheet" role="dialog"/);
    assert.match(m, /<dl class="rg-facts"><div class="rg-fact"><dt>Who<\/dt><dd>AI<\/dd><\/div><\/dl>/);
    assert.equal(renderToStaticMarkup(h(InspectorFacts, { items: [{ label: "Due", value: "" }] })), "");
    // RegisterRowLink outside a split is plain text, not a dead link.
    assert.equal(renderToStaticMarkup(h(RegisterRowLink, { id: "x" }, "X")), "<span>X</span>");
  });

  console.log(`\n${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
})();
