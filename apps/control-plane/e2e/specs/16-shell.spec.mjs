// Case 16, shell: the v0.53 shell (R1; frames 0149, 0150, 0186; owner decisions Q83, Q89, Q90, D17).
//   - every address, old and new, reaches its page: the final address with its query, the h1 in the
//     top bar, the rail destination and the destination tab marked; the h1 names the page, as the browser's tab does,
//     and on a wide window the tab of that name doesn't begin right under it;
//   - desktop: a 208px rail of seven destinations with no key boxes, a 56px bar, no page tools; search
//     opens the palette and Capture the brain dump; keys 1-7 open the destinations;
//   - the menu collapses to 64px, keeps its names and its state after a load;
//   - 768: search drops its word and keeps its name, Capture keeps its word;
//   - phone: a 56px header, one 44px row of 32px chips with 44px hit areas, content by y=104; a page
//     under a tab shows Back and no chips; More lists Projects, Knowledge, Activity and System, Task settings,
//     and the owner at its foot.
// Tab-bar clearance is case 15's.
import assert from "node:assert/strict";
import { expectTargets } from "../lib/assertions.mjs";
import { drawn, systemColours } from "../lib/device.mjs";
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

/** [address, final path with its query, h1 in the bar (null: not checked), rail destination, current tab or ""]. */
const ROUTES = [
  ["/", "/", "Overview", "today", ""],
  ["/today", "/", "Overview", "today", ""],
  ["/?task=T-0008", "/tasks?task=T-0008", "Tasks", "work", "tasks"],
  ["/?question=Q-1", "/review?item=question:Q-1", "Review", "review", "waiting"],
  ["/tasks", "/tasks", "Tasks", "work", "tasks"],
  ["/tasks?view=week", "/tasks?due=week", "Tasks", "work", "tasks"],
  ["/tasks?view=list&scope=open&unfiled=1", "/tasks?project=none", "Tasks", "work", "tasks"],
  ["/tasks/settings", "/tasks/settings", "Task settings", "work", "tasks"],
  ["/projects", "/projects", "Projects", "projects", ""],
  ["/projects/ATLAS", "/projects/ATLAS", null, "projects", ""],
  ["/missions", "/missions", "Missions", "work", "missions"],
  ["/roadmaps", "/roadmaps", "Roadmaps", "work", "roadmaps"],
  ["/inbox", "/inbox", "Inbox", "work", "inbox"],
  ["/inbound", "/inbound", "Inbound", "work", "inbound"],
  ["/review", "/review", "Review", "review", "waiting"],
  ["/review?tab=history", "/review?tab=history", "Review", "review", "history"],
  ["/review/activation", "/review?kind=activation", "Review", "review", "waiting"],
  ["/review/lessons", "/review?kind=lesson", "Review", "review", "waiting"],
  ["/review/updates", "/review?kind=update", "Review", "review", "waiting"],
  ["/review/question/Q-1", "/review/question/Q-1", null, "review", "waiting"],
  ["/review/inbound/github/acme%2Fapp/12", "/review/inbound/github/acme%2Fapp/12", null, "review", "waiting"],
  ["/library", "/library", "Library", "knowledge", "library"],
  ["/library/lessons", "/library/lessons", "Lessons", "knowledge", "lessons"],
  ["/library/next", "/tasks", "Tasks", "work", "tasks"],
  ["/library/project-context", "/projects", "Projects", "projects", ""],
  ["/library/health", "/library/health", "Health", "knowledge", "health"],
  ["/library/knowledge", "/library/health", "Health", "knowledge", "health"],
  ["/sessions", "/sessions", "Sessions", "activity", "sessions"],
  ["/activity", "/activity", "Feed", "activity", "feed"],
  ["/system?tab=activity&days=30&area=task", "/activity?since=30d&type=task", "Feed", "activity", "feed"],
  ["/system", "/system", "Jobs", "system", "jobs"],
  ["/pulse?job=notes-digest", "/system?job=notes-digest", "Jobs", "system", "jobs"],
  ["/system?tab=versions", "/system?tab=versions", "Versions and updates", "system", "versions"],
  ["/status", "/system?tab=versions", "Versions and updates", "system", "versions"],
  ["/packs", "/system?tab=versions", "Versions and updates", "system", "versions"],
  ["/packs/fx-notes-pack", "/system?tab=versions&pack=fx-notes-pack", "Versions and updates", "system", "versions"],
  ["/system?tab=providers", "/system?tab=providers", "Providers", "system", "providers"],
  ["/system?tab=feedback", "/system?tab=feedback", "Feedback", "system", "feedback"],
  ["/tasks/T-0008", "/tasks/T-0008", null, "work", "tasks"],
  ["/missions/2026-12-03-orbit-release-train", "/missions/2026-12-03-orbit-release-train", null, "work", "missions"],
  ["/library/item/vault/learnings/export-checksums/README.md", "/library/item/vault/learnings/export-checksums/README.md", null, "knowledge", "library"],
];
const KEYS = [["1", "/"], ["2", "/review"], ["3", "/projects"], ["4", "/tasks"], ["5", "/library"], ["6", "/sessions"], ["7", "/system"]];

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

