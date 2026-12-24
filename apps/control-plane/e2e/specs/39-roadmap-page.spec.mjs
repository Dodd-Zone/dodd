// The page of one roadmap (frame 0055), over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { LONG, put, SLUG, streamFile, writeRoadmapPage } from "../fixtures/roadmap-page.mjs";
import { expectDetailPattern, expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { LARGE } from "../lib/device.mjs";
import { expectAccessible, focused } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { panel, scrolled, settled, watchWrites } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-roadmap-page-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeRoadmapPage(ws);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const url = (slug = SLUG, rest = "") => `${dashboard.base}/roadmaps/${slug}${rest}`;
const rows = (page) => page.locator(".rp-stream .dodd-row");
const titles = (page) => page.locator(".rp-stream a[data-part='title']");
const row = (page, name) => rows(page).filter({ hasText: name });
const said = async (locator) => (await locator.innerText()).replace(/\s+/g, " ");
const region = (page, name) => page.getByRole("region", { name, exact: true });
const fold = (page, name) => region(page, name).locator("details").first();
const isOpen = (page, name) => fold(page, name).evaluate((d) => d.open);
const toggle = (page, name) => fold(page, name).locator("summary").first().click();
const search = (page) => page.getByRole("searchbox", { name: "Search steps" });
const cards = (page) => page.getByRole("navigation", { name: "Streams" });
const shows = (locator, text) => eventually(async () => assert.match(await said(locator), text));

flow("roadmap.page", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    globalThis.moved = [];
    const box = (r) => [r.x, r.y, r.width, r.height].map(Math.round).join(",");
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        globalThis.shift += e.value;
        for (const s of e.sources) globalThis.moved.push(`${e.value.toFixed(3)} at ${Math.round(e.startTime)}ms: ${s.node?.parentElement?.className ?? ""} > ${s.node?.className ?? s.node?.nodeName} ${box(s.previousRect)} to ${box(s.currentRect)}`);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  const writes = watchWrites(page);
  await go(url());
  await shows(row(page, "Choose the retry limit"), /Decide in Review/);
  const [shift, moved] = await page.evaluate(() => [globalThis.shift, globalThis.moved]);
  assert.ok(shift < 0.05, `layout shift ${shift} on the first load:\n${moved.join("\n")}`);
  assert.deepEqual(writes(), [], "opening the page writes nothing");

  // The numbers of the header, the cards, the folds and the toolbar are one set of numbers. The dropped step is in none.
  await shows(page.locator("main"), /45% done/);
  await shows(page.locator("main"), /Drifting: 1 step\b/);
  for (const [name, figure] of [["Payouts", "1 of 5"], ["Ledger", "2 of 2"], ["Refunds", "2 of 4"]]) {
    await shows(cards(page).getByRole("link", { name }), new RegExp(figure));
    await shows(fold(page, name).locator("summary").first(), new RegExp(figure));
  }
  await shows(page.locator(".rp-total"), /3 streams · 6 open steps/);
  assert.equal(await rows(page).count(), 6, "as many rows as open steps");
  assert.deepEqual(await Promise.all(["Payouts", "Ledger", "Refunds"].map((n) => isOpen(page, n))), [true, false, true], "a finished stream is folded");
  assert.equal(await page.getByRole("heading", { name: "Phase 1 · Retries" }).count(), 1);
  assert.equal(await page.getByRole("heading", { name: /Rollout/ }).count(), 0, "a phase with no open step is not drawn");

  await shows(row(page, "Retry failed payouts"), /ATLAS-1.*PR #412 open, as of .*ago/);
  await shows(row(page, "Alert on stuck payouts"), /[34] days late/);
  await shows(row(page, "Export for the bank"), /Its file can't be read/);
  assert.match(await row(page, "Choose the retry limit").getByRole("link", { name: "Decide in Review" }).getAttribute("href"), /^\/review\?item=question/);
  assert.equal(await row(page, "Agree the time limit").locator("a[data-part='title']").count(), 0, "a step without a task is no link");
  assert.equal(await region(page, "Payouts").getByRole("link", { name: "Payouts reliability" }).getAttribute("href"), "/missions?mission=2026-12-01-payouts");

  // The arrow at the end of a step stands level with the step's name.
  if (!phone) {
    const middle = (part) => row(page, "Write the refund rules").locator(part).evaluate((el) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
    assert.ok(Math.abs((await middle(".rp-open .dodd-icon")) - (await middle("a[data-part='title']"))) < 1.5, "the arrow is level with the title");
  }
  await expectAccessible(page);
  await expectNotClipped(page, { scope: "main" });
  if (phone) await expectTargets(page, { scope: ".dodd-roadmap", allow: ".dodd-row a[data-part=title]" }); // the title's link covers its whole row
  // What drift means shows on a hover; a press or a tap leads to the step, which the open steps don't have: its stream, its row.
  const drift = page.getByRole("button", { name: /^Drifting/ });
  if (!phone) {
    await drift.hover();
    await page.locator(".dodd-roadmap .dodd-tip").filter({ hasText: "says something else" }).waitFor();
  }
  await (phone ? drift.tap() : drift.click());
  await focused(page, row(page, "Send the refund notice").locator("a[data-part='title']"));
  assert.match(page.url(), /status=all/);
  assert.equal(await row(page, "Send the refund notice").isVisible(), true);
  await shows(row(page, "Send the refund notice"), /but task T-0006 is still/);
  // Also into a stream that was folded, and past a search that hides it.
  await toggle(page, "Refunds");
  await (phone ? drift.tap() : drift.click());
  await focused(page, row(page, "Send the refund notice").locator("a[data-part='title']"));
  assert.equal(await isOpen(page, "Refunds"), true);
  await search(page).fill("payouts");
  await (phone ? drift.tap() : drift.click());
  await focused(page, row(page, "Send the refund notice").locator("a[data-part='title']"));
  assert.equal(await search(page).inputValue(), "");

  // The browser's tab says the title, and the one of a task while it is open.
  const tab = (title) => eventually(async () => assert.equal(await page.title(), `${title} · Work · Roadmaps · Dodd`));
  await tab("Payments 2027");
  await go(url(SLUG, "?task=T-0001"));
  await tab("Retry failed payouts · Payments 2027");

  await go(url(SLUG, "?status=all"));
  assert.equal(await rows(page).count(), 12);
  assert.equal(await row(page, "Old dashboard").count(), 1);
  await go(url(SLUG, "?status=done"));
  assert.equal(await rows(page).count(), 5);
});

flow("roadmap.task", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url());
  await expectDetailPattern(page, {
    param: "task", phone, detail: ".dodd-panel",
    // On a phone the task is the page between the bars of the app, not a dialog that fills the screen.
    checks: ["focus", "url", "escape", "escape-url", "back", ...(phone ? [] : ["viewport"])],
    open: () => titles(page).filter({ hasText: "Retry failed payouts" }).click(),
    reset: () => go(url()),
  });
});

// Beside the steps from 1241 px on, as in every list; over them in a narrower window.
flow("roadmap.beside", desktop, async ({ page, go }) => {
  await go(url());
  const ready = () => page.locator('.dodd-panel[data-state="ready"]').waitFor();
  const step = (name) => titles(page).filter({ hasText: name });
  await step("Write the refund rules").scrollIntoViewIfNeeded();
  const at = await scrolled(page);
  await step("Write the refund rules").click();
  await ready();
  await settled(page);
  const box = (locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; });
  const [task, open, bar] = [await box(panel(page)), await box(row(page, "Write the refund rules")), await box(page.locator(".dodd-roadmap .dodd-toolbar").first())];
  assert.ok(open.right <= task.left + 1 && bar.right <= task.left + 1, "the steps and the filters end where the task begins");
  assert.ok(open.top >= bar.bottom - 1 && open.bottom <= 901, "its step is in view, and not under the filters");
  assert.equal(await panel(page).getAttribute("aria-modal"), null);
  const ground = (name) => row(page, name).evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(await ground("Write the refund rules"), await ground("Choose the retry limit"), "the open step is marked");
  await expectNotClipped(page, { scope: "main" });
  await expectAccessible(page);

  // The page stays usable: another step takes the task's place, and the search finds.
  await step("Retry failed payouts").click();
  await eventually(async () => assert.equal(new URL(page.url()).searchParams.get("task"), "T-0001"));
  await search(page).fill("refund rules");
  await eventually(async () => assert.equal(await rows(page).count(), 1));
  assert.equal(new URL(page.url()).searchParams.get("task"), "T-0001", "the task stays open");
  await search(page).fill("");
  await eventually(async () => assert.equal(await rows(page).count(), 6));

  // From the page around it, as after a press beside a step, Escape closes it and the focus is on its step.
  await step("Retry failed payouts").click();
  await ready();
  await settled(page);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focused(page), "Retry failed payouts"));

  // A stream's card leads to its stream at once and only once: closing a task that is opened after it leads back to that one's step.
  await step("Retry failed payouts").click();
  await ready();
  await settled(page);
  await cards(page).getByRole("link", { name: /Refunds/ }).click();
  await eventually(async () => assert.ok(await fold(page, "Refunds").evaluate((d) => d.querySelector("summary") === document.activeElement)));
  assert.equal(await panel(page).count(), 1, "the task stays open");
  await step("Retry failed payouts").scrollIntoViewIfNeeded();
  await step("Retry failed payouts").click();
  await settled(page);
  await step("Choose the retry limit").click();
  await ready();
  await settled(page);
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  assert.equal(await focused(page), "Choose the retry limit");
  assert.ok(await row(page, "Choose the retry limit").evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), "and it is in view");

  // A link in the roadmap's own text, which the browser follows by itself, leads to its stream, too.
  await step("Retry failed payouts").click();
  await ready();
  await settled(page);
  await page.evaluate(() => { location.hash = "stream-refunds"; });
  await eventually(async () => assert.ok(await fold(page, "Refunds").evaluate((d) => d.querySelector("summary") === document.activeElement)));
  assert.equal(new URL(page.url()).searchParams.get("task"), "T-0001", "the task stays open");

  // Opened and closed without scrolling: the page is where it was.
  await go(url());
  await step("Write the refund rules").scrollIntoViewIfNeeded();
  await step("Write the refund rules").click();
  await ready();
  await settled(page);
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focused(page), "Write the refund rules"));
  assert.deepEqual(await scrolled(page), at);

  // With room for one only, it lies over the page as before.
  await page.setViewportSize({ width: 1100, height: 900 });
  await step("Retry failed payouts").click();
  await ready();
  await settled(page);
  assert.equal(await panel(page).getAttribute("aria-modal"), "true");
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focused(page), "Retry failed payouts"));
});

