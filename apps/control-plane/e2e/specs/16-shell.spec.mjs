// Case 16, shell: the v0.53 shell (R1; frames 0149, 0150, 0186; owner decisions Q82, Q83, Q89, Q90).
//   - every address, old and new, reaches its page: the final address with its query, the h1 in the
//     top bar, the rail destination and the destination tab marked;
//   - desktop: a 208px rail of six destinations with no key boxes, a 56px bar, no page tools; search
//     opens the palette and Quick capture the brain dump; keys 1-6 open the destinations;
//   - 768: Quick capture is its icon and keeps its name;
//   - phone: a 56px header, one 44px row of 32px chips with 44px hit areas, content by y=104; a page
//     under a tab shows Back and no chips; More lists Knowledge, Activity and System, Task settings,
//     and the owner at its foot.
// Tab-bar clearance is case 15's.
import assert from "node:assert/strict";
import { eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

/** [address, final path with its query, h1 in the bar (null: not checked), rail destination, current tab or ""]. */
const ROUTES = [
  ["/", "/", "Today", "today", ""],
  ["/tasks", "/tasks", "Work", "work", "tasks"],
  ["/tasks/settings", "/tasks/settings", "Task settings", "work", "tasks"],
  ["/projects", "/projects", "Work", "work", "projects"],
  ["/projects/ATLAS", "/projects/ATLAS", null, "work", "projects"],
  ["/missions", "/missions", "Work", "work", "missions"],
  ["/missions/investigations", "/missions/investigations", "Investigations", "work", "missions"],
  ["/investigations", "/missions/investigations", "Investigations", "work", "missions"],
  ["/library/investigations", "/missions/investigations", "Investigations", "work", "missions"],
  ["/roadmaps", "/roadmaps", "Work", "work", "roadmaps"],
  ["/inbox", "/inbox", "Work", "work", "inbox"],
  ["/inbound", "/inbound", "Work", "work", "inbound"],
  ["/review", "/review", "Review", "review", ""],
  ["/review/activation", "/review/activation", null, "review", ""],
  ["/library", "/library", "Knowledge", "knowledge", "library"],
  ["/library/lessons", "/library/lessons", "Knowledge", "knowledge", "lessons"],
  ["/library/proposals", "/library/proposals", "Knowledge", "knowledge", "proposals"],
  ["/library/next", "/library/next", "Knowledge", "knowledge", "next"],
  ["/library/project-context", "/library/project-context", "Knowledge", "knowledge", "project-context"],
  ["/library/health", "/library/health", "Knowledge", "knowledge", "health"],
  ["/library/knowledge", "/library/health", "Knowledge", "knowledge", "health"],
  ["/sessions", "/sessions", "Activity", "activity", "sessions"],
  ["/activity", "/activity", "Activity", "activity", "feed"],
  ["/system?tab=activity&days=30&area=task", "/activity?days=30&area=task", "Activity", "activity", "feed"],
  ["/system", "/system", "System", "system", "jobs"],
  ["/pulse?job=notes-digest", "/system?tab=jobs&job=notes-digest", "System", "system", "jobs"],
  ["/status", "/status", "System", "system", "status"],
  ["/packs", "/packs", "System", "system", "packs"],
];
const KEYS = [["1", "/"], ["2", "/tasks"], ["3", "/review"], ["4", "/library"], ["5", "/sessions"], ["6", "/system"]];

/**
 * Open an address and settle. A page may load a second document right after the first (seen once on
 * a CI runner at 390, route not recorded): settling then loses its execution context, so wait for the
 * new load and settle again. The final address is still checked against the table.
 */
async function open(page, url, reloads) {
  const res = await page.goto(url, { waitUntil: "load" });
  for (let i = 0; ; i++) {
    try {
      await settle(page);
      return res;
    } catch (e) {
      if (i >= 2 || !/Execution context was destroyed/.test(String(e?.message))) throw new Error(`${url}: ${e?.message}`);
      reloads.push(url);
      await page.waitForLoadState("load");
    }
  }
}

/** The shell's state once the page's heading has moved into the bar (a streamed page briefly has its server copy too). */
async function shellState(page) {
  await page.locator(".topbar h1").waitFor({ timeout: 10_000 });
  // The page's own content may hold an h1 (a rendered README); the page heading's server copy must be gone.
  await page.waitForFunction(() => !document.querySelector("main .sr-only .pf-head"), null, { timeout: 5000 }).catch(() => {});
  return page.evaluate(() => ({
    path: location.pathname + location.search,
    h1: document.querySelector(".topbar h1")?.textContent.trim() ?? null,
    h1s: document.querySelectorAll(".topbar h1, main .pf-head h1").length,
    dest: document.querySelector(".rail a[aria-current]")?.getAttribute("data-page") ?? "",
    tab: document.querySelector('.dest-tabs a[aria-current="page"]')?.getAttribute("data-page") ?? "",
  }));
}

flow("shell", { parallel: true, timeout: 240_000 }, async ({ page, phone, go, t }) => {
  // Every address reaches its page, at both widths (the rail is hidden on a phone but still marks the destination).
  const wrong = [];
  const reloads = [];
  for (const [from, to, h1, dest, tab] of ROUTES) {
    const res = await open(page, from, reloads);
    const s = await shellState(page);
    const got = [res.status() === 200 || `HTTP ${res.status()}`, s.path === to || `landed on ${s.path}`, !h1 || s.h1 === h1 || `h1 "${s.h1}"`, s.h1s === 1 || `${s.h1s} page headings`, s.dest === dest || `rail "${s.dest}"`, s.tab === tab || `tab "${s.tab}"`].filter((x) => x !== true);
    if (got.length) wrong.push(`${from}: ${got.join(", ")}`);
  }
  // The two old workbench addresses redirect before the route renders: one 307 with the query kept and a
  // relative Location, not a streamed loading shell followed by a client redirect (R7).
  for (const [from, to] of [["/investigations", "/missions/investigations"], ["/library/investigations?slug=x&y=1", "/missions/investigations?slug=x&y=1"]]) {
    const first = await page.request.get(new URL(from, page.url()).href, { maxRedirects: 0 });
    assert.equal(first.status(), 307, `${from} answers a redirect before any page`);
    assert.equal(first.headers().location, to, `${from} redirects with its query kept`);
  }
  assert.deepEqual(reloads.filter((u) => /investigations/.test(u)), [], "an investigations address loaded a second document");
  if (reloads.length) t.diagnostic(`loaded a second document after the first: ${reloads.join(", ")}`);
  assert.deepEqual(wrong, [], "addresses that do not reach their page");

  if (!phone) {
    await go("/tasks");
    const m = await page.evaluate(() => ({
      rail: document.querySelector(".rail-col").getBoundingClientRect().width,
      dests: [...document.querySelectorAll(".rail a[data-page]")].map((a) => a.getAttribute("data-page")).join(","),
      kbd: document.querySelectorAll(".rail kbd").length,
      bar: document.querySelector(".topbar").getBoundingClientRect().height,
      old: document.querySelectorAll(".page-tools, .ask-btn, .cap-bar").length,
    }));
    assert.equal(m.rail, 208, "the rail is 208px");
    assert.equal(m.dests, "today,work,review,knowledge,activity,system");
    assert.equal(m.kbd, 0, "the rail draws no key boxes");
    assert.equal(m.bar, 56, "the top bar is 56px");
    assert.equal(m.old, 0, "the old brain-dump field and Ask or jump are gone");

    // Search opens the palette; Quick capture opens the capture dialog as the brain dump (Q83).
    await page.locator(".tb-search").click();
    await page.getByRole("dialog").last().waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    // Quick capture is platinum, not the emerald of a committing action (Q89).
    assert.equal(await page.locator(".tb-capture").evaluate((b) => getComputedStyle(b).backgroundColor), "rgb(223, 234, 232)", "Quick capture is platinum");
    await page.locator(".tb-capture").click();
    await page.locator('[aria-modal="true"] #capture-title').waitFor();
    assert.equal((await page.locator("#capture-title").textContent())?.trim(), "Quick capture");
    // Frames 0182/0183: a project picker (optional) and Save to Inbox.
    await page.getByRole("button", { name: "Save to Inbox" }).waitFor();
    await page.getByRole("group", { name: "Project (optional)" }).waitFor();
    await page.keyboard.press("Escape");

    // Number keys 1-6 open the destinations, without boxes drawn.
    for (const [key, to] of KEYS) {
      await go("/status");
      await page.locator("body").click({ position: { x: 700, y: 600 } }).catch(() => {});
      await page.keyboard.press(key);
      await page.waitForURL((u) => u.pathname === to, { timeout: 15_000 });
    }
    return;
  }

  // Phone: the header and one row of chips, then the page (0150 a).
  await go("/tasks?view=list");
  const head = await page.evaluate(() => {
    const chip = document.querySelector(".dest-tab");
    const after = getComputedStyle(chip, "::after");
    return {
      bar: document.querySelector(".topbar").getBoundingClientRect().height,
      chip: chip.getBoundingClientRect().height,
      hit: chip.getBoundingClientRect().height - 2 * parseFloat(after.top),
      row: document.querySelector(".dest-tabs").getBoundingClientRect().bottom,
      tools: getComputedStyle(document.querySelector(".tb-tools")).display,
    };
  });
  assert.ok(head.bar <= 60, `the header is ${head.bar}px`);
  assert.equal(Math.round(head.chip), 32, "chips are 32px");
  assert.ok(Math.round(head.hit) >= 44, `a chip's hit area is ${head.hit}px`);
  assert.ok(head.row <= 104, `the first content starts at ${head.row}`);
  assert.equal(head.tools, "none", "no search or capture in the phone header");

  // A page under a tab: Back in the header, no chip row.
  for (const url of ["/tasks/settings", "/projects/ATLAS"]) {
    await go(url);
    await page.locator(".topbar h1").waitFor();
    const d = await page.evaluate(() => ({ back: !!document.querySelector(".topbar .pf-back"), chips: getComputedStyle(document.querySelector(".dest-tabs")).display }));
    assert.ok(d.back, `${url}: Back is in the header`);
    assert.equal(d.chips, "none", `${url}: the chip row is hidden`);
  }

  // More (0186): Knowledge, Activity and System pages, installed packs, Task settings; the owner at the foot.
  await go("/");
  await page.locator(".phone-tabs").getByRole("button", { name: /more/i }).click();
  const sheet = page.getByRole("dialog").last();
  await sheet.locator(".phone-more-foot").waitFor();
  const more = await sheet.evaluate((d) => ({
    hrefs: [...d.querySelectorAll("a")].map((a) => a.getAttribute("href")),
    sections: [...d.querySelectorAll("h3")].map((h) => h.textContent.trim()),
    foot: d.querySelector(".phone-more-foot").textContent,
  }));
  for (const h of ["/library/lessons", "/activity", "/status", "/packs", "/tasks/settings"]) assert.ok(more.hrefs.includes(h), `More lists ${h}`);
  assert.ok(!more.hrefs.includes("/tasks"), "Work's pages are its chip row, not More");
  assert.deepEqual(more.sections, ["Knowledge", "Activity", "System", "Installed packs", "Work"]);
  assert.match(more.foot, /Fixture Owner · Owner/);
});

flow("shell.bar", { kinds: ["tablet"] }, async ({ page, go }) => {
  // At 768 Quick capture is its icon and keeps its name; a short title is not cut.
  await go("/tasks/settings");
  await eventually(async () => {
    const m = await page.evaluate(() => {
      const b = document.querySelector(".tb-capture");
      const h1 = document.querySelector(".topbar h1");
      return { label: b?.getAttribute("aria-label"), text: b && getComputedStyle(b.querySelector("span")).display, cut: h1 ? h1.scrollWidth > h1.clientWidth + 1 : null };
    });
    assert.equal(m.label, "Quick capture");
    assert.equal(m.text, "none", "only the icon shows");
    assert.equal(m.cut, false, "Task settings fits the bar");
  });
});