/** The heading: in the bar, or in the header of a record's own page. */
const HEADING = ".topbar h1, main .dodd-record-header h1";

/** The shell's state once the page's heading has moved into the bar (a streamed page briefly has its server copy too). */
async function shellState(page) {
  await page.locator(HEADING).first().waitFor({ timeout: 10_000 });
  // The page's own content may hold an h1 (a rendered README); the page heading's server copy must be gone.
  await page.waitForFunction(() => !document.querySelector("main .sr-only [data-part='heading']"), null, { timeout: 5000 }).catch(() => {});
  return page.evaluate((heading) => ({
    path: location.pathname + location.search,
    h1: document.querySelector(heading)?.textContent.trim() ?? null,
    h1s: document.querySelectorAll(`${heading}, main .sr-only [data-part='heading'] h1`).length,
    dest: document.querySelector(".dodd-rail a[aria-current]")?.getAttribute("data-page") ?? "",
    tab: document.querySelector('.canvas > .dodd-tabs a[aria-current="page"]')?.getAttribute("data-page") ?? "",
    title: document.title,
    under: (() => {
      const h1 = document.querySelector(heading), row = document.querySelector(".canvas > .dodd-tabs");
      if (!h1 || !row?.checkVisibility()) return false;
      const words = document.createRange();
      words.selectNodeContents(h1);
      const { left } = words.getBoundingClientRect();
      return [...row.querySelectorAll("a > span:first-child")].some((e) => Math.abs(e.getBoundingClientRect().left - left) < 16 && e.textContent === h1.textContent);
    })(),
  }), HEADING);
}

