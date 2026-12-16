// Self-test: the Projects page (components/projects/ProjectsView.tsx) rendered to static markup:
//   - the header counts every open task once, the same set Tasks lists, and splits it into the part
//     in projects and the part with no project, which links to the Tasks filter (V60-22);
//   - the tasks with no project sit in the list column under the register, not below the inspector
//     (V60-25), and stand alone only when there is no register;
//   - the register's repository column can be hidden beside the inspector (V60-23).
// Run: node --import tsx scripts/projects-view.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectCard, ProjectsModel } from "../lib/projects-model";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { ProjectsView } = await import("../components/projects/ProjectsView");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const render = (model: ProjectsModel) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(ProjectsView, { model })));
  const card = (over: Partial<ProjectCard>): ProjectCard => ({
    key: "ATL", name: "Atlas", status: "active", aliases: [], repos: ["atlas-core"], source: "manifest", open: 6, closed: 1, late: 0, questions: 0, missions: [], ...over,
  });
  const line = (id: string) => ({ id, key: id, title: `Task ${id}`, status: "open", statusLabel: "To do", late: false, updated: "2026-12-15" });
  const model = (over: Partial<ProjectsModel> = {}): ProjectsModel => ({
    projects: [card({}), card({ key: "ORB", name: "Orbit", open: 5 })], invalid: [], unassigned: { open: 2, tasks: [line("T-1"), line("T-2")] }, openTotal: 13, otherLabels: [], ...over,
  });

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
  const html = render(model());
  const pageHeading = (markup: string) => markup.slice(0, markup.indexOf("pf-register") > 0 ? markup.indexOf("pf-register") : undefined);

  check("the header says one total, then the two parts; the tasks with no project link to Tasks", () => {
    // 6 + 5 in projects and 2 with none: 13 open, the number Tasks shows.
    assert.match(html, /13 open · 11 in projects/);
        assert.match(html, /<a href="\/tasks\?unfiled=1">2 without a project<\/a>/);
    assert.doesNotMatch(html, /\(2 unassigned\)|11 open/);
  });

  check("tasks under a label no project claims are a part of the total, named in the header and listed (V60-22)", () => {
    const other = render(model({ openTotal: 14, otherLabels: [{ label: "side project", open: 1 }] }));
    assert.match(other, /14 open · 11 in projects/);
    assert.match(other, /<a href="\/tasks\?project=side%20project">1 under other labels<\/a>/, "one label: the header links to its tasks");
    const two = render(model({ openTotal: 15, otherLabels: [{ label: "a", open: 1 }, { label: "b", open: 1 }] }));
    assert.match(two, /<a href="#pj-other-labels">2 under other labels<\/a>/, "several: the header links to their list");
    assert.match(two, /id="pj-other-labels"/);
    assert.match(other, /aria-label="Tasks under other labels"/);
    assert.match(other, /not listed above/);
    assert.match(render(model({ projects: [], openTotal: 1, otherLabels: [{ label: "side", open: 1 }] })), /whose project is not listed<\/span>/, "no projects listed, so nothing above");
    assert.match(other, /href="\/tasks\?project=side%20project"/);
    assert.doesNotMatch(html, /other labels/, "no other labels, no part and no panel");
  });

  check("with nothing outside a project the count is not a link", () => {
    const none = render(model({ unassigned: { open: 0, tasks: [] }, openTotal: 11 }));
    assert.match(none, /11 open · 11 in projects/);
    assert.match(none, /0 without a project/);
    assert.doesNotMatch(none, /unfiled=1/);
  });

  check("the tasks with no project sit in the list column under the register", () => {
    const list = html.slice(html.indexOf('class="pf-register-list"'));
    const listEnd = list.indexOf("</section></div>") >= 0 ? list.indexOf("</section></div>") : list.length;
    const inList = list.slice(0, listEnd);
    assert.match(inList, /aria-label="Project register"[\s\S]*aria-label="Tasks without a project"/);
    assert.equal((html.match(/aria-label="Tasks without a project"/g) ?? []).length, 1);
    assert.ok(pageHeading(html).length > 0);
  });

  check("with no projects the section stands alone, below the empty note", () => {
    const empty = render(model({ projects: [] }));
    assert.match(empty, /No projects yet/);
    assert.equal((empty.match(/aria-label="Tasks without a project"/g) ?? []).length, 1);
  });

  check("beside the inspector under 1440px the repository column gives way, so Decisions and Details stay in view", () => {
    assert.match(html, /<th scope="col" class="pj-repos">Repositories<\/th>/);
    const css = readFileSync(new URL("../app/styles/projects.css", import.meta.url), "utf8");
    assert.match(css, /@media \(min-width: 1241px\) and \(max-width: 1439px\) \{\s*\.pf-register\[data-inspector\] \.pj-table \.pj-repos \{ display: none; \}/);
    assert.match(css, /@media \(min-width: 761px\) and \(max-width: 1439px\) \{\s*\.pj-table \.pj-num small \{ display: block; \}\s*\.pj-table \.pj-late-dot \{ display: none; \}/, "the overdue note drops under the count below 1440px, with or without the inspector");
  });

  console.log(`\nprojects view selftest: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
