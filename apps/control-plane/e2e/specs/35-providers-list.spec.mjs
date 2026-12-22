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
import { expectAccessible, expectCount, expectWidths, openList, rows } from "../lib/list-page.mjs";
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
const url = () => `${dashboard.base}/system?tab=providers`;
const settings = (text) => fs.writeFileSync(machineFile(homes.ws), text);

/** Name, folder, sessions, last session, state. */
const HOMES = {
  "Claude Code": [
    ["Default", "~/.claude", "1,284 sessions", /^(1\d|2\d) min ago$/, "Readable"],
    ["t3/claude", "~/profiles/t3/claude", "312 sessions", "1h ago", "Readable"],
    ["ATLAS/claude", "…/shared/ATLAS/claude", "1 session", "3 days ago", "Readable"],
    ["new/claude", "~/profiles/new/claude", "0 sessions", "never", "Readable"],
    ["old/claude", "~/profiles/old/claude", "–", "–", "Folder missing"],
    ["locked/claude", "~/profiles/locked/claude", "–", "–", "Can't be read"],
  ],
  Codex: [
    ["Default", "~/.codex", "96 sessions", "5 days ago", "Readable"],
    ["NOVA/codex", "~/NOVA/codex", "–", "–", "Not a session folder"],
  ],
  Antigravity: [["Default", "~/.gemini", "–", "–", "Not used here"]],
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
  assert.deepEqual(await expectCount(page), [9, 9]);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);

  const groups = await shown(page);
  assert.deepEqual(groups.map((g) => g.header), ["Claude Code · 6", "Codex · 2", "Antigravity · 1"]);
  for (const { header: title, rows: found } of groups) {
    const [name, n] = title.split(" · ");
    assert.equal(found.length, Number(n), `${name}: the header counts its rows`);
    HOMES[name].forEach((home, i) => home.forEach((words, j) => (words instanceof RegExp ? assert.match(found[i][j], words) : assert.equal(found[i][j], words, `${name}, row ${i + 1}`))));
  }
  const tones = await page.locator(".dodd-page .dodd-row .dodd-status").evaluateAll((all) => all.map((e) => [e.textContent, e.dataset.kind]));
  assert.deepEqual(Object.fromEntries(tones), { Readable: "healthy", "Folder missing": "attention", "Can't be read": "attention", "Not a session folder": "attention", "Not used here": "off" });
  assert.equal(await rows(page).locator("a, button").count(), 0, "a row is no link yet");
  await page.getByText("Saved on this computer only. Each home must hold the tool's session folder.").waitFor();
  assert.match(await page.locator(".topbar [data-part='heading']").textContent(), /^SystemHomes checked (just now|\d+ min ago)$/);
  assert.equal(await page.title(), "System · Providers · Dodd");
  assert.deepEqual(await page.locator(".canvas > .dodd-tabs a").allTextContents(), ["Jobs", "Dodd status", "Packs", "Providers"]);
  assert.equal(await page.getByRole("link", { name: "Open Sessions" }).getAttribute("href"), "/sessions");
  await expectAccessible(page);

  // No full path in what the server sends, for a load and for a refresh.
  for (const headers of [{}, { RSC: "1" }]) {
    const sent = await (await fetch(url(), { headers })).text();
    assert.ok(sent.includes("~/profiles/t3/claude"), "the homes are in it");
    assert.ok(!sent.includes(root) && !sent.includes("avery-lane") && !sent.includes(JSON.stringify(root).slice(1, -1)), "and no full path");
  }

  if (!phone) {
    const columns = await rows(page).evaluateAll((all) => all.map((r) => {
      const box = (part) => r.querySelector(part).getBoundingClientRect();
      const text = (part) => { const range = document.createRange(); range.selectNodeContents(r.querySelector(`${part} [data-part='text']`) ?? r.querySelector(part)); return range.getBoundingClientRect(); };
      return [box("[data-part='lead']").left, box("[data-part='title']").left, box(".dodd-tag").left, text("[data-part='cell']:nth-child(2)").right, text("[data-part='cell']:nth-child(3)").right, box(".dodd-status").right].map(Math.round).join(" ");
    }));
    assert.equal(new Set(columns).size, 1, `the columns are in line over all groups: ${columns.join(" | ")}`);
    const heights = await rows(page).evaluateAll((all) => all.map((r) => Math.round(r.getBoundingClientRect().height)));
    assert.ok(heights.every((h) => h >= 51 && h <= 53), `rows of ${heights}`);
    return;
  }
  const cards = await rows(page).evaluateAll((all) => all.map((r) => {
    const [name, folder, state, found, last] = ["[data-part='lead']", "[data-part='title']", ".dodd-status", "[data-part='cell']:nth-child(2)", "[data-part='cell']:nth-child(3)"].map((part) => r.querySelector(part).getBoundingClientRect());
    return name.top < state.bottom && state.top < name.bottom && state.left > name.right && folder.top >= Math.max(name.bottom, state.bottom) && found.top >= folder.bottom && last.left > found.right && last.top < found.bottom;
  }));
  assert.ok(cards.every(Boolean), `name and state, then the folder, then the count and the last session: ${cards}`);
  await expectTargets(page, { scope: "main" });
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
  await page.keyboard.press("Tab");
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
    const skipped = page.getByText("3 entries for further homes were skipped and are not in this list: 2 are not absolute paths, 1 repeats an earlier home.");
    await skipped.waitFor();
    assert.ok(!(await page.content()).includes("relative/ATLAS"), "they are not quoted");
    assert.deepEqual(await expectCount(page), [9, 9]);

    settings("agentHomes: [\n");
    await go(url());
    const unread = page.getByText(".dodd/machine.yaml can't be read. Further homes are missing from this list, and their sessions from Sessions. Correct the file, then retry.");
    await unread.waitFor();
    assert.deepEqual((await shown(page)).map((g) => g.header), ["Claude Code · 1", "Codex · 1", "Antigravity · 1"], "the default homes still show");
    await expectAccessible(page);

    // A refresh that fails keeps the rows, the folds and the time of the last check.
    await header(page, "Codex").click();
    const mended = await breakRefresh(page);
    const retry = page.locator(".dodd-alert", { has: unread }).getByRole("button", { name: "Retry" });
    await retry.focus();
    await page.keyboard.press("Enter");
    const failed = page.getByText("Homes could not be read again. These are the ones from before.");
    await failed.waitFor();
    assert.deepEqual([await rows(page).count(), await isOpen(page, "Codex")], [3, false]);
    assert.match(await page.locator(".topbar [data-part='heading']").textContent(), /Homes checked/);
    assert.match(await onFocus(page), /^Retry/, "focus stays on the button");

    await mended();
    settings(homes.machine());
    await page.keyboard.press("Enter");
    await unread.waitFor({ state: "detached" });
    await failed.waitFor({ state: "detached" });
    assert.deepEqual(await expectCount(page), [9, 9]);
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
  assert.equal(await page.locator(".sys .dodd-page, .homes-end").count(), 0, "Jobs is as before");
  await page.getByRole("searchbox").first().waitFor();

  const mended = await breakRefresh(page);
  await page.locator(".dodd-tabs").getByRole("link", { name: "Providers" }).click();
  const alert = page.locator(".dodd-page").getByRole("alert").filter({ hasText: "Homes could not be read" });
  await alert.waitFor();
  assert.deepEqual([await rows(page).count(), await page.locator(".dodd-empty").count()], [0, 0]);
  await mended();
  await page.locator(".dodd-page").getByRole("button", { name: "Retry" }).press("Enter");
  assert.deepEqual(await eventually(async () => { const c = await expectCount(page); assert.equal(c[1], 9); return c; }), [9, 9]);
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Homes", "focus goes on to the list"));
  await eventually(async () => assert.equal(await page.title(), "System · Providers · Dodd"));
  await page.locator(".dodd-tabs").getByRole("link", { name: "Jobs" }).click();
  await page.locator(".sys").waitFor();
});