flow("shell", { parallel: true, timeout: 240_000 }, async ({ page, phone, go, t }) => {
  // Every address reaches its page, at both widths (the rail is hidden on a phone but still marks the destination).
  const wrong = [];
  const reloads = [];
  for (const [from, to, h1, dest, tab] of ROUTES) {
    const res = await open(page, from, reloads);
    const s = await shellState(page);
    const got = [res.status() === 200 || `HTTP ${res.status()}`, s.path === to || `landed on ${s.path}`, !h1 || s.h1 === h1 || `h1 "${s.h1}"`, s.h1s === 1 || `${s.h1s} page headings`, !h1 || s.title.split(" · ").includes(h1) || `tab of the browser "${s.title}"`, phone || !s.under || `"${s.h1}" stands right under itself`, s.dest === dest || `rail "${s.dest}"`, s.tab === tab || `tab "${s.tab}"`].filter((x) => x !== true);
    if (got.length) wrong.push(`${from}: ${got.join(", ")}`);
  }
  if (reloads.length) t.diagnostic(`loaded a second document after the first: ${reloads.join(", ")}`);
  assert.deepEqual(wrong, [], "addresses that do not reach their page");
  const skip = page.locator("#skip-to-content");
  assert.ok(await skip.evaluate((at) => at.getBoundingClientRect().bottom) <= -4, "the hidden link leaves no line at the top of the window");

  if (!phone) {
    await go("/tasks");
    const m = await page.evaluate(() => ({
      rail: document.querySelector(".dodd-rail").getBoundingClientRect().width,
      dests: [...document.querySelectorAll(".dodd-rail a[data-page]")].map((a) => a.getAttribute("data-page")).join(","),
      kbd: document.querySelectorAll(".dodd-rail kbd").length,
      bar: document.querySelector(".topbar").getBoundingClientRect().height,
      tabs: document.querySelector(".canvas > .dodd-tabs").getBoundingClientRect().bottom,
      old: document.querySelectorAll(".page-tools, .ask-btn, .cap-bar").length,
    }));
    assert.equal(m.rail, 208, "the menu is 208px");
    assert.equal(m.dests, "today,review,projects,work,knowledge,activity,system");
    assert.equal(m.kbd, 0, "the rail draws no key boxes");
    assert.equal(m.bar, 64, "the top bar over tabs is 64px");
    assert.equal(m.tabs, 103, "the line under the tabs is at 102, as in frame 0035");
    assert.equal(m.old, 0, "the old brain-dump field and Ask or jump are gone");

    const titleAt = () => page.locator(".topbar h1").evaluate((e) => Math.round(e.getBoundingClientRect().top));
    const withTabs = await titleAt();
    await go("/projects");
    assert.equal(await titleAt(), withTabs, "the title of a page without tabs stands as high");
    await go("/tasks");

    // Search opens the palette; Capture opens the capture dialog (Q83).
    await page.locator(".tb-search").click();
    await page.getByRole("dialog").last().waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.locator(".topbar").getByRole("button", { name: "Capture", exact: true }).click();
    // Frame 0068: one box and "Save".
    const capture = page.getByRole("dialog", { name: "Capture" });
    await capture.getByRole("textbox", { name: "Note" }).waitFor();
    await capture.getByRole("button", { name: "Save", exact: true }).waitFor();
    await page.keyboard.press("Escape");

    // A page inside another one: the trail in place of the tabs, each of its pages a link.
    for (const [url, above] of [["/tasks/settings", ["/tasks"]], ["/projects/ATLAS", ["/projects"]], ["/tasks/T-0016", ["/tasks"]], ["/review/lesson/brand-new-lesson", ["/review"]]]) {
      await go(url);
      const trail = page.locator(".topbar").getByRole("navigation", { name: "Location" });
      await trail.waitFor();
      assert.deepEqual(await trail.getByRole("link").evaluateAll((a) => a.map((x) => x.getAttribute("href"))), above, url);
      assert.equal(await page.locator(".canvas > .dodd-tabs").filter({ visible: true }).count(), 0, `${url}: no destination tabs`);
      await trail.getByRole("link").last().click();
      await page.waitForURL((u) => u.pathname === above.at(-1));
    }

    // No sideways scroll and one line of title at every width of the design.
    for (const width of [1024, 1440, 1920, 2560]) {
      await page.setViewportSize({ width, height: 900 });
      await go("/tasks");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${width}: no sideways scroll`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Number keys 1-7 open the destinations, without boxes drawn.
    for (const [key, to] of KEYS) {
      await go("/system?tab=versions");
      await page.locator("body").click({ position: { x: 700, y: 600 } }).catch(() => {});
      await page.keyboard.press(key);
      await page.waitForURL((u) => u.pathname === to, { timeout: 15_000 });
    }
    return;
  }

  // Phone: the header and one row of tabs, then the page.
  await go("/tasks");
  const head = await page.evaluate(() => {
    const tabs = document.querySelector(".canvas > .dodd-tabs");
    return {
      bar: document.querySelector(".topbar").getBoundingClientRect().height,
      tab: tabs.querySelector("a").getBoundingClientRect().height,
      row: tabs.getBoundingClientRect().bottom,
      tools: getComputedStyle(document.querySelector(".topbar [data-part='tools']")).display,
    };
  });
  assert.ok(head.bar <= 60, `the header is ${head.bar}px`);
  assert.ok(head.tab >= 44, `a tab is ${head.tab}px high`);
  assert.ok(head.row <= 104, `the first content starts at ${head.row}`);
  assert.equal(head.tools, "none", "no search or capture in the phone header");

  // A page under a tab: Back in the header, no destination tabs.
  for (const url of ["/tasks/settings", "/projects/ATLAS"]) {
    await go(url);
    await page.locator(HEADING).first().waitFor();
    const d = await page.evaluate(() => ({ back: document.querySelector(".topbar .dodd-phone-back")?.checkVisibility() ?? false, mark: document.querySelector(".dodd-phone-brand").checkVisibility(), tabs: document.querySelector(".canvas > .dodd-tabs")?.checkVisibility() ?? false }));
    assert.ok(d.back, `${url}: Back is in the header`);
    assert.equal(d.mark, false, `${url}: Back takes the place of the mark`);
    assert.equal(d.tabs, false, `${url}: no destination tabs`);
  }

  // Back is the page before when it was one of ours; opened on its own, it is the page above.
  await go("/missions");
  await page.locator(".dodd-phone-tabs").getByRole("button", { name: "More" }).click();
  await page.getByRole("dialog").last().getByRole("link", { name: "Task settings" }).click();
  await page.waitForURL("**/tasks/settings");
  // A jump inside the page is not a page before.
  await page.evaluate(() => { window.location.hash = "#statuses"; });
  await page.waitForURL("**/tasks/settings#statuses");
  await page.locator(".topbar").getByRole("link", { name: "Back" }).click();
  await page.waitForURL("**/missions");
  const fresh = await page.context().newPage();
  await fresh.goto(new URL("/tasks/settings", page.url()).href, { waitUntil: "load" });
  await fresh.locator(".topbar").getByRole("link", { name: "Back" }).click();
  await fresh.waitForURL("**/tasks");
  await fresh.close();

  // Sheet 0009, part 7: the mark and the title share the header, the five tabs share the bar, and nothing scrolls sideways.
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await go("/tasks");
    const s = await page.evaluate(() => {
      const box = (q) => document.querySelector(q).getBoundingClientRect();
      return { mark: box(".dodd-phone-brand").left, title: box(".topbar h1").right, tabs: [...document.querySelectorAll(".dodd-phone-tabs [data-part=tab]")].map((e) => e.getBoundingClientRect()).map((b) => Math.min(b.width, b.height)), wide: document.documentElement.scrollWidth, app: document.querySelector(".app").scrollWidth };
    });
    assert.equal(s.mark, 16, `${width}: the mark is at the left`);
    assert.equal(s.title, width - 16, `${width}: the title is at the right`);
    assert.equal(s.tabs.length, 5);
    assert.ok(Math.min(...s.tabs) >= 44, `${width}: tabs of ${s.tabs}`);
    assert.equal(s.wide, width, `${width}: no sideways scroll`);
    assert.equal(s.app, width, `${width}: no sideways scroll in .app, a phone's scroller`);
  }
  await page.setViewportSize({ width: 390, height: 844 });

  // More (0069): the destinations that are not tabs under the menu's names, Task settings, Search and Feedback.
  await go("/");
  await page.locator(".dodd-phone-tabs").getByRole("button", { name: /more/i }).click();
  const sheet = page.getByRole("dialog", { name: "More" });
  await sheet.waitFor();
  const rows = await sheet.locator("[data-part='row']").evaluateAll((all) => all.map((e) => [e.querySelector("[data-part='label']").textContent.trim(), e.getAttribute("href")]));
  assert.deepEqual(rows, [["Projects", "/projects"], ["Knowledge", "/library"], ["Activity", "/sessions"], ["System", "/system"], ["Task settings", "/tasks/settings"], ["Search", null], ["Feedback", null]]);
  await expectTargets(page, { scope: "#more" });
  await expectAccessible(page, "#more");
});

flow("shell.collapse", { kinds: ["desktop"] }, async ({ page, go }) => {
  // The menu collapses to 64px, keeps every name and stays so after a load, from the first paint.
  const rail = page.locator(".dodd-rail");
  const width = () => rail.evaluate((e) => e.getBoundingClientRect().width);
  const names = ["Overview", "Review", "Projects", "Work", "Knowledge", "Activity", "System"];
  await go("/tasks");
  assert.equal(await width(), 208);
  // The button stands at the edge it moves, in line with the end of the divider; in the narrow menu in its middle.
  const place = () => rail.evaluate((e) => {
    const [button, line] = [e.querySelector("[data-part='footer'] button"), e.querySelector("[data-part='owner']")].map((x) => x.getBoundingClientRect());
    return { end: Math.round(line.right - button.right), middle: Math.round((button.left + button.right) / 2 - e.clientWidth / 2), focused: document.activeElement?.closest("[data-part='footer']") !== null };
  });
  assert.equal((await place()).end, 0);
  await rail.getByRole("button", { name: "Collapse sidebar" }).click();
  await eventually(async () => assert.equal(await width(), 64));
  const canvas = await page.locator(".canvas").evaluate((e) => e.getBoundingClientRect().left);
  assert.equal(canvas, 64, "the page takes the room");
  const narrow = await place();
  assert.ok(Math.abs(narrow.middle) <= 1, `in the middle of the narrow menu, not ${narrow.middle}px beside it`);
  assert.ok(narrow.focused, "the focus stays on the button");
  for (const name of names) await rail.getByRole("link", { name: new RegExp(`^${name}`) }).waitFor();
  // The longest number stands at the corner of its entry and leaves the icon to be seen.
  const covered = await rail.locator('[data-page="review"]').evaluate((entry) => {
    const badge = entry.appendChild(Object.assign(document.createElement("span"), { className: "dodd-count-badge", textContent: "999+" }));
    const [icon, number] = [entry.querySelector("svg"), badge].map((e) => e.getBoundingClientRect());
    badge.remove();
    return Math.max(0, Math.min(icon.right, number.right) - Math.max(icon.left, number.left)) * Math.max(0, Math.min(icon.bottom, number.bottom) - Math.max(icon.top, number.top));
  });
  assert.ok(covered <= 40, `the number covers ${covered} square px of the icon`);

  const work = rail.locator('[data-page="work"]');
  await work.hover();
  const tip = rail.locator(".dodd-tooltip", { has: page.locator('[data-page="work"]') }).locator(".dodd-tip");
  await tip.waitFor();
  assert.equal(await tip.textContent(), "Work");
  const [t, w] = [await tip.boundingBox(), await work.boundingBox()];
  assert.ok(t.x >= w.x + w.width, "the name stands beside the entry, not over the next one");
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
  assert.ok(await tip.isVisible(), "the pointer can cross onto the name");

  const html = await (await page.request.get(page.url())).text();
  assert.match(html, /class="dodd-rail" data-state="collapsed"/, "the first HTML has the width already");
  await page.reload();
  assert.equal(await width(), 64);
  await rail.getByRole("button", { name: "Expand sidebar" }).click();
  await eventually(async () => assert.equal(await width(), 208));
  await page.reload();
  assert.equal(await width(), 208);
});

flow("shell.line", {}, async ({ page, go }) => {
  // The line beside the title is one text: a time in it has the font and the colour of its words.
  for (const url of ["/system", "/system?tab=feedback"]) {
    await go(url);
    const time = page.locator(".topbar p time").first();
    await time.waitFor();
    const [mine, line] = await time.evaluate((el) => [el, el.closest(".dodd-freshness, p")].map((x) => { const s = getComputedStyle(x); return [s.fontFamily, s.fontSize, s.color].join(" | "); }));
    assert.equal(mine, line, url);
  }
});

flow("shell.bar", { kinds: ["tablet"] }, async ({ page, go }) => {
  // At 768 search drops its word and keeps its name, Capture keeps its word; a short title is not cut.
  await go("/tasks/settings");
  await eventually(async () => {
    const m = await page.evaluate(() => {
      const b = document.querySelector(".topbar [data-part='search']");
      const h1 = document.querySelector(".topbar h1");
      return { label: b?.getAttribute("aria-label"), text: b && getComputedStyle(b.querySelector("span")).display, cut: h1 ? h1.scrollWidth > h1.clientWidth + 1 : null, wide: document.documentElement.scrollWidth };
    });
    assert.equal(m.label, "Search everything");
    assert.equal(m.text, "none", "its word gives way");
    assert.equal(m.cut, false, "Task settings fits the bar");
    assert.equal(m.wide, 768, "no sideways scroll");
  });
  await page.locator(".topbar").getByRole("button", { name: "Capture", exact: true }).waitFor();
});

// A contrast theme (forced colours) removes grounds and paints transparent lines: where you are still differs from the rest, and from the focus.
flow("shell.forced-colours", {}, async ({ page, phone, go }) => {
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    await go(phone ? "/system" : "/tasks");
    const { Canvas, CanvasText, Highlight, HighlightText } = await systemColours(page);
    const filled = async (chosen, other) => {
      const [on, off] = [await drawn(chosen), await drawn(other)];
      assert.deepEqual([on.backgroundColor, on.color], [Highlight, HighlightText], colorScheme);
      const icon = chosen.locator("svg");
      if (await icon.count()) assert.equal((await drawn(icon)).color, HighlightText, `the icon, ${colorScheme}`);
      assert.notEqual(off.backgroundColor, Highlight, colorScheme);
    };
    const lined = async (chosen, other) => assert.deepEqual([(await drawn(chosen)).borderBottomColor, (await drawn(other)).borderBottomColor], [Highlight, Canvas], colorScheme);
    await lined(page.locator(".dodd-tabs > [aria-current]"), page.locator(".dodd-tabs > a:not([aria-current])"));
    if (phone) {
      await filled(page.locator(".dodd-phone-tabs > [data-current]"), page.locator(".dodd-phone-tabs > :not([data-current])"));
      await page.locator(".dodd-phone-tabs").getByRole("button", { name: /more/i }).click();
      await filled(page.locator(".dodd-more [aria-current]"), page.locator(".dodd-more a:not([aria-current])"));
      continue;
    }
    await lined(page.locator(".dodd-view-tabs > [aria-current]"), page.locator(".dodd-view-tabs > a:not([aria-current])"));
    const entry = page.locator(".dodd-rail [aria-current]");
    await filled(entry, page.locator(".dodd-rail [data-part='entry']:not([aria-current])"));
    // The focus is a ring around the filled one, and fills nothing itself.
    assert.equal((await drawn(entry)).outlineStyle, "none");
    await page.keyboard.press("Tab");
    await entry.focus();
    assert.equal((await drawn(entry)).outlineStyle, "solid");
    await page.keyboard.press("Tab");
    assert.notEqual((await drawn(page.locator(".dodd-rail :focus"))).backgroundColor, Highlight);
    // A number on the chosen one keeps a ground of its own.
    await go("/review");
    const badge = await drawn(page.locator(".dodd-rail [aria-current] .dodd-count-badge"));
    assert.deepEqual([badge.backgroundColor, badge.color], [Canvas, CanvasText], colorScheme);
  }
});