flow("roadmap.panel-link", { server: "empty" }, async ({ page, phone, go }) => {
  // One task behind two steps, the second in a stream of its own that is finished.
  const file = `content/roadmaps/${SLUG}/streams/yearly.yaml`;
  put(ws, file, 'stream: yearly\ntitle: Yearly\nphases:\n  - id: "1"\n    title: Work\n    items:\n      - { step: "1.1", title: First attempt, task: T-0001, status: done, note: "Proof: it was run" }\n');
  const read = () => page.locator('.dodd-panel[data-state="ready"]').waitFor();
  try {
    // Closing gives focus back to the row that was pressed, not to the first one of that task.
    await go(url(SLUG, "?status=all"));
    await titles(page).filter({ hasText: "First attempt" }).click();
    await read();
    await settled(page);
    await page.keyboard.press("Escape");
    await panel(page).waitFor({ state: "detached" });
    await eventually(async () => assert.equal(await focused(page), "First attempt"));

    // Then the other row of the same task, after another task. On a phone the task is the page, and one Back leads to the steps.
    await titles(page).filter({ hasText: "Write the refund rules" }).click();
    await read();
    if (phone) {
      await page.goBack();
      await panel(page).waitFor({ state: "detached" });
      await titles(page).filter({ hasText: "First attempt" }).click();
      await read();
      await settled(page);
      await page.goBack();
      await panel(page).waitFor({ state: "detached" });
      await eventually(async () => assert.equal(await focused(page), "First attempt"));
      assert.ok(await row(page, "First attempt").evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    } else {
      // Beside the open task: the pressed row stays in view, and the keys go past it.
      await titles(page).filter({ hasText: "First attempt" }).click();
      await eventually(async () => assert.equal(new URL(page.url()).searchParams.get("task"), "T-0001"));
      await settled(page);
      assert.ok(await row(page, "First attempt").evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
      await page.keyboard.press("k");
      await eventually(async () => assert.notEqual(new URL(page.url()).searchParams.get("task"), "T-0001"));
      await settled(page);
      await page.keyboard.press("j");
      await eventually(async () => assert.equal(await focused(page), "First attempt"));
      await settled(page);
      assert.equal(await focused(page), "First attempt");

      // There and back faster than the page draws: the task of the row with the focus is open.
      await page.evaluate(() => { for (const key of ["k", "j"]) document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
      await page.waitForTimeout(300);
      await settled(page);
      assert.equal(new URL(page.url()).searchParams.get("task"), "T-0001");
      assert.equal(await focused(page), "First attempt");
    }

    // The panel's link to the other step opens its folded stream, also from a filter that hides it.
    await go(url());
    await titles(page).filter({ hasText: "Retry failed payouts" }).click();
    await read();
    await settled(page);
    await panel(page).getByRole("link", { name: /^First attempt/ }).click();
    await panel(page).waitFor({ state: "detached" });
    await eventually(async () => assert.ok(await fold(page, "Yearly").evaluate((d) => d.open && d.querySelector("summary") === document.activeElement)));
  } finally {
    fs.rmSync(path.join(ws, file));
  }
});

flow("roadmap.card-task", { server: "empty" }, async ({ page, go }) => {
  // A stream's card is pressed, then a step: closing its task gives the focus back to the row, and the page stays where it was.
  // The same after a link from elsewhere, whose section stays in the address.
  for (const [hash, follow] of [["", () => cards(page).getByRole("link", { name: /Refunds/ }).click()], ["#stream-refunds", () => {}]]) {
    await go(url(SLUG, `?status=all${hash}`));
    await follow();
    await eventually(async () => assert.ok(await fold(page, "Refunds").evaluate((d) => d.querySelector("summary") === document.activeElement)));
    const step = titles(page).filter({ hasText: "Write the refund rules" });
    await step.scrollIntoViewIfNeeded();
    const at = await scrolled(page);
    for (const close of [() => page.keyboard.press("Escape"), () => page.goBack()]) {
      await step.click();
      await page.locator('.dodd-panel[data-state="ready"]').waitFor();
      await settled(page);
      await close();
      await panel(page).waitFor({ state: "detached" });
      await eventually(async () => assert.equal(await focused(page), "Write the refund rules"));
      await page.waitForTimeout(300);
      assert.equal(await focused(page), "Write the refund rules", "the link is not followed again");
      assert.deepEqual(await scrolled(page), at, "the page stays where it was");
      assert.equal(new URL(page.url()).hash, hash, "the address keeps the section it was asked for");
    }
  }
});

flow("roadmap.keys", desktop, async ({ page, go }) => {
  await go(url());
  await titles(page).first().waitFor();
  const names = await titles(page).allTextContents();
  assert.ok(names.includes("Retry failed payouts") && names.includes("Write the refund rules"), "rows of two streams");
  for (const name of names) {
    await page.keyboard.press("j");
    assert.equal(await focused(page), name);
  }
  await page.keyboard.press("k");
  assert.equal(await focused(page), names.at(-2));
  await page.keyboard.press("Enter");
  await eventually(async () => assert.ok(new URL(page.url()).searchParams.has("task")));
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await eventually(async () => assert.equal(await focused(page), names.at(-2), "the focus is back on the row"));
  assert.equal(new URL(page.url()).searchParams.has("task"), false);
});

flow("roadmap.links", { server: "empty" }, async ({ page, go }) => {
  // A link to a phase of a finished stream: the stream is drawn, opened and has the focus.
  await go(url(SLUG, "#phase-ledger-1"));
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.id), "phase-ledger-1"));
  assert.equal(await isOpen(page, "Ledger"), true);
  assert.equal(new URL(page.url()).searchParams.get("status"), "all");

  await go(url());
  await cards(page).getByRole("link", { name: "Ledger" }).click();
  await eventually(async () => assert.equal(await isOpen(page, "Ledger"), true));
  await eventually(async () => assert.match(await focused(page), /Ledger/));
  await shows(region(page, "Ledger"), /Every step is done\./);
});

// A stream and a phase that have no step yet: a link to them opens the stream under every filter, and the page comes to rest.
flow("roadmap.empty-target", { server: "empty" }, async ({ page, go }) => {
  const file = path.join(ws, "content", "roadmaps", SLUG, "streams", "planned.yaml");
  put(ws, `content/roadmaps/${SLUG}/streams/planned.yaml`, 'stream: planned\ntitle: Planned\nphases:\n  - id: "1"\n    title: Later\n    items: []\n');
  try {
    for (const status of ["all", "done"]) {
      await go(url(SLUG, `?status=${status}`));
      await cards(page).getByRole("link", { name: "Planned" }).click();
      await eventually(async () => assert.equal(await isOpen(page, "Planned"), true));
      await eventually(async () => assert.match(await focused(page), /Planned/));
    }
    await go(url(SLUG, "#phase-planned-1"));
    await eventually(async () => assert.equal(await isOpen(page, "Planned"), true));
    await search(page).fill("atlas-2");
    await eventually(async () => assert.equal(await rows(page).count(), 1));
    assert.equal(await search(page).inputValue(), "atlas-2");
  } finally {
    fs.rmSync(file);
  }
});

// What waits is said after the page: no row moves when it arrives, also where a row is a card.
flow("roadmap.late-ties", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  const tie = { waiting: [{ id: "question:Q-late", kind: "question", title: "Which one?", href: "/review?item=question%3AQ-late", since: null, askedBy: null }], working: [] };
  let answer;
  const held = new Promise((done) => { answer = done; });
  const steps = Object.fromEntries(["payouts:1.1", "payouts:1.2", "payouts:1.3"].map((step) => [`${SLUG}/${step}`, tie]));
  await page.route("**/api/ties**", async (route) => {
    await held;
    await route.fulfill({ json: { projects: {}, missions: {}, steps, partial: false, unread: [] } });
  });
  await go(url());
  await row(page, "Write the refund rules").waitFor();
  const tops = () => rows(page).evaluateAll((all) => all.map((r) => Math.round(r.getBoundingClientRect().top + window.scrollY)));
  const before = await tops();
  answer();
  await eventually(async () => assert.equal(await page.getByRole("link", { name: "Decide in Review" }).count(), 3));
  assert.deepEqual(await tops(), before, "no row moves under a thumb");
  await expectTargets(page, { scope: ".dodd-roadmap", allow: ".dodd-row a[data-part=title]" });
});

