// Self-test: Carbon base components (components/ui) and the phone shell,
// rendered to static markup. Checks the accessibility wiring each one
// promises:
//   - Button: role classes; a disabled button with a reason shows the reason
//     as text and points to it with aria-describedby; no reason when enabled;
//   - Field: label for= the control's id, hint and error in aria-describedby,
//     aria-invalid only with an error, the error announced;
//   - Inspector: closed renders nothing; open is a labelled region with its
//     action surface;
//   - LineDiff: two gutters, text markers, screen-reader words, a focusable
//     scroll region, the inexact note when the diff fell back;
//   - PhoneTabs: Overview, Review, Capture, Work, More with aria-current on the
//     current destination and More marked as opening a dialog;
//   - RailNav: the mark, seven destinations without key boxes or page rows, expanded and collapsed, the
//     owner at the foot; MoreSheet (0186): Search, Refresh and Feedback, the sections,
//     installed packs, Task settings, then the counts and owner;
//   - DestinationTabs: a destination's pages as links, the current one marked;
//   - kit v0.53: StatusTag (tone, glyph, word; the tone of a status word),
//     Segmented and FilterChips (a labelled group, aria-pressed buttons or
//     aria-current links, mono counts).
// Run: node --import tsx scripts/components.selftest.ts
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveNav } from "../lib/nav";
import { MAX_CELLS } from "../lib/line-diff";

// The app compiles JSX with the classic runtime under tsx (tsconfig "jsx":
// "preserve"), so React must be global before the components load.
void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { Button } = await import("../components/ui/Button");
const { Field } = await import("../components/ui/Field");
const { Inspector } = await import("../components/ui/Inspector");
const { LineDiff } = await import("../components/ui/LineDiff");
const { PhoneTabs, MoreSheet } = await import("../components/shell/PhoneTabs");
const { RailNav } = await import("../components/shell/RailNav");
const { DestinationTabs } = await import("../components/shell/TopBar");
const { moreSections } = await import("../lib/nav");
const { Select, triggerName } = await import("../components/primitives/Select");
const { RunStrip } = await import("../components/ui/Chips");
const { StatusTag, tagTone } = await import("../components/ui/StatusTag");
const { Segmented, FilterChips } = await import("../components/ui/Segmented");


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
const attr = (markup: string, re: RegExp) => markup.match(re)?.[1];

check("Button: variant classes and type=button by default", () => {
  const m = html(h(Button, { variant: "primary", size: "lg" }, "Approve and apply"));
  assert.match(m, /<button[^>]*type="button"/);
  assert.match(m, /class="c-btn c-btn--primary c-btn--lg"/);
  assert.doesNotMatch(m, /aria-describedby/);
});

check("Button: a disabled reason is visible text the button points to", () => {
  const m = html(h(Button, { variant: "primary", disabled: true, reason: "Too large to show in full" }, "Approve"));
  const id = attr(m, /aria-describedby="([^"]+)"/);
  assert.ok(id, "aria-describedby set");
  assert.match(m, new RegExp(`<span id="${id}" class="c-btn-reason">Too large to show in full</span>`));
  assert.match(m, /<button[^>]*disabled=""/);
});

check("Button: no reason shown while enabled", () => {
  const m = html(h(Button, { reason: "never shown" }, "Save"));
  assert.doesNotMatch(m, /never shown/);
});

check("Field: label, hint and error are wired to the control", () => {
  const m = html(
    h(Field, { label: "Task title", hint: "Shown on Tasks", error: "Required", required: true, children: (p) => h("input", { ...p, defaultValue: "" }) }),
  );
  const id = attr(m, /<input id="([^"]+)"/);
  assert.ok(id);
  assert.match(m, new RegExp(`<label class="c-field-label" for="${id}">`));
  const desc = attr(m, /<input[^>]*aria-describedby="([^"]+)"/)!.split(" ");
  assert.equal(desc.length, 2, "hint and error");
  for (const d of desc) assert.match(m, new RegExp(`id="${d}"`));
  assert.match(m, /aria-invalid="true"/);
  assert.match(m, /aria-required="true"/);
  assert.match(m, /role="alert"[^>]*>Required</);
});

