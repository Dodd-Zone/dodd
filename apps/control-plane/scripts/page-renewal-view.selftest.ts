// What a page that Dodd makes anew says over itself, and its row in Settings, drawn without a browser. Pressing them is
// e2e/specs/47-page-renewal.spec.mjs.
//
//   node --import tsx scripts/page-renewal-view.selftest.ts
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PageRenewal } from "@dodd/project-context/page-renew";

(globalThis as { React?: unknown }).React = React;
const h = React.createElement;
let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`  ok  ${name}`); };

async function main() {
  const { Renewal } = await import("../app/projects/[key]/tabs/custom/Renewal");
  const { OwnPages } = await import("../app/projects/[key]/tabs/settings/OwnPages");
  const { ProjectPageContext } = await import("../components/projects/project-context");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const NOW = "2026-12-25T10:12:00.000Z";
  const page = { clock: { now: Date.parse(NOW), timeZone: "UTC" }, ties: null, refresh() {}, refreshing: false, changed() {} };
  const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
  const drawn = (node: React.ReactNode) => renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(ProjectPageContext.Provider, { value: page as never }, node)));
  const over = (more: Partial<PageRenewal>) => {
    const html = drawn(h(Renewal, { projectKey: "ATLAS", renewal: { page: "weekly", group: "view:ATLAS/page/weekly", every: "refresh", approval: "ok", last: null, ...more }, onRenewed: () => {} }));
    return { said: text(html), refresh: /<button[^>]*>[\s\S]*?Refresh/.test(html) };
  };
  const good = { at: "2026-12-25T10:00:00.000Z", ok: true, output: "made", renewedAt: "2026-12-25T10:00:00.000Z" };

  check("the time of the last run that made the page, and Refresh", () => {
    const { said, refresh } = over({ last: good });
    assert.match(said, /Renewed 12 (min|minutes) ago/);
    assert.equal(refresh, true);
    assert.equal(said.includes("printed"), false, "nothing went wrong, so there is nothing to look up");
  });
  check("before the first run it doesn't say that it was renewed", () => {
    const { said, refresh } = over({});
    assert.deepEqual([/Not renewed yet/.test(said), /Renewed/.test(said), refresh], [true, false, true]);
  });
  check("a record that can't be read isn't a page that was never renewed", () => {
    for (const more of [{ unread: true }, { last: { ...good, at: NOW, ok: false, why: "It failed.", renewedAt: null, lost: true } }] as const) {
      const { said, refresh } = over(more);
      assert.deepEqual([/When it was renewed can't be read/.test(said), /Not renewed yet/.test(said), refresh], [true, false, true]);
    }
  });
  check("with minutes it says so, and keeps Refresh", () => {
    const { said, refresh } = over({ every: 30, last: good });
    assert.deepEqual([/Renewed 12 .* · every 30 minutes/.test(said), refresh], [true, true]);
  });
  check("with Never there is no button", () => {
    const { said, refresh } = over({ every: "never", last: good });
    assert.deepEqual([/set to never/.test(said), refresh], [true, false]);
  });
  check("while the script waits for the approval there is the way to it, and no button", () => {
    for (const approval of ["new", "changed", "paused", "invalid"] as const) {
      const { said, refresh } = over({ approval });
      assert.deepEqual([/Review/.test(said), refresh], [true, false], approval);
    }
  });
  check("a run that failed: one sentence, the output, and the time of the last good one", () => {
    const { said, refresh } = over({ last: { ...good, at: NOW, ok: false, why: "The script failed (exit code 3).", output: "no <b>data</b>" } });
    assert.match(said, /Renewed 12 .* The page wasn't renewed\. The script failed \(exit code 3\)\. What the script printed .*no &lt;b&gt;data/);
    assert.equal(refresh, true);
  });
  check("a setting that can't be used is named, with no button", () => {
    const { said, refresh } = over({ every: "never", problem: ".dodd/machine.yaml can't be read." });
    assert.deepEqual([/machine\.yaml can't be read/.test(said), /set to never/.test(said), refresh], [true, false, false]);
  });
  check("Settings: a row for each page with its choice; a damaged one asks for another", () => {
    const html = drawn(h(OwnPages, { project: { key: "ATLAS", name: "Atlas" }, pages: [
      { id: "weekly", label: "Weekly", path: "reports/weekly.html", every: "refresh" }, { id: "daily", label: "Daily", path: "reports/daily.html", every: null, problem: "It can't be used." },
      { id: "hourly", label: "Hourly", path: "reports/hourly.html", every: 60 },
    ] }));
    assert.match(text(html), /Own pages .*Weekly reports\/weekly\.html .*Only on refresh.* Daily reports\/daily\.html It can't be used\. Choose again\..* Hourly reports\/hourly\.html .*Every … minutes.* Save/);
    assert.match(html, /Renew Weekly/);
    assert.equal(html.match(/Minutes between two renewals of /g)?.length, 1, "only the row with minutes has the field");
    assert.match(html, /<input[^>]*Minutes between two renewals of Hourly[^>]*value="60"/);
  });
  console.log(`page renewal, drawn: ${passed} passed`);
}
void main();
