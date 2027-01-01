// Providers (/system?tab=providers) on the page kit (what every list does is spec 27), over made-up homes of its own.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { machineFile, writeHomes } from "../fixtures/homes.mjs";
import { expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectWidths, openList } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-providers-")));
const homes = writeHomes(root);
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: homes.ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes.env } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
/** A dashboard over homes of its own, of which one never answers. */
async function withHangingHome(body) {
  const own = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-providers-hang-")));
  const made = writeHomes(own);
  const dead = path.join(made.user, "dead", "claude");
  fs.mkdirSync(path.join(dead, "projects"), { recursive: true });
  fs.writeFileSync(machineFile(made.ws), made.machine([dead]));
  const here = path.dirname(fileURLToPath(import.meta.url));
  const preload = `--require ${JSON.stringify(path.resolve(here, "..", "fixtures", "hanging-home.cjs"))}`;
  const slow = await startDashboard({ app: path.resolve(here, "..", ".."), env: dashboardEnv({ home: made.ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...made.env, NODE_OPTIONS: preload, DODD_TEST_HANGING_HOME: dead } }) });
  try {
    await body(slow, own, `${dead}.log`);
  } finally {
    slow.stop();
    fs.rmSync(own, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
/** The homes of the list. Under them stand the lines of "Recently read". */
const rows = (page) => page.locator(".dodd-page .home-row");
const expectAll = (page, n) => eventually(async () => assert.equal(await rows(page).count(), n));
const recent = (page) => page.getByRole("region", { name: "Recently read" });
/** Each line: the home, its tool, what is said of it, and whether it has a time. */
const lately = (page) => recent(page).locator(".dodd-row").evaluateAll((all) => all.map((r) => [...["[data-part='title']", ".recent-tool", ".recent-said"].map((part) => r.querySelector(part).textContent), Boolean(r.querySelector("time"))]));
const url = () => `${dashboard.base}/system?tab=providers`;
const settings = (text) => fs.writeFileSync(machineFile(homes.ws), text);

/** Name, folder, sessions, last session, state. */
const HOMES = {
  "Claude Code": [
    ["Default", "~/.claude", "1,284 sessions", /^(1\d|2\d) min ago$/, "Readable"],
    ["t3/claude", "~/profiles/t3/claude", "312 sessions", "1h ago", "Readable"],
    ["ATLAS/claude", "…/shared/ATLAS/claude", "1 session", "3 days ago", "Readable"],
    ["new/claude", "~/profiles/new/claude", "0 sessions", "never", "Readable"],
    ["old/claude", "~/profiles/old/claude", "", "", "Folder missing"],
    ["locked/claude", "~/profiles/locked/claude", "", "", "Can't be read"],
  ],
  Codex: [
    ["Default", "~/.codex", "96 sessions", "5 days ago", "Readable"],
    ["NOVA/codex", "~/NOVA/codex", "", "", "Not a session folder"],
  ],
  Antigravity: [["Default", "~/.gemini", "", "", "Not used here"]],
};
const group = (page, name) => page.locator(".dodd-page [data-part='rows'] > .dodd-disclosure").filter({ has: page.getByRole("heading", { name: new RegExp(`^${name}`) }) });
const header = (page, name) => group(page, name).locator("summary");
const isOpen = (page, name) => group(page, name).evaluate((e) => e.open);
/** What the page shows: its groups, each with its header and rows. */
const shown = (page) => page.locator(".dodd-page [data-part='rows'] > .dodd-disclosure").evaluateAll((groups) => groups.map((g) => ({
  header: g.querySelector("h2").textContent,
  rows: [...g.querySelectorAll(".dodd-row")].map((r) => {
    const said = (part) => (r.querySelector(part).querySelector("time") ?? r.querySelector(part).querySelector("[aria-hidden='true']:not([data-part='glyph'])") ?? r.querySelector(part)).textContent;
    return [said("[data-part='lead']"), said("[data-part='title']"), said("[data-part='cell']:nth-child(2)"), said("[data-part='cell']:nth-child(3)"), r.querySelector(".dodd-status > [data-part='label']").textContent];
  }),
})));
const onFocus = (page) => page.evaluate(() => document.activeElement.textContent);

/** The next refresh loses its connection before the homes arrive. */
async function breakRefresh(page) {
  const lost = async (route) => {
    const response = await route.fetch();
    const text = await response.text();
    await route.fulfill({ response, body: text.split("\n").filter((line) => !line.includes('"settingsUnread"')).join("\n") });
  };
  const isRead = (u) => u.searchParams.has("_rsc") && u.searchParams.get("tab") === "providers";
  await page.route(isRead, lost);
  return () => page.unroute(isRead, lost);
}

flow("providers.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  await expectAll(page, 9);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  await page.locator(".dodd-page .dodd-status", { hasText: "Checking" }).first().waitFor({ state: "detached" }); // on a slow computer a home can miss the first view

  const groups = await shown(page);
  assert.deepEqual(groups.map((g) => g.header), ["Claude Code · 6", "Codex · 2", "Antigravity · 1"]);
  for (const { header: title, rows: found } of groups) {
    const [name, n] = title.split(" · ");
    assert.equal(found.length, Number(n), `${name}: the header counts its rows`);
    HOMES[name].forEach((home, i) => home.forEach((words, j) => (words instanceof RegExp ? assert.match(found[i][j], words) : assert.equal(found[i][j], words, `${name}, row ${i + 1}`))));
  }
  const tones = await page.locator(".dodd-page .dodd-row .dodd-status").evaluateAll((all) => all.map((e) => [e.textContent, e.dataset.kind]));
  assert.deepEqual(Object.fromEntries(tones), { Readable: "healthy", "Folder missing": "attention", "Can't be read": "attention", "Not a session folder": "attention", "Not used here": "off" });
  // One that Dodd can't use says what to do, and on a phone has no empty line for what isn't known.
  for (const [name, todo] of [["old/claude", "Nothing is there. Use the tool here once, or remove it, then add it again"], ["locked/claude", "Check the folder, then load the page again"], ["NOVA/codex", "It has no folder for sessions."]]) {
    const home = rows(page).filter({ hasText: name });
    await home.getByText(todo).waitFor();
    if (phone) assert.equal(await home.locator("[data-part='meta']").evaluate((e) => e.getClientRects().length), 0, name);
  }
  assert.equal(await rows(page).locator("a[href*='home=']").count(), 9, "each row opens its home");
  await page.getByText("Saved on this computer only. A home without the tool's session folder is listed, and nothing is read from it.").waitFor();
  assert.match(await page.locator(".topbar [data-part='heading']").textContent(), /^ProvidersHomes checked (just now|\d+ min ago)$/);
  assert.equal(await page.title(), "System · Providers · Dodd");
  assert.deepEqual(await page.locator(".canvas > .dodd-tabs a").allTextContents(), ["Jobs", "Versions and updates", "Providers", "Feedback"]);
  assert.equal(await recent(page).getByRole("link", { name: "Open Sessions" }).getAttribute("href"), "/sessions");
  // What can't be read stands first, then the homes that got sessions. These were all made just now, so each has one line.
  const lines = await lately(page);
  assert.deepEqual(lines[0], ["locked/claude", "Claude Code", "Can't be read", false]);
  assert.deepEqual(lines.slice(1).sort(), [
    ["ATLAS/claude", "Claude Code", "1 new session", true],
    ["Default", "Claude Code", "1,284 new sessions", true],
    ["Default", "Codex", "96 new sessions", true],
    ["t3/claude", "Claude Code", "312 new sessions", true],
  ]);
  assert.equal(await recent(page).locator("a[data-part='title'], button[data-part='title']").count(), 0, "a line is no link");
  // The lines begin and end where the lists above them do, under a head with room, and the mark stands on the line of the name.
  const edges = (found) => found.evaluateAll((all) => [...new Set(all.map((r) => `${Math.round(r.getBoundingClientRect().left)} ${Math.round(r.getBoundingClientRect().right)}`))]);
  assert.deepEqual(await edges(recent(page).locator(".dodd-row")), await edges(rows(page)), "the edges of the lines");
  const [head, first] = await Promise.all([".dodd-section-header", ".dodd-row >> nth=0"].map((part) => recent(page).locator(part).boundingBox()));
  assert.ok(first.y - (head.y + head.height) >= 8, `between the head and the first line: ${first.y - (head.y + head.height)} px`);
  const marks = await recent(page).locator(".dodd-row").evaluateAll((all) => all.map((r) => {
    const [mark, name] = ["lead", "title"].map((part) => r.querySelector(`[data-part='${part}']`).getBoundingClientRect());
    return mark.right <= name.left && mark.top < name.bottom && name.top < mark.bottom;
  }));
  assert.ok(marks.every(Boolean), `the mark is beside the name: ${marks}`);
  if (phone) {
    const times = await recent(page).locator(".dodd-row").evaluateAll((all) => all.map((r) => {
      const time = r.querySelector("time");
      return time ? time.getBoundingClientRect().top >= r.querySelector("[data-part='title']").getBoundingClientRect().bottom : !r.querySelector("[data-part='meta']")?.getClientRects().length;
    }));
    assert.ok(times.every(Boolean), `the time stands under the name, and a line without one has no empty line: ${times}`);
  }
  await expectAccessible(page);

  // No full path in what the server sends, for a load and for a refresh.
  for (const headers of [{}, { RSC: "1" }]) {
    const sent = await (await fetch(url(), { headers })).text();
    assert.ok(sent.includes("~/profiles/t3/claude"), "the homes are in it");
    assert.ok(!sent.includes(root) && !sent.includes("avery-lane") && !sent.includes(JSON.stringify(root).slice(1, -1)), "and no full path");
  }

  // Of these nothing is known: no count and no last session, and no mark in their place.
  const known = Object.values(HOMES).flat().map(([, , count]) => count !== "");
  assert.deepEqual(await rows(page).evaluateAll((all) => all.map((r) => [2, 3].map((n) => r.querySelector(`[data-part='cell']:nth-child(${n})`).textContent !== ""))), known.map((k) => [k, k]));

  if (!phone) {
    const columns = await rows(page).evaluateAll((all) => all.map((r) => {
      const box = (part) => r.querySelector(part).getBoundingClientRect();
      const text = (part) => { const range = document.createRange(); range.selectNodeContents(r.querySelector(`${part} [data-part='text']`) ?? r.querySelector(part)); return range.getBoundingClientRect(); };
      return [[box("[data-part='lead']").left, box("[data-part='title']").left, box(".dodd-tag").left, box(".dodd-status").right], [text("[data-part='cell']:nth-child(2)").right, text("[data-part='cell']:nth-child(3)").right]].map((part) => part.map(Math.round).join(" "));
    }));
    assert.equal(new Set(columns.map(([every]) => every)).size, 1, `the columns are in line over all groups: ${columns.join(" | ")}`);
    assert.equal(new Set(columns.filter((_, i) => known[i]).map(([, counts]) => counts)).size, 1, `and the counts and times, where there are any: ${columns.join(" | ")}`);
    // One line, or a second one with what to do.
    const heights = await rows(page).evaluateAll((all) => all.map((r) => [Math.round(r.getBoundingClientRect().height), Boolean(r.querySelector("[data-part='note']"))]));
    assert.ok(heights.every(([h, note]) => (note ? h >= 64 && h <= 70 : h >= 51 && h <= 53)), `rows of ${heights.join(" | ")}`);
    const ends = await Promise.all([rows(page).locator(".dodd-status").first(), recent(page).locator(".dodd-row time").first()].map(async (e) => {
      const box = await e.boundingBox();
      return Math.round(box.x + box.width);
    }));
    assert.equal(ends[1], ends[0], "the time of a line ends where the state of a home does");
    return;
  }
  const cards = await rows(page).evaluateAll((all, known) => all.map((r, i) => {
    const [name, folder, state, found, last] = ["[data-part='lead']", "[data-part='title']", ".dodd-status", "[data-part='cell']:nth-child(2)", "[data-part='cell']:nth-child(3)"].map((part) => r.querySelector(part).getBoundingClientRect());
    return name.top < state.bottom && state.top < name.bottom && state.left > name.right && folder.top >= Math.max(name.bottom, state.bottom)
      && (known[i] ? found.top >= folder.bottom && last.left > found.right && last.top < found.bottom : found.height === 0 && last.height === 0);
  }), known);
  assert.ok(cards.every(Boolean), `name and state, then the folder, then the count and the last session if they are known: ${cards}`);
  await expectTargets(page, { scope: "main", allow: ".dodd-row" }); // the whole row opens its home
});

flow("providers.fold", { server: "empty" }, async ({ page, go }) => {
  await go(url());
  await header(page, "Codex").click();
  await eventually(async () => assert.deepEqual([await isOpen(page, "Claude Code"), await isOpen(page, "Codex"), await isOpen(page, "Antigravity")], [true, false, true]));
  assert.equal(await group(page, "Codex").locator(".dodd-row").first().isVisible(), false);
  await header(page, "Codex").click();
  await eventually(async () => assert.equal(await isOpen(page, "Codex"), true));

  // With the keys: from header to header, and focus stays on the one that folds.
  await header(page, "Claude Code").focus();
  await page.keyboard.press("Enter");
  await eventually(async () => assert.equal(await isOpen(page, "Claude Code"), false));
  assert.equal(await onFocus(page), "Claude Code · 6");
  await page.keyboard.press("Tab");
  assert.equal(await onFocus(page), "Codex · 2");
  assert.ok(await page.evaluate(() => document.activeElement.matches(":focus-visible") && getComputedStyle(document.activeElement).outlineStyle !== "none"), "the focus is visible");
  await page.keyboard.press("Space");
  await eventually(async () => assert.equal(await isOpen(page, "Codex"), false));
  assert.equal(await onFocus(page), "Codex · 2");
  await page.keyboard.press("Tab"); // Antigravity's header
  await page.keyboard.press("Tab"); // its home
  await page.keyboard.press("Tab");
  assert.equal(await onFocus(page), "Open Sessions");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/sessions");
});

flow("providers.widths", desktop, async ({ page, go }) => {
  await go(url());
  await expectWidths(page);
});

flow("providers.settings", { server: "empty" }, async ({ page, go }) => {
  try {
    settings(homes.machine(["relative/ATLAS", path.join(homes.user, "profiles", "t3", "claude"), 7]));
    await go(url());
    const skipped = page.getByText("3 entries for further homes were skipped and are not in this list: 2 are not absolute paths, 1 repeats an earlier home. Correct the list, then retry.");
    await skipped.waitFor();
    assert.equal(await page.getByText("agentHomes").filter({ visible: true }).count(), 0, "the setting's name is in the fold");
    assert.ok(!(await page.content()).includes("relative/ATLAS"), "they are not quoted");
    await expectAll(page, 9);

    settings("agentHomes: [\n");
    await go(url());
    const unread = page.getByText("The settings of this computer can't be read. Further homes are missing from this list, and their sessions from Sessions. Correct the file, then retry.");
    await unread.waitFor();
    assert.deepEqual((await shown(page)).map((g) => g.header), ["Claude Code · 1", "Codex · 1", "Antigravity · 1"], "the default homes still show");
    await expectAccessible(page);

    // A refresh that fails keeps the rows, the folds and the time of the last check.
    await header(page, "Codex").click();
    const mended = await breakRefresh(page);
    const retry = page.locator(".dodd-alert", { has: unread }).getByRole("button", { name: "Retry" });
    await retry.focus();
    await page.keyboard.press("Enter");
    const failed = page.getByText("Homes can't be read now. These are the ones from before.");
    await failed.waitFor();
    assert.deepEqual([await rows(page).count(), await isOpen(page, "Codex")], [3, false]);
    assert.match(await page.locator(".topbar [data-part='heading']").textContent(), /Homes checked/);
    assert.match(await onFocus(page), /^Retry/, "focus stays on the button");

    await mended();
    settings(homes.machine());
    await page.keyboard.press("Enter");
    await unread.waitFor({ state: "detached" });
    await failed.waitFor({ state: "detached" });
    await expectAll(page, 9);
    assert.equal(await isOpen(page, "Codex"), false, "a refresh does not open a closed group");
    await eventually(async () => assert.equal(await onFocus(page), "Claude Code · 6", "focus goes on to the list"));
  } finally {
    settings(homes.machine());
  }
});

flow("providers.first-load-fails", desktop, async ({ page, go }) => {
  await go(`${dashboard.base}/system`);
  assert.equal(await page.locator(".dodd-tabs a[aria-current='page']").textContent(), "Jobs");
  assert.equal(await page.title(), "System · Jobs · Dodd");
  assert.equal(await page.locator(".home-row, .homes-recent").count(), 0, "Jobs has nothing of Providers");
  await page.getByRole("searchbox").first().waitFor();

  const mended = await breakRefresh(page);
  await page.locator(".dodd-tabs").getByRole("link", { name: "Providers" }).click();
  const alert = page.locator(".dodd-page").getByRole("alert").filter({ hasText: "Homes can't be read" });
  await alert.waitFor();
  assert.deepEqual([await rows(page).count(), await page.locator(".dodd-empty").count()], [0, 0]);
  await recent(page).getByRole("link", { name: "Open Sessions" }).waitFor(); // the way on is there without the homes
  const sides = async (part) => {
    const box = await part.boundingBox();
    return [Math.round(box.x), Math.round(box.x + box.width)];
  };
  assert.deepEqual(await sides(recent(page).locator(".dodd-section-header")), await sides(page.locator(".dodd-page [data-part='list']")), "and it stands at the page's edges");
  await mended();
  await page.locator(".dodd-page").getByRole("button", { name: "Retry" }).press("Enter");
  await expectAll(page, 9);
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Homes", "focus goes on to the list"));
  await eventually(async () => assert.equal(await page.title(), "System · Providers · Dodd"));
  await page.locator(".dodd-tabs").getByRole("link", { name: "Jobs" }).click();
  await page.locator(".dodd-job").first().waitFor();
});

flow("providers.hanging-home", desktop, async ({ page }) => {
  await withHangingHome(async (slow, own, asked) => {
    const address = `${slow.base}/system?tab=providers`;
    const health = async () => {
      const from = performance.now();
      const answer = await fetch(`${slow.base}/api/health`, { signal: AbortSignal.timeout(10_000) });
      await answer.arrayBuffer();
      assert.equal(answer.status, 200);
      return performance.now() - from;
    };
    // Both are built once before anything is timed.
    await (await fetch(`${slow.base}/system`)).text();
    await health();

    // The page is on its way for as long as the home has not answered, and the dashboard goes on meanwhile.
    const from = performance.now();
    let reading = true;
    const answer = await fetch(address);
    const firstByte = performance.now() - from;
    const whole = answer.text().then((text) => { reading = false; return { text, ms: performance.now() - from }; });
    const took = [];
    while (reading) {
      took.push(await health());
      await new Promise((go) => setTimeout(go, 100));
    }
    const { text, ms } = await whole;
    assert.ok(fs.existsSync(asked), "the home was asked, and hung");
    assert.ok(firstByte < 1_500, `the first byte came after ${Math.round(firstByte)} ms`);
    assert.ok(ms > 4_900 && ms < 12_000, `the page was whole after ${Math.round(ms)} ms`);
    assert.ok(took.length >= 5 && Math.max(...took) < 1_500, `/api/health answered in ${took.map(Math.round)} ms`);
    assert.ok(!text.includes(own) && !text.includes("avery-lane"), "no full path");
    console.log(`first byte ${Math.round(firstByte)} ms, whole ${Math.round(ms)} ms, ${took.length} x /api/health, slowest ${Math.round(Math.max(...took))} ms`);

    // In the browser: the title, then the other homes, and in the end the word for this one.
    const claude = HOMES["Claude Code"].map((home) => home[4]);
    const states = async () => (await shown(page))[0].rows.map((row) => row[4]);
    await page.goto(address, { waitUntil: "commit" });
    await eventually(async () => assert.deepEqual(await states(), [...claude, "Checking"], "the others are there first"));
    assert.match(await page.locator(".topbar [data-part='heading']").textContent(), /^ProvidersHomes checked/);
    await expectAccessible(page);
    await eventually(async () => assert.deepEqual(await states(), [...claude, "Can't be read"]));
    assert.deepEqual((await shown(page))[0].rows.at(-1).slice(0, 4), ["dead/claude", "~/dead/claude", "", ""]);
    await expectAll(page, 10);
    assert.equal(await page.locator(".dodd-alert").count(), 0);
  });
});

/** A home that is in no list yet, with one session that the Sessions page can show. */
function secondHome(name, word) {
  const home = path.join(homes.user, "second", name, "claude");
  const id = `c1aude00-0000-4000-8000-${Buffer.from(name).toString("hex").padEnd(12, "0").slice(0, 12)}`;
  const at = new Date().toISOString();
  const said = (role, content) => JSON.stringify({ type: role, sessionId: id, cwd: home, timestamp: at, message: { role, content } });
  fs.mkdirSync(path.join(home, "projects", "C--fixture"), { recursive: true });
  fs.writeFileSync(path.join(home, "projects", "C--fixture", `${id}.jsonl`), [said("user", `Why does the ${word} worker keep timing out on staging today`), ...[1, 2, 3, 4].map((n) => said("assistant", [{ type: "text", text: `Step ${n}` }]))].join("\n") + "\n");
  return home;
}

const panel = (page) => page.locator(".dodd-panel");
const openHome = async (page, name) => {
  await rows(page).filter({ hasText: name }).locator("a").click();
  await panel(page).getByRole("textbox", { name: "Name" }).waitFor();
};
const closePanel = async (page) => {
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
};
/** With the keys: a press by a pointer right after a button has appeared is ignored on purpose. */
const removeHome = async (page) => {
  await panel(page).getByRole("button", { name: "Remove home" }).press("Enter");
  await panel(page).getByText(/Its sessions leave the lists/).waitFor();
  await panel(page).getByRole("button", { name: "Remove home" }).last().press("Enter");
  await panel(page).waitFor({ state: "detached" });
};

flow("providers.keys", { server: "empty", ...desktop }, async ({ page, go }) => {
  await go(url());
  await expectAll(page, 9);
  const links = rows(page).locator("a");
  const onRow = (at) => eventually(async () => assert.equal(await links.nth(at).evaluate((e) => e === document.activeElement), true, `row ${at}`));
  await links.nth(0).focus();
  for (const [key, at] of [["j", 1], ["j", 2], ["k", 1]]) {
    await page.keyboard.press(key);
    await onRow(at);
  }
  // A home that is open beside the list moves along.
  await page.keyboard.press("Enter");
  await panel(page).getByRole("textbox", { name: "Name" }).waitFor();
  const shown = async (at) => eventually(async () => assert.ok(page.url().endsWith(await links.nth(at).getAttribute("href")), `${page.url()} is row ${at}`));
  await shown(1);
  await page.keyboard.press("j");
  await shown(2);
});

flow("providers.add-rename-remove", { server: "empty" }, async ({ page, phone, go }) => {
  const kind = phone ? "phone" : "wide";
  const folder = secondHome(`m${kind}`, `delta${kind}`);
  const files = () => fs.readdirSync(folder, { recursive: true }).map(String).sort();
  const before = files();
  try {
    settings(homes.machine());
    await go(url());
    await expectAll(page, 9);

    // Add: a folder that is not there is refused, and the dialog keeps what was typed.
    await page.getByRole("button", { name: "Add home" }).click();
    const dialog = page.getByRole("dialog", { name: "Add home" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Second machine");
    await dialog.getByRole("textbox", { name: "Folder" }).fill(path.join(homes.user, "nothing-here"));
    await expectAccessible(page);
    await dialog.getByRole("button", { name: "Add home" }).click();
    await dialog.getByText("There is no folder there.").waitFor();
    await dialog.getByRole("textbox", { name: "Folder" }).fill(folder);
    await dialog.getByRole("button", { name: "Add home" }).click();
    await dialog.waitFor({ state: "detached" });
    // The new home opens; on a phone its panel is the page.
    await panel(page).getByText("Sessions found").waitFor();
    assert.equal(await panel(page).getByRole("textbox", { name: "Folder" }).inputValue(), `~/second/m${kind}/claude`);
    await expectAccessible(page);
    await expectAll(page, 10);
    assert.match(await rows(page).filter({ hasText: "Second machine" }).textContent(), /1 session/);

    // Rename, and it is kept over a reload.
    await panel(page).getByRole("textbox", { name: "Name" }).fill(`Proxy ${kind}`);
    await panel(page).getByRole("button", { name: "Save" }).press("Enter");
    await eventually(async () => assert.equal(await rows(page).filter({ hasText: `Proxy ${kind}` }).count(), 1));
    await go(url());
    await eventually(async () => assert.equal(await rows(page).filter({ hasText: `Proxy ${kind}` }).count(), 1));

    // Its session is on Sessions.
    await go(`${dashboard.base}/sessions`);
    await page.getByText(`delta${kind}`, { exact: false }).first().waitFor();

    // The folder is gone: the page says so, on Providers and on Sessions, instead of leaving it out.
    fs.renameSync(folder, `${folder}.away`);
    await go(url());
    await rows(page).filter({ hasText: `Proxy ${kind}` }).getByText("Folder missing").waitFor();
    await go(`${dashboard.base}/sessions`);
    await page.getByText(/of its \d+ folders can't be read/).first().waitFor({ state: "attached" }); // in the fold of the note above the list
    fs.renameSync(`${folder}.away`, folder);

    // Remove: the entry goes, the files stay.
    await go(url());
    await openHome(page, `Proxy ${kind}`);
    await removeHome(page);
    await expectAll(page, 9);
    assert.deepEqual(files(), before, "no file of the home is touched");

    // A home whose folder is gone can be removed, too.
    await openHome(page, "old/claude");
    await panel(page).getByText("Folder missing").first().waitFor();
    await removeHome(page);
    await expectAll(page, 8);

    // The default home has no name of its own and no button to remove it.
    await openHome(page, "~/.claude");
    assert.equal(await panel(page).getByRole("textbox", { name: "Name" }).getAttribute("readonly"), "");
    assert.equal(await panel(page).getByRole("button", { name: "Remove home" }).count(), 0);
    await closePanel(page);
  } finally {
    settings(homes.machine());
  }
});