check("Field: no error means no aria-invalid and no alert", () => {
  const m = html(h(Field, { label: "Name", children: (p) => h("input", p) }));
  assert.doesNotMatch(m, /aria-invalid|role="alert"|aria-describedby/);
});

check("Inspector: closed renders nothing; open is a labelled region with actions", () => {
  assert.equal(html(h(Inspector, { title: "ATL-138", open: false, onClose: () => {}, children: "x" })), "");
  const m = html(h(Inspector, { title: "ATL-138", meta: "Atlas · open", open: true, onClose: () => {}, actions: h("button", null, "Save"), children: "detail" }));
  const labelled = attr(m, /aria-labelledby="([^"]+)"/);
  // The title can take the focus: Enter on a row of a list leads there.
  assert.match(m, new RegExp(`<h2 id="${labelled}" tabindex="-1" class="dodd-focus">ATL-138</h2>`));
  assert.match(m, /role="complementary"/, "beside the list on first render (no modal before the width is known)");
  assert.match(m, /aria-label="Close"/);
  assert.match(m, /class="c-inspector-actions"><button>Save<\/button>/);
});

check("LineDiff: gutters, markers, words and a focusable region", () => {
  const m = html(h(LineDiff, { path: "instructions/deployment.md", before: "a\nold\n", after: "a\nnew\n" }));
  assert.match(m, /aria-label="Changes to instructions\/deployment.md"/);
  assert.match(m, /\+1<\/span> <span class="c-diff-del">−1/);
  assert.match(m, /tabindex="0" role="region"/);
  assert.match(m, /<tr data-kind="del"><td class="c-diff-no">2<\/td><td class="c-diff-no"><\/td><td class="c-diff-mark" aria-hidden="true">−<\/td><td class="c-diff-text"><span class="sr-only">removed: <\/span>old/);
  assert.match(m, /<tr data-kind="add"><td class="c-diff-no"><\/td><td class="c-diff-no">2<\/td><td class="c-diff-mark" aria-hidden="true">\+<\/td><td class="c-diff-text"><span class="sr-only">added: <\/span>new/);
  assert.doesNotMatch(m, /Too large to compare/);
});

check("LineDiff: says so when the diff fell back", () => {
  const n = Math.ceil(Math.sqrt(MAX_CELLS)) + 1;
  const a = Array.from({ length: n }, (_, i) => `a${i}`).join("\n");
  const b = Array.from({ length: n }, (_, i) => `b${i}`).join("\n");
  assert.match(html(h(LineDiff, { path: "big.txt", before: a, after: b })), /Too large to compare line by line/);
});

check("PhoneTabs: five tabs, current destination marked, More opens a dialog", () => {
  const nav = resolveNav().destinations;
  const m = html(h(PhoneTabs, { nav, current: "work", currentPage: "tasks", badges: {}, packs: [], onCapture: () => {} }));
  const labels = [...m.matchAll(/data-part="tab"[^>]*>.*?<span data-part="label">([^<]+)<\/span>/g)].map((x) => x[1]);
  assert.deepEqual(labels, ["Overview", "Review", "Capture", "Work", "More"]);
  assert.match(m, /<a class="dodd-focus" data-part="tab" data-page="work" data-current="true" aria-current="page" href="\/tasks">/);
  assert.equal((m.match(/aria-current=/g) ?? []).length, 1, "one current tab");
  assert.match(m, /aria-haspopup="dialog" aria-expanded="false"/);
  assert.doesNotMatch(m, /role="dialog"/, "More is closed until opened");
});


