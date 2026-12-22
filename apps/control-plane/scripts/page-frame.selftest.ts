// Self-test: page frame primitives (components/ui/PageFrame.tsx), rendered to
// static markup, and the rules their stylesheet keeps (contract-responsive):
//   - PageHeading: one h1; the trail, and Back to its last page, only when given;
//     no page tools (search and Capture are the top bar's); outside the
//     shell (server render) the heading stays in the page, visually hidden;
//   - PageTabs: a labelled <nav> of links, query kept, exactly the current tab
//     marked aria-current (a link list, not role=tab: they are addresses);
//   - RegisterLayout: a labelled list region; the grid makes room for the
//     inspector only while it is open; an open Inspector sits beside the list;
//   - page-frame.css: role variables only, no fixed heights, the 760px and
//     1240px boundaries, 44px phone targets.
// Run: node --import tsx scripts/page-frame.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { PageHeading, PageTabs, RegisterLayout } = await import("../components/ui/PageFrame");
  const { Inspector } = await import("../components/ui/Inspector");
  const { PageTitle } = await import("../components/shell/TopBar");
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

  check("PageHeading: one h1, the line under it, no Back unless given", () => {
    const m = html(h(PageHeading, { title: "Review", sub: "Changes that wait for you" }));
    assert.equal(count(m, /<h1/g), 1);
    assert.match(m, /<h1>Review<\/h1>/);
    assert.match(m, /<p><span>Changes that wait for you<\/span><\/p>/);
    assert.doesNotMatch(m, /dodd-phone-back|dodd-trail/);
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

  check("PageHeading: Back is a link to the page above, named by its visible word", () => {
    const m = html(h(PageHeading, { title: "T-0161", trail: [{ href: "/tasks?view=list", label: "Tasks" }] }));
    assert.match(m, /<a class="dodd-phone-back dodd-focus" data-part="back" href="\/tasks\?view=list"><svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><span>Back<\/span><\/a>/);
    assert.ok(m.indexOf("dodd-phone-back") < m.indexOf("<h1"), "Back comes first in the reading order");
  });

  check("PageHeading: the trail links every page above, outermost first; the title is its last level", () => {
    const crumbs = [["/projects", "Projects"], ["/projects/ATLAS", "ATLAS"], ["/missions/m", "Payouts"]].map(([href, label]) => ({ href: href!, label: label! }));
    const trail = (n: number) => html(h(PageHeading, { title: "ATLAS-142", trail: crumbs.slice(0, n) })).match(/<nav class="dodd-trail"[\s\S]*?<\/nav>/)![0];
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

  check("PageHeading: before the top bar mounts, the heading stays in the page for screen readers only", () => {
    const m = html(h(PageHeading, { title: "Tasks", sub: "6 open" }));
    assert.match(m, /^<div class="sr-only"><div data-part="heading"><h1>Tasks<\/h1>/);
    assert.doesNotMatch(m, /page-tools|ask-btn|tb-search/, "no page tools in the heading");
  });

  check("PageTabs: a labelled nav of links; the query is kept; one current tab", () => {
    const tabs = [
      { id: "needs", label: "Needs decision", href: "/review", badge: 4 },
      { id: "history", label: "History", href: "/review?tab=history" },
    ];
    const m = html(h(PageTabs, { label: "Review lists", tabs, current: "history" }));
    assert.match(m, /<nav aria-label="Review lists" class="dodd-tabs pf-tabs">/);
    assert.equal(count(m, /<a /g), 2);
    assert.match(m, /href="\/review\?tab=history"/);
    assert.equal(count(m, /aria-current="page"/g), 1);
    assert.match(m, /<span data-part="count">4<\/span>/);
    assert.doesNotMatch(m, /role="tab"/, "addresses are links, not in-place tabs");
  });

  check("PageTabs: a group start is marked, others are not", () => {
    const m = html(h(PageTabs, { label: "Lists", tabs: [{ id: "a", label: "A", href: "/a" }, { id: "b", label: "B", href: "/b", group: true }], current: "a" }));
    assert.equal(count(m, /data-group="true"/g), 1);
    assert.match(m, /data-group="true" href="\/b"/);
  });

  check("PageTabs: no tab is current when none matches", () => {
    const m = html(h(PageTabs, { label: "Lists", tabs: [{ id: "a", label: "A", href: "/a" }], current: "z" }));
    assert.doesNotMatch(m, /aria-current/);
  });

  check("RegisterLayout: a labelled list; the grid makes room only for an open inspector", () => {
    const closed = html(h(RegisterLayout, { label: "Tasks", list: "rows" }));
    assert.match(closed, /<section class="pf-register-list" role="region" aria-label="Tasks" tabindex="0">rows<\/section>/);
    assert.doesNotMatch(closed, /data-inspector/);
    const insp = (open: boolean) => h(Inspector, { title: "T-0161", open, onClose: () => {}, children: "detail" });
    assert.doesNotMatch(html(h(RegisterLayout, { label: "Tasks", list: "rows", inspector: insp(false) })), /data-inspector/);
    assert.doesNotMatch(html(h(RegisterLayout, { label: "Tasks", list: "rows", inspector: "not an element" })), /data-inspector/);
    const open = html(h(RegisterLayout, { label: "Tasks", list: "rows", inspector: insp(true) }));
    assert.match(open, /<div class="pf-register" data-inspector="">/);
    assert.ok(open.indexOf("pf-register-list") < open.indexOf("c-inspector"), "the list first, the inspector beside it");
    assert.equal(count(open, /role="complementary"/g), 1);
  });

  const css = readFileSync(new URL("../app/styles/page-frame.css", import.meta.url), "utf8");
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");

  check("page-frame.css: role variables only, no literal colours", () => {
    assert.doesNotMatch(rules, /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
    assert.match(rules, /var\(--accent\)/);
  });

  check("page-frame.css: no fixed page heights (rule 1)", () => {
    // Every height declaration: none sets a height; max-height only caps at the viewport;
    // min-height is a target size in px (at most 64), never a viewport or percent height.
    const decls = [...rules.matchAll(/(?:^|[;{\s])((?:min-|max-)?height):\s*([^;}]+)/g)].map((m) => [m[1], m[2].trim()] as const);
    assert.ok(decls.length > 0, "the rule finds the height declarations");
    for (const [prop, value] of decls) {
      if (prop === "height") assert.fail(`height: ${value}`);
      else if (prop === "max-height") assert.equal(value, "100vh", `max-height: ${value}`);
      else assert.ok(/^\d+px$/.test(value) && Number.parseInt(value, 10) <= 64, `min-height: ${value}`);
    }
  });

  // The phone's top bar and tab bar: @dodd/ui tokens, one 760px block.
  const phone = readFileSync(new URL("../app/styles/dodd-phone.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  const bar = readFileSync(new URL("../app/styles/dodd-topbar.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  check("the title and the line beside it stay on one line, the title wraps on phones, and wide lists scroll separately", () => {
    assert.match(bar, /\.topbar :is\(h1, p\) \{ overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
    assert.match(bar, /\.topbar p a \{ display: inline;/, "a link in the line does not cut it early");
    assert.match(phone.match(/\.topbar h1 \{[^}]*\}/)![0], /white-space: normal;\s*overflow-wrap: anywhere/);
    assert.match(rules.match(/\.pf-register-list \{[^}]*\}/)![0], /overflow-x: auto/);
    assert.match(rules.match(/\.pf-register-list \{[^}]*\}/)![0], /min-width: 0/);
  });

  check("page-frame.css: the 1240px and 760px boundaries; 44px phone targets", () => {
    assert.match(rules, /@media \(min-width: 1241px\)[\s\S]*?pf-register\[data-inspector\]/);
    assert.match(bar.slice(bar.lastIndexOf("@media (max-width: 760px)")), /\.dodd-tabs > a \{ min-height: 44px/);
    const [wide, narrow] = phone.split("@media (max-width: 760px)");
    assert.match(wide!, /\.dodd-phone-back \{ display: none; \}/, "Back is phone only");
    assert.match(narrow!, /\.dodd-phone-back \{[^}]*display: inline-flex;[^}]*min-width: 44px;\s*min-height: 44px/);
    assert.match(narrow!, /\[data-part='tab'\] \{[^}]*min-height: 48px/);
    assert.doesNotMatch(phone, /#[0-9a-fA-F]{3,8}\b|\brgba?\(/, "no literal colours");
  });

  // The v0.52 phone bug hunt (B04, B05, H1): content was cut without a sign because a
  // legacy rule re-hid the page container's overflow on a phone and two primitives
  // forced one line; and 100vh put the last rows under Android Chrome's address bar.
  const strip = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  check("nothing hides overflow on the page container, and the shared button wraps", () => {
    const globals = strip("../app/globals.css");
    const shell = strip("../app/styles/shell.css");
    const surfaces = strip("../app/styles/surfaces.css");
    for (const m of globals.matchAll(/(?:^|\})\s*\.page-container\s*\{([^}]*)\}/g)) assert.doesNotMatch(m[1], /overflow\s*:\s*hidden/, "globals.css re-hides .page-container overflow");
    assert.match(shell, /\.page-container\s*\{[^}]*overflow-x:\s*auto/);
    const btn = surfaces.match(/\.s-btn\s*\{([^}]*)\}/)?.[1] ?? "";
    assert.doesNotMatch(btn, /white-space:\s*nowrap/);
    assert.match(shell, /\.tk-board, \.mr-wrap \{ position: relative; \}/, "the sideways scrollers contain their absolutely positioned text");
    assert.match(btn, /max-width:\s*100%/);
    assert.match(globals, /dd > \.t-mono\s*\{[^}]*white-space:\s*normal/);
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