flow("roadmap.filter", desktop, async ({ page, go }) => {
  await go(url());
  await search(page).fill("zzzz");
  await page.getByText("No steps match these filters").waitFor();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await eventually(async () => assert.equal(await rows(page).count(), 6));
  await search(page).fill("atlas-2");
  await eventually(async () => assert.equal(await rows(page).count(), 1));
  await eventually(async () => assert.equal(new URL(page.url()).search, "?q=atlas-2"));
});

flow("roadmap.live", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  const follows = page.waitForResponse((r) => r.url().endsWith("/api/roadmaps/events"));
  await go(url());
  await follows;
  const file = streamFile(ws, SLUG, "payouts");
  const before = fs.readFileSync(file, "utf8");
  try {
    await search(page).fill("a");
    await eventually(async () => assert.equal(new URL(page.url()).searchParams.get("q"), "a"));
    await toggle(page, "Refunds");
    assert.equal(await isOpen(page, "Refunds"), false);
    const at = [await focused(page), await scrolled(page)];
    fs.writeFileSync(file, before.replace("Retry failed payouts", "Retry all failed payouts"));
    await row(page, "Retry all failed payouts").waitFor();
    assert.deepEqual([await focused(page), await scrolled(page)], at, "focus and scroll stay");
    assert.equal(await isOpen(page, "Refunds"), false, "the fold stays");
    assert.equal(await search(page).inputValue(), "a");

    await titles(page).filter({ hasText: "Retry all failed payouts" }).click();
    await eventually(async () => assert.equal(new URL(page.url()).searchParams.get("task"), "T-0001"));
    fs.writeFileSync(file, before.replace("Retry failed payouts", "Retry every failed payout"));
    await row(page, "Retry every failed payout").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("task"), "T-0001", "the open task stays");
  } finally {
    fs.writeFileSync(file, before);
  }
});