const OWNER = { name: "D. Chen", initials: "dc", instance: "atlas-studio" };
const rail = (props: Partial<Parameters<typeof RailNav>[0]> = {}) => html(h(RailNav, { nav: resolveNav().destinations, current: "today", owner: OWNER, onCollapse: () => {}, onFeedback: () => {}, ...props }));

check("a Review count is read as a sentence, on the phone tab and in the menu, and absent at zero", () => {
  const nav = resolveNav().destinations;
  const tab = (count: number | null, partial = false) =>
    html(h(PhoneTabs, { nav, current: "today", currentPage: "", badges: {}, waiting: { review: { count, partial } }, packs: [], onCapture: () => {} })).match(/data-page="review"[\s\S]*?<\/a>/)![0];
  assert.match(tab(3), /<span data-part="label">Review<\/span>.*aria-hidden="true">3<\/span><span data-part="name">3 waiting for a decision</);
  assert.match(tab(120), />99\+<\/span><span data-part="name">120 waiting for a decision</, "a tab is narrow; its name keeps the number");
  assert.match(tab(null), />–<\/span><span data-part="name">count waiting for a decision unavailable</, "a failed read says so");
  assert.doesNotMatch(tab(0), /waiting for a decision/);
  const badge = (count: number | null, partial = false) => rail({ counts: { review: { count, partial } } }).match(/data-page="review"[\s\S]*?<\/a>/)![0];
  assert.match(badge(3), /aria-hidden="true">3<\/span><span data-part="name">3 waiting for a decision</);
  assert.doesNotMatch(badge(0), /waiting for a decision/);
  assert.match(badge(null), />–<\/span><span data-part="name">count waiting for a decision unavailable</, "a failed read says so");
  assert.doesNotMatch(rail(), /dodd-count-badge/, "a destination nobody counts has no badge");
});

check("a partial Review count is 'at least', on screen and to a screen reader; a full one is not", () => {
  const nav = resolveNav().destinations;
  assert.match(rail({ counts: { review: { count: 12, partial: true } } }), /aria-hidden="true">12\+<\/span><span data-part="name">at least 12 waiting for a decision</);
  assert.doesNotMatch(rail({ counts: { review: { count: 12, partial: false } } }), /at least/);
  const tabs = html(h(PhoneTabs, { nav, current: "today", currentPage: "", badges: {}, waiting: { review: { count: 6, partial: true } }, packs: [], onCapture: () => {} }));
  assert.match(tabs.slice(tabs.indexOf('href="/review"')), /6\+<\/span><span data-part="name">at least 6 waiting for a decision/);
});

check("Select: the trigger's name contains its visible value (WCAG 2.5.3)", () => {
  assert.equal(triggerName("Project", "All projects"), "Project: All projects");
  assert.equal(triggerName("Project", "Atlas", 4), "Project: Atlas 4");
  assert.equal(triggerName("Project", ""), "Project");
  const m = html(h(Select, { "aria-label": "Project", value: "atl", onChange: () => {}, options: [ { value: "all", label: "All projects" }, { value: "atl", label: "Atlas", hint: "4" } ] }));
  assert.match(m, /aria-label="Project: Atlas 4"/);
  // A space between value and hint, so the visible text "Atlas 4" is inside the name.
  assert.match(m, /<span class="sel-value">Atlas<\/span> <span class="sel-hint">4<\/span>/);
});

