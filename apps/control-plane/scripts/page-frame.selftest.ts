// Self-test: the title of a page in the top bar (components/shell/TopBar.tsx), rendered to static markup, and the scroll
// container of the phone:
//   - PageTitle: one h1, the name of the page and not of its destination; the trail, and Back to its last page, only when given;
//     no page tools (search and Capture are the top bar's); outside the
//     shell (server render) the heading stays in the page, visually hidden;
//   - a long title is cut on a wide window and wraps on a phone; tabs, Back and the tab bar are big enough to press;
//   - the app is 100dvh high and clears the safe areas.
// Run: node --import tsx scripts/page-frame.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { PageTitle, TopBarProvider } = await import("../components/shell/TopBar");
  const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { resolveNav } = await import("../lib/nav");
  const { pageBefore } = await import("../lib/page-back");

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
  const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
  const count = (m: string, re: RegExp) => (m.match(re) ?? []).length;

  check("PageTitle: one h1, the line under it, no Back unless given", () => {
    const m = html(h(PageTitle, { title: "Review", sub: "Changes that wait for you" }));
    assert.equal(count(m, /<h1/g), 1);
    assert.match(m, /<h1>Review<\/h1>/);
    assert.match(m, /<p><span>Changes that wait for you<\/span><\/p>/);
    assert.doesNotMatch(m, /dodd-phone-back|dodd-trail/);
  });

  check("PageTitle: a page that is a tab is titled by its own name; a record on a phone names the page it belongs to", () => {
    const at = (pathname: string, title: Parameters<typeof PageTitle>[0]) => html(h(PathnameContext.Provider, { value: pathname }, h(TopBarProvider, { nav: resolveNav().destinations, children: h(PageTitle, title) })));
    for (const [pathname, title] of [["/tasks", "Tasks"], ["/library/lessons", "Lessons"], ["/activity", "Feed"], ["/system", "Providers"]] as const) assert.match(at(pathname, { title }), new RegExp(`<h1>${title}</h1>`));
    assert.match(at("/missions/orbit", { inPage: true, title: "Orbit" }), /<span data-part="place">Missions<\/span>/);
  });

  check("Back returns to the page before when it was one of ours, else to the page above", () => {
    const base = "http://127.0.0.1:1";
    const nav = (...urls: (string | null)[]) => ({
      currentEntry: { index: urls.length - 1, key: `k${urls.length - 1}` },
      entries: () => urls.map((u, i) => ({ url: u && new URL(u, base).href, key: `k${i}` })),
      traverseTo: () => assert.fail("only looked up"),
    });
    const before = (here: string, ...urls: (string | null)[]) => pageBefore(nav(...urls, here), new URL(here, base).href)?.key ?? null;
    assert.equal(before("/projects/ATLAS", "/", "/missions?mission=m"), "k1", "the mission it was opened from, not the list of projects");
    assert.equal(before("/projects/ATLAS?tab=context", "/projects/ATLAS"), "k0", "a tab change is a page before too");
    assert.equal(before("/projects/ATLAS"), null, "opened from a message: the link's own page");
    for (const prev of ["https://example.com/", "/api/files?path=a.md", "/projects/ATLAS", null]) assert.equal(before("/projects/ATLAS", prev), null, String(prev));
    // Jump links on the page itself, and on the page before.
    assert.equal(before("/tasks/settings#trash", "/tasks", "/tasks/settings", "/tasks/settings#ts-statuses"), "k0", "past every jump on this page");
    assert.equal(before("/tasks/settings#trash", "/tasks/settings"), null, "only jumps before it: the page above");
    assert.equal(before("/projects/ATLAS", "/tasks", "/tasks/settings", "/tasks/settings#ts-statuses", "/tasks/settings#trash"), "k1", "the entry that opened the page, not a jump on it");
    assert.equal(before("/tasks/settings#trash", "/tasks/settings", "/missions", "/tasks/settings"), "k1", "an earlier visit of this page does not count");
    assert.equal(pageBefore(undefined, `${base}/projects/ATLAS`), null, "a browser without the Navigation API");
  });

  check("PageTitle: Back is a link to the page above, named by its visible word", () => {
    const m = html(h(PageTitle, { title: "T-0161", trail: [{ href: "/tasks?view=list", label: "Tasks" }] }));
    assert.match(m, /<a class="dodd-phone-back dodd-focus" data-part="back" href="\/tasks\?view=list"><svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><span>Back<\/span><\/a>/);
    assert.ok(m.indexOf("dodd-phone-back") < m.indexOf("<h1"), "Back comes first in the reading order");
  });

  check("PageTitle: the trail links every page above, outermost first; the title is its last level", () => {
    const crumbs = [["/projects", "Projects"], ["/projects/ATLAS", "ATLAS"], ["/missions/m", "Payouts"]].map(([href, label]) => ({ href: href!, label: label! }));
    const trail = (n: number) => html(h(PageTitle, { title: "ATLAS-142", trail: crumbs.slice(0, n) })).match(/<nav class="dodd-trail"[\s\S]*?<\/nav>/)![0];
    assert.match(trail(1), /aria-label="Location"/);
    assert.deepEqual([...trail(3).matchAll(/href="([^"]+)"[^>]*>([^<]+)</g)].map((a) => [a[1], a[2]]), crumbs.map((c) => [c.href, c.label]));
    assert.equal(count(trail(2), /<svg/g), 1, "an arrow between two pages, none after the last");
    assert.doesNotMatch(trail(2), /…|data-part/, "two pages always fit");
    assert.match(trail(3), /<li data-part="middle">[\s\S]*?Payouts[\s\S]*?<li data-part="more" aria-hidden="true">…<\/li>/, "past the second page a narrow window shows …");
  });

  check("PageTitle inPage: the page draws the title; the bar ends its trail with it and names the destination on a phone", () => {
    const m = html(h(PageTitle, { inPage: true, title: "Payouts", trail: [{ href: "/missions", label: "Missions" }] }));
    assert.doesNotMatch(m, /<h1/);
    assert.match(m, /Missions<\/a><svg[\s\S]*?<li data-part="current"><span aria-current="page">Payouts<\/span><\/li>/);
    assert.match(m, /<span data-part="place">/);
  });

  check("PageTitle: before the top bar mounts, the heading stays in the page for screen readers only", () => {
    const m = html(h(PageTitle, { title: "Tasks", sub: "6 open" }));
    assert.match(m, /^<div class="sr-only"><div data-part="heading"><h1>Tasks<\/h1>/);
    assert.doesNotMatch(m, /page-tools|ask-btn|tb-search/, "no page tools in the heading");
  });

  const strip = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const bar = strip("../app/styles/dodd-topbar.css");
  // The phone's top bar and tab bar: one 760px block.
  const phoneShell = strip("../app/styles/dodd-phone.css");

  check("the title and the line beside it stay on one line, and the title wraps on phones", () => {
    assert.match(bar, /\.topbar :is\(h1, p\) \{ overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
    assert.match(bar, /\.topbar p a \{ display: inline;/, "a link in the line does not cut it early");
    assert.match(phoneShell.match(/\.topbar h1 \{[^}]*\}/)![0], /white-space: normal;\s*overflow-wrap: anywhere/);
  });

  check("44px tabs and Back, a 48px tab bar on a phone", () => {
    assert.match(bar.slice(bar.lastIndexOf("@media (max-width: 760px)")), /\.dodd-tabs > a \{ min-height: 44px/);
    // A short word is narrower than a finger: its press area reaches 44px without moving the tabs.
    assert.match(bar, /\.dodd-tabs > a::before \{ content: ''; position: absolute; inset: 0 min\(0px, calc\(50% - var\(--dodd-size-control-phone\) \/ 2\)\); \}/);
    const [wide, narrow] = phoneShell.split("@media (max-width: 760px)");
    assert.match(wide!, /\.dodd-phone-back \{ display: none; \}/, "Back is phone only");
    assert.match(narrow!, /\.dodd-phone-back \{[^}]*display: inline-flex;[^}]*min-width: 44px;\s*min-height: 44px/);
    assert.match(narrow!, /\[data-part='tab'\] \{[^}]*min-height: 48px/);
    assert.doesNotMatch(phoneShell, /#[0-9a-fA-F]{3,8}\b|\brgba?\(/, "no literal colours");
  });

  // Content was cut without a sign when another rule hid the page container's overflow on a phone.
  check("the page container scrolls instead of hiding what is too wide", () => {
    const globals = strip("../app/globals.css");
    for (const m of globals.matchAll(/(?:^|\})\s*\.page-container\s*\{([^}]*)\}/g)) assert.doesNotMatch(m[1], /overflow\s*:\s*hidden/, "globals.css hides .page-container overflow");
    assert.match(strip("../app/styles/shell.css"), /\.page-container\s*\{[^}]*overflow-x:\s*auto/);
  });

  check("the phone scroll container uses dvh, and the viewport covers the safe areas", () => {
    const shell = strip("../app/styles/shell.css");
    // Pinned to the phone block: the desktop .app has the same pair, so a match anywhere would miss a revert of the phone rule.
    const phone = shell.match(/@media \(max-width: 760px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    assert.match(phone, /\.app\s*\{[^}]*height:\s*100vh;\s*height:\s*100dvh/, "the phone .app is 100dvh");
    assert.match(shell, /\.canvas\s*\{[^}]*height:\s*100vh;\s*height:\s*100dvh/, "the desktop canvas is 100dvh");
    assert.match(shell, /\.app\s*\{[^}]*padding-left:\s*env\(safe-area-inset-left\)/, "the layout clears a landscape notch");
    assert.match(readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8"), /viewportFit:\s*"cover"/);
  });

  console.log(`\npage frame selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log(`failed: ${failed.join("; ")}`);
    process.exit(1);
  }
})();