flow("roadmap.absent", { server: "empty" }, async ({ page, go }) => {
  const res = await go(url("no-such-plan"));
  assert.equal(res.status(), 404);
  await page.getByText("No roadmap called “no-such-plan”").waitFor();
  assert.equal(await page.getByRole("link", { name: "All roadmaps" }).getAttribute("href"), "/roadmaps");
});

flow("roadmap.from-list", desktop, async ({ page, go }) => {
  await go(`${dashboard.base}/roadmaps`);
  await page.getByRole("link", { name: "Payments 2027" }).press("Enter");
  await shows(page.locator("main"), /45% done/);
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.id), "main-content", "the focus starts at the page"));
  // Also the roadmap that was loaded first, opened again from the list.
  await go(url());
  await shows(page.locator("main"), /45% done/);
  await page.evaluate(() => window.next.router.push("/roadmaps"));
  await page.getByRole("link", { name: "Payments 2027" }).press("Enter");
  await shows(page.locator("main"), /45% done/);
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.id), "main-content", "and there again"));
});

flow("roadmap.damaged", desktop, async ({ page, go }) => {
  await go(url("damaged-2027"));
  await row(page, "Still here").waitFor();
  await shows(page.locator(".rp-streams"), /bad can't be read\. Correct its file/i);
  await shows(cards(page), /Can't be read/);
  assert.equal((await page.locator("main").innerText()).includes(root), false, "no path of this computer");
  await go(url("single-2027"));
  await row(page, "The one step").waitFor();
  assert.equal(await cards(page).count(), 0, "one stream: no cards");

  // Corrected on disk, the stream comes back.
  put(ws, "content/roadmaps/damaged-2027/streams/bad.yaml", "stream: bad\ntitle: Bad no more\nphases: []\n");
  await go(url("damaged-2027"));
  await shows(region(page, "Bad no more"), /0 of 0/);
  await toggle(page, "Bad no more");
  await shows(region(page, "Bad no more"), /No steps yet\./);
});

flow("roadmap.big", { server: "empty" }, async ({ page, go }) => {
  await go(url("big-2027"));
  const loaded = await page.evaluate(() => performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd);
  assert.ok(loaded < 5000, `30 streams and 400 steps took ${Math.round(loaded)}ms`);
  assert.equal(await rows(page).count(), 400);
  await row(page, LONG).waitFor();
  await expectNotClipped(page, { scope: "main" });
});

// The reason of a failed refresh makes the header taller, but under the facts: they stay where they are, right under the title.
flow("roadmap.refresh-fails", desktop, async ({ page, go }) => {
  await go(url(SLUG));
  const gap = () => page.locator(".dodd-record-header").first().evaluate((e) => e.querySelector("[data-part='facts']").getBoundingClientRect().top - e.querySelector("[data-part='title']").getBoundingClientRect().bottom);
  const before = await gap();
  await page.route("**/api/roadmaps/pr-status", (route) => route.fulfill({ json: { error: "gh is not signed in on this computer, so the states of the pull requests can't be read" } }));
  await page.getByRole("button", { name: "Refresh pull request states" }).press("Enter");
  await page.locator(".rp-refresh").getByRole("alert").waitFor();
  assert.ok(Math.abs((await gap()) - before) < 2, `${await gap()}px under the title, ${before}px before`);
});

flow("roadmap.widths", desktop, async ({ page, go }) => {
  await go(url(SLUG, "?status=all"));
  const fits = async (what) => {
    await expectNotClipped(page, { scope: "main" });
    const over = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container")].map((e) => e.scrollWidth - e.clientWidth)));
    assert.ok(over < 1, `${what}: ${over}px sideways`);
  };
  for (const width of [360, 390, 1280, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1080 });
    await fits(`at ${width}px`);
    // The words of the link to Review lie over nothing: its box is higher than its line, the words stay on the line.
    const over = await row(page, "Choose the retry limit").evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el.querySelector("a[data-part='fact']"));
      const a = words.getBoundingClientRect(), b = el.querySelector(".dodd-key").getBoundingClientRect();
      return a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
    });
    assert.equal(over, false, `at ${width}px "Decide in Review" lies over the key`);
  }
  await page.addStyleTag({ content: LARGE });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1080 });
    await fits(`at ${width}px with text of twice the size`);
  }
});