check("RailNav: the mark, seven destinations, the collapse button and the owner; no key boxes, no page rows", () => {
  const m = rail({ current: "work" });
  assert.match(m, /<span data-part="wordmark">Dōdd<\/span><span data-part="sub">Workspace<\/span>/);
  // The logo: a platinum ring under an emerald macron with square ends, never one colour. The menu and the tab icon draw exactly this.
  const drawing = (ring: string, macron: string) =>
    `<circle cx="48" cy="54" r="25" stroke="${ring}" stroke-width="10"/><line x1="35.5" y1="14" x2="60.5" y2="14" stroke="${macron}" stroke-width="8" stroke-linecap="square"/></svg>`;
  const plain = (svg: string) => svg.replace(/><\/(circle|line|rect)>/g, "/>").replace(/>\s+</g, "><").trim();
  const mark = plain(m.match(/<svg class="dodd-mark"[\s\S]*?<\/svg>/)?.[0] ?? "");
  assert.match(mark, /^<svg [^>]*viewBox="0 0 96 96"/);
  assert.equal(mark.slice(mark.indexOf(">") + 1), drawing("var(--brand-color-primary)", "var(--brand-color-accent)"));
  const icon = plain(readFileSync(new URL("../app/icon.svg", import.meta.url), "utf8"));
  assert.match(icon, /^<svg [^>]*viewBox="0 0 96 96"/);
  assert.equal(icon.slice(icon.indexOf(">") + 1), `<rect width="96" height="96" rx="14" fill="#151c1e"/>${drawing("#dfeae8", "#42dda0")}`);
  assert.deepEqual([...m.matchAll(/data-page="([^"]+)"/g)].map((x) => x[1]), ["today", "review", "projects", "work", "knowledge", "activity", "system"]);
  assert.doesNotMatch(m, /<kbd/, "the number keys work without boxes drawn");
  assert.doesNotMatch(m, /ri-sub|data-page="tasks"/, "a destination's pages are tabs, not rail rows");
  assert.match(m, /data-page="work" aria-keyshortcuts="4"/);
  assert.match(m, /aria-label="Collapse sidebar"/);
  assert.match(m, /<span data-part="owner-name">D\. Chen<\/span><span data-part="instance">Instance: atlas-studio<\/span>/);
  assert.doesNotMatch(rail({ owner: { ...OWNER, instance: null } }), /Instance/, "no line without a name in the config");
});

check("RailNav collapsed: every entry keeps its name, with a tooltip; the owner is initials that say who", () => {
  const m = rail({ collapsed: true, current: "work", counts: { review: { count: 4, partial: false } } });
  assert.match(m, /data-state="collapsed"/);
  const labels = ["Overview", "Review", "Projects", "Work", "Knowledge", "Activity", "System"];
  assert.deepEqual([...m.matchAll(/<span data-part="label">([^<]+)<\/span>/g)].map((x) => x[1]), labels);
  assert.deepEqual([...m.matchAll(/class="dodd-tip"[^>]*>([^<]+)</g)].map((x) => x[1]), [...labels, "Expand sidebar", "Feedback", "D. Chen · Instance: atlas-studio"]);
  assert.match(m, /<svg class="dodd-mark" width="24"/);
  assert.match(m, /class="dodd-button dodd-rail-feedback"[^>]*data-content="icon"[\s\S]*?aria-label="Feedback"/);
  assert.match(rail(), /class="dodd-button dodd-rail-feedback"[^>]*data-content="text"[\s\S]*?>Feedback</);
  assert.match(m, /role="img" aria-label="D\. Chen, Instance: atlas-studio">DC</);
  assert.match(m, /aria-expanded="false"/);
  // Three digits would cover the icon at 64px; the name keeps the number.
  const many = { review: { count: 120, partial: false } };
  assert.match(rail({ collapsed: true, counts: many }), />99\+<\/span><span data-part="name">120 waiting for a decision</);
  assert.match(rail({ counts: many }), />120<\/span><span data-part="name">120 waiting for a decision</);
});

check("The styles of the owner's line in the phone's More exist", () => {
  const css = readFileSync(new URL("../app/styles/shell.css", import.meta.url), "utf8");
  const source = readFileSync(new URL("../components/shell/PhoneTabs.tsx", import.meta.url), "utf8");
  for (const name of ["dodd-more-owner", "dodd-more-dot"]) assert.ok(source.includes(`"${name}"`) && css.includes(`.${name} {`), name);
});

check("RailNav: the current destination is the page (Overview) or holds it (the others)", () => {
  const marks = (current: string) =>
    [...rail({ current }).matchAll(/<a [^>]*aria-current="([^"]+)"[^>]*data-page="([^"]+)"|<a [^>]*data-page="([^"]+)"[^>]*aria-current="([^"]+)"/g)].map((m) => `${m[2] ?? m[3]}=${m[1] ?? m[4]}`);
  assert.deepEqual(marks("today"), ["today=page"]);
  assert.deepEqual(marks("review"), ["review=true"], "Waiting and History are its tabs");
  assert.deepEqual(marks("work"), ["work=true"], "Work's tab row marks the page");
  assert.deepEqual(marks(""), [], "nothing outside a destination");
});

check("DestinationTabs: the destination's pages as links, the current one marked; none for Overview", () => {
  const nav = resolveNav().destinations;
  const m = html(h(DestinationTabs, { nav, address: "/library/lessons", badges: {} }));
  assert.match(m, /<nav aria-label="Knowledge pages" class="dodd-tabs">/);
  assert.deepEqual([...m.matchAll(/data-page="([^"]+)"/g)].map((x) => x[1]), ["library", "lessons", "proposals", "health"]);
  assert.match(m, /href="\/library\/lessons" aria-current="page"|aria-current="page"[^>]*href="\/library\/lessons"/);
  assert.equal((m.match(/aria-current=/g) ?? []).length, 1);
  const work = html(h(DestinationTabs, { nav, address: "/tasks/settings", badges: { inbound: 120 } }));
  assert.match(work, /data-page="tasks"[^>]*aria-current="page"/, "a page under a tab marks that tab");
  assert.match(work, /data-page="inbound"[\s\S]*?<span data-part="count">99\+<\/span>/);
  assert.equal(html(h(DestinationTabs, { nav, address: "/", badges: {} })), "");
  const review = html(h(DestinationTabs, { nav, address: "/review?tab=history", badges: { waiting: 9 } }));
  assert.match(review, /data-page="waiting"[^>]*href="\/review"[\s\S]*?<span data-part="count">9<\/span>/);
  assert.deepEqual([...review.matchAll(/data-page="([^"]+)"[^>]*aria-current="page"/g)].map((x) => x[1]), ["history"]);
  assert.equal(html(h(DestinationTabs, { nav, address: "/projects/ATLAS", badges: {} })), "", "Projects has no tabs");
  // A page that is a `?tab=` of another's address marks its own tab.
  const byQuery = nav.map((d) => (d.id === "system" ? { ...d, children: [...d.children, { ...d.children[0]!, id: "versions", href: "/system?tab=versions", tab: "versions" }] } : d));
  assert.match(html(h(DestinationTabs, { nav: byQuery, address: "/system?tab=versions", badges: {} })), /data-page="versions"[^>]*aria-current="page"/);
});

const more = (packs: { id: string; label: string; pages: { id: string; label: string; href: string }[] }[], counts = { unreadReports: 2, activeMissions: 1 }) =>
  html(h(MoreSheet, { sections: moreSections(resolveNav().destinations), current: "work", currentPage: "tasks", badges: {}, packs, owner: "D. Chen", date: "Dec 14, 2026", counts, tasks: true, onClose: () => {}, onSearch: () => {}, onRefresh: () => {}, onFeedback: () => {} }));

check("MoreSheet (0186): a labelled modal dialog: Search, Refresh and Feedback, the sections, Task settings, the counts and owner at the foot", () => {
  const m = more([]);
  assert.match(m, /role="dialog" aria-modal="true" aria-labelledby="phone-more-title"/);
  assert.match(m, /<h2 id="phone-more-title">More<\/h2>/);
  const firstRows = [...m.matchAll(/class="phone-more-row"[^>]*>(?:<svg[\s\S]*?<\/svg>)<span>([^<]+)<\/span>/g)].map((x) => x[1]).slice(0, 2);
  assert.deepEqual(firstRows, ["Search, jump or run a command", "Refresh this page"]);
  assert.match(m, /class="dodd-button dodd-more-feedback"[\s\S]*?aria-haspopup="dialog"[\s\S]*?>Feedback</);
  assert.deepEqual([...m.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map((x) => x[1]), ["Projects", "Knowledge", "Activity", "System", "Work"]);
  for (const href of ["/library", "/library/lessons", "/sessions", "/activity", "/system", "/tasks/settings"]) assert.match(m, new RegExp(`href="${href}"`));
  assert.match(m, /href="\/system\?tab=versions"/);
  assert.doesNotMatch(m, /href="\/tasks"|href="\/missions"/, "Work's pages are its chip row, not More");
  assert.match(m, /class="phone-more-foot"><span>2 unread reports · 1 active mission<\/span>[\s\S]*?D\. Chen · Owner · Dec 14, 2026/);
  assert.match(more([], { unreadReports: null, activeMissions: 3 }), /\? unread reports · 3 active missions</, "a count that could not be read is ?");
  assert.doesNotMatch(html(h(MoreSheet, { sections: [], current: "", currentPage: "", badges: {}, packs: [], owner: "o", date: "", counts: { unreadReports: 0, activeMissions: 0 }, tasks: false, onClose: () => {}, onSearch: () => {}, onRefresh: () => {}, onFeedback: () => {} })), /Task settings/, "no Tasks page: no Task settings row");
});

check("MoreSheet: installed packs only when there are some, one row per pack page with the pack id", () => {
  assert.doesNotMatch(more([]), /phone-more-packs|\/packs\//, "no pack installed: no Installed packs section and no pack page");
  const m = more([
    { id: "worktree-monitoring", label: "Worktree monitoring and cleanup", pages: [ { id: "about", label: "About", href: "/packs/worktree-monitoring" }, { id: "list", label: "Worktrees", href: "/packs/worktree-monitoring/list" } ] },
    { id: "github", label: "GitHub", pages: [ { id: "about", label: "About", href: "/packs/github" } ] },
  ]);
  assert.match(m, /<h3 id="phone-more-packs">Installed packs<\/h3>/);
  assert.match(m, /href="\/packs\/worktree-monitoring\/list"[\s\S]*?<span class="phone-more-page-label">Worktrees<\/span><span class="phone-more-pack-id" title="Worktree monitoring and cleanup">worktree-monitoring<\/span>/);
  assert.match(m, /href="\/system\?tab=versions&amp;pack=github"[\s\S]*?<span class="phone-more-page-label">GitHub<\/span>/, "a pack with no pages of its own opens its record in Versions");
  assert.equal((m.match(/phone-more-pack"/g) ?? []).length, 2);
});

check("every @dodd/ui component that a page draws has its styles in globals.css", () => {
  const styles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const folder = new Map<string, string>();
  for (const [, names, dir] of readFileSync(new URL("../../../packages/ui/src/index.ts", import.meta.url), "utf8").matchAll(/^export \{([^}]+)\} from '\.\/([a-z-]+)\/[^']+\.tsx'/gm)) {
    for (const name of names!.split(",")) folder.set(name.trim(), dir!);
  }
  const missing = new Set<string>();
  for (const root of ["../app/", "../components/"]) {
    const from = new URL(root, import.meta.url);
    for (const file of readdirSync(from, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".tsx")) continue;
      for (const [, names] of readFileSync(new URL(file.replaceAll("\\", "/"), from), "utf8").matchAll(/import \{([^}]+)\} from "@dodd\/ui"/g)) {
        for (const name of names!.split(",").map((n) => n.trim())) {
          const dir = folder.get(name);
          if (dir && existsSync(new URL(`../../../packages/ui/src/${dir}/${dir}.css`, import.meta.url)) && !styles.includes(`"@dodd/ui/${dir}.css"`)) missing.add(`${name}: @dodd/ui/${dir}.css`);
        }
      }
    }
  }
  assert.ok(folder.size > 30, "the components of the package were found");
  assert.deepEqual([...missing], []);
});

check("RunStrip: a run the busy run lock refused is a skipped tick, not a failure bar", () => {
  const run = (id: number, status: "success" | "failed" | "skipped", over: Record<string, unknown> = {}) => ({ id, status, outcome: status === "success" ? "completed" : status, cleanupNotVerified: false, degraded: false, trigger: "cron", startedAt: "2026-12-13T07:00:00.000Z", durationMs: 1, costUsd: null, deniedTools: null, ...over });
  const m = html(h(RunStrip, { runs: [run(1, "success"), run(2, "failed"), run(3, "failed", { outcome: "refused", lockBusy: true })] as never }));
  assert.deepEqual([...m.matchAll(/data-run="([a-z]+)"/g)].map((x) => x[1]), ["ok", "failed", "skipped"]);
  assert.match(m, /aria-label="Recent runs, oldest first: ok, failed, skipped"/);
  assert.match(m, /refused/);
});

check("StatusTag: a tinted tag with a hidden glyph and the word; the tone of a status word", () => {
  const m = html(h(StatusTag, { tone: "blocked" }, "Blocked"));
  assert.equal(m, '<span class="c-tag" data-tone="blocked"><span class="c-tag-glyph" aria-hidden="true">⊘</span><span class="c-tag-word">Blocked</span></span>');
  assert.match(html(h(StatusTag, null, "Running")), /data-tone="doing"/, "a string child picks its tone");
  assert.match(html(h(StatusTag, { tone: "waiting", glyph: "△" }, "Needs you")), /aria-hidden="true">△</);
  assert.doesNotMatch(html(h(StatusTag, { tone: "done", glyph: false }, "Done")), /c-tag-glyph/);
  const want: Record<string, string> = { Failed: "blocked", "on-hold": "waiting", "In progress": "doing", Applied: "done", Protected: "protected", Skipped: "off", Draft: "todo", whatever: "todo" };
  for (const [w, t] of Object.entries(want)) assert.equal(tagTone(w), t, w);
});

check("Segmented: a labelled group, the current option pressed, mono counts; links mark aria-current", () => {
  const m = html(h(Segmented, { label: "View", value: "board", options: [{ id: "list", label: "List" }, { id: "board", label: "Board", count: 6 }] }));
  assert.match(m, /^<div role="group" aria-label="View" class="c-seg">/);
  assert.match(m, /<button type="button" class="c-seg-item" aria-pressed="false"><span>List<\/span><\/button>/);
  assert.match(m, /aria-pressed="true"><span>Board<\/span><span class="c-seg-count">6<\/span>/);
  const l = html(h(Segmented, { label: "Queue", value: "open", options: [{ id: "open", label: "Open", href: "/review" }, { id: "history", label: "History", href: "/review?tab=history" }] }));
  assert.match(l, /<a class="c-seg-item" aria-current="page" href="\/review">/);
  assert.doesNotMatch(l, /aria-pressed/);
});

check("FilterChips: several chips on at once, each with its count", () => {
  const m = html(h(FilterChips, { label: "Filter tasks", selected: ["p1", "late"], options: [{ id: "p1", label: "P1", count: 2 }, { id: "late", label: "Late", count: 1 }, { id: "mine", label: "Mine", count: 9 }] }));
  assert.match(m, /^<div role="group" aria-label="Filter tasks" class="c-chips">/);
  assert.equal((m.match(/aria-pressed="true"/g) ?? []).length, 2);
  assert.match(m, /class="c-chip" aria-pressed="false"><span>Mine<\/span><span class="c-chip-count">9<\/span>/);
});

console.log(`\ncomponents selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
})();
