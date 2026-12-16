// Self-test: the project register (components/projects/ProjectRegister.tsx, frame 0112) rendered to
// static markup: a table beside the rail and cards on a phone with the same links, a status as a glyph and
// a word, the selected row marked.
// Run: node --import tsx scripts/project-register.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectCard } from "../lib/projects-model";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { ProjectRegister } = await import("../components/projects/ProjectRegister");
  const card = (over: Partial<ProjectCard>): ProjectCard => ({
    key: "ATL", name: "Atlas deployment platform with a deliberately long display name", status: "active", aliases: [], repos: ["atlas-core", "atlas-infra"],
    source: "manifest", open: 5, closed: 1, late: 2, questions: 1, missions: [{ slug: "m", title: "Hardening", status: "active", href: "/library?item=m" }], ...over,
  });
  const projects = [card({}), card({ key: "LDG", name: "Ledger", status: "paused", repos: [], kind: "software", late: 0, missions: [] }), card({ key: "WEB", name: "Website", source: "tasks", repos: [] })];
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
  const html = renderToStaticMarkup(h(ProjectRegister, { projects, selected: "ATL", onSelect: () => {} }));
  const count = (re: RegExp) => (html.match(re) ?? []).length;
  check("the register: a table and cards with the same links, a status as glyph and word, selection marked", () => {
    assert.match(html, /<div class="mr-wrap" role="region" aria-label="Project register" tabindex="0">/);
    assert.equal(count(/<th scope="col"/g), 7);
    for (const key of ["ATL", "LDG", "WEB"]) assert.equal(count(new RegExp(`href="/projects/${key}"`, "g")), 2, key);
    assert.match(html, /<span class="c-tag" data-tone="waiting"><span class="c-tag-glyph" aria-hidden="true">◷<\/span><span class="c-tag-word">Paused<\/span><\/span>/);
    assert.match(html, /<tr data-selected="true">/);
    assert.match(html, /aria-expanded="true" aria-label="Details: Atlas deployment platform/);
    assert.match(html, /Tasks only/);
    assert.match(html, /2 overdue/);
  });


  check("an overdue count is said in words, in the table and on the phone", () => {
    assert.equal(count(/overdue/g), 4, "two projects have overdue tasks, each shown twice");
  });

  console.log(`\nproject register selftest: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
