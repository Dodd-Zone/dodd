// The Lessons list on the page kit (what every list does is spec 27) and its open lesson, over a workspace of its own whose files change here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import * as lessons from "@dodd/lessons";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { lessonFile, stateFile, writeLesson, writeLessons } from "../fixtures/lessons.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { afterWrite, eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-lessons-list-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeLessons(ws, lessons);
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
/** A message stands above the buttons at the foot of the open lesson, so that it covers none of them. */
async function expectToastAbove(page, words) {
  const toast = page.locator(".dodd-toasts [data-part='toast']").filter({ hasText: words });
  await toast.waitFor();
  const [message, foot] = [await toast.boundingBox(), await panel(page).locator(".c-inspector-actions").boundingBox()];
  assert.ok(message.y + message.height <= foot.y, `the message ends at ${message.y + message.height}, the buttons start at ${foot.y}`);
}
const url = (query = "") => `${dashboard.base}/library/lessons${query}`;
const query = (page) => new URL(page.url()).search;
const row = (page, id) => rows(page).filter({ hasText: id });
const panel = (page) => page.locator(".c-inspector");
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
const said = async (page, id) => (await row(page, id).innerText()).replace(/\s+/g, " ");
const heads = async (page) => (await page.locator(".dodd-page details[data-variant='group'] > summary").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
const retry = (page) => page.getByRole("button", { name: "Retry" }).press("Enter");
const [CUTOFF, PRS] = ["check-bank-cutoff-times", "prefer-small-prs"];
/** Runs with these files as they are now, and puts them back: tests share the workspace. */
async function restoring(files, run) {
  const was = files.map((f) => [f, fs.readFileSync(f)]);
  try {
    await run();
  } finally {
    for (const [f, text] of was) {
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) fs.rmdirSync(f);
      fs.writeFileSync(f, text);
    }
  }
}

flow("lessons.list", { server: "empty" }, async ({ page, phone, go }) => {
  // Once before it counts: the first visit ever also draws the text again when the fonts have come, on every page, and that is the shell's.
  await openList(page, go, url());
  await page.evaluate(() => document.fonts.ready);
  await page.addInitScript(() => {
    globalThis.shift = 0;
    globalThis.moved = [];
    new PerformanceObserver((l) => { for (const e of l.getEntries()) { globalThis.shift += e.value; globalThis.moved.push(...e.sources.map((s) => `${s.node?.className ?? s.node?.nodeName} ${s.node?.dataset?.part ?? ""} ${s.node?.textContent?.slice(0, 30)} ${s.previousRect.y}+${s.previousRect.height} to ${s.currentRect.y}+${s.currentRect.height}`)); } }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [11, 11]);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}: ${await page.evaluate(() => globalThis.moved.join("; "))}`);
  assert.deepEqual(await heads(page), ["Waiting for approval · 1", "Recurring · 3", "Working · 4", "Never used · 2", "Not in use · 1"]);
  if (!phone) await eventually(async () => assert.match(await page.locator(".topbar").innerText(), /11 lessons · 139 deliveries in 14 days/));
  assert.match(await said(page, CUTOFF), /On prompt 18 deliveries 3 recurrences 2h ago Recurring$/);
  assert.match(await said(page, PRS), /Always 41 deliveries 0 recurrences 1h ago Working$/);
  assert.match(await said(page, "audit-legacy-csv-exporter"), /0 deliveries 0 recurrences Never Never used$/);
  assert.match(await said(page, "name-the-ledger"), /Waiting$/, "a new lesson is there before it is approved");
  assert.match(await said(page, "check-eu-vat-rounding"), /A change waits for approval/);
  assert.equal(await rows(page).locator("a, button").count(), 11, "one row is one link");
  assert.equal(await panel(page).count(), 0, "no lesson opens by itself");
  if (!phone) {
    const over = await rows(page).evaluateAll((all) => all.filter((r) => r.querySelector(".dodd-key").getBoundingClientRect().right > r.querySelector("[data-part='title']").getBoundingClientRect().left).length);
    assert.equal(over, 0, "a long id does not run into the title");
  }
  assert.equal(await page.getByRole("link", { name: "2 lesson candidates wait" }).getAttribute("href"), "/review?kind=candidate");
  assert.equal(await page.getByRole("link", { name: "2 changes wait for approval" }).getAttribute("href"), "/review?kind=lesson");
  await expectAccessible(page);

  const first = await links(page).first().textContent();
  if (phone) await rows(page).first().tap();
  else {
    // With the keys only: from the search to the first row and into it.
    await page.getByRole("searchbox", { name: "Search lessons" }).focus();
    for (let i = 0; i < 12 && (await focused(page)) !== first; i++) {
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body), "focus is never lost on the way");
    }
    assert.equal(await focused(page), first, "Tab reaches the first row");
    await page.keyboard.press("Enter");
  }
  await panel(page).getByText("No session gets it before you approve it.").waitFor();
  assert.equal(query(page), "?lesson=name-the-ledger");
  await eventually(async () => assert.match(await page.title(), /name-the-ledger/));
  if (!phone && (await page.evaluate(() => innerWidth)) > 1240) await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement.matches("[data-part='panel'] h2")), true, "Enter leads to the title of the lesson"));
  if (phone) {
    const box = await panel(page).boundingBox();
    assert.deepEqual([box.x, box.y, box.width, box.height], [0, 0, 390, 844], "the lesson takes the whole screen");
    await expectTargets(page, { scope: ".c-inspector" });
    await page.goBack();
  } else {
    await expectAccessible(page);
    assert.notEqual(await rows(page).first().getAttribute("data-selected"), null, "the open row is marked");
    await page.keyboard.press("Escape");
  }
  await panel(page).waitFor({ state: "detached" });
  assert.equal(page.url(), url());
  await eventually(async () => assert.equal(await focused(page), first, "focus is back on the row"));
});

flow("lessons.phone", { server: "empty", kinds: ["phone"] }, async ({ page, go }) => {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    for (const q of ["", `?lesson=${CUTOFF}`]) {
      await go(url(q));
      await expectNotClipped(page);
      await expectTargets(page, { scope: "main", allow: ".dodd-row" });
      const ids = await page.locator(".dodd-row > [data-part='key']").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height));
      assert.ok(ids.length > 0 && Math.max(...ids) < 24, `at ${width}px an id stands on two lines`);
      if (q) assert.ok((await panel(page).getByRole("link", { name: "Bank B timeout log review" }).boundingBox()).height >= 44);
      const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main, .c-inspector")].map((e) => e.scrollWidth - e.clientWidth)));
      assert.ok(wide < 1, `at ${width}px something scrolls sideways by ${wide}px`);
    }
  }
  await restoring([lessonFile(ws, PRS)], async () => {
    await go(url(`?lesson=${PRS}`));
    await afterWrite(page, dashboard.base, () => button(page, "Verified").tap());
    await expectToastAbove(page, "Verified today");
    await panel(page).getByRole("button", { name: "Back" }).tap();
    await panel(page).waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--toast-bottom")), "", "without the panel a message stands at the bottom again");
  });
  await go(url());
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByRole("combobox", { name: "Status", exact: true }).click();
  await page.getByRole("option", { name: "Never used", exact: true }).click();
  await eventually(() => assert.equal(query(page), "?status=unused"));
  assert.deepEqual(await expectCount(page), [2, 11]);
});

flow("lessons.address", desktop, async ({ page, go }) => {
  for (const [q, n] of [["?q=payout", 0], ["?q=bank", 3], ["?q=webhook+replay", 1], ["?status=recurring", 3], ["?status=waiting", 1], ["?status=inactive", 1], ["?category=topic", 1], ["?category=topic&status=recurring", 0], ["?status=nonsense", 0]]) {
    await go(url(q));
    assert.equal((await expectCount(page))[0], n, q);
  }
  await page.goto("about:blank");
  await go(url());
  await page.getByRole("combobox", { name: "Status", exact: true }).click();
  await page.getByRole("option", { name: "Working", exact: true }).click();
  await eventually(() => assert.equal(query(page), "?status=working"));
  await page.getByRole("combobox", { name: "Category", exact: true }).click();
  await page.getByRole("option", { name: "topic", exact: true }).click();
  await eventually(() => assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams), { status: "working", category: "topic" }));
  await page.reload();
  await settle(page);
  assert.deepEqual(await links(page).allTextContents(), ["Round EU VAT line items at invoice total"], "a reload shows the same");
  await page.goBack();
  await eventually(() => assert.equal(page.url(), "about:blank", "filters are no steps of Back"));

  // The tabs of the page before this one. What waited there is decided in Review.
  for (const [old, now] of [["?tab=lessons", ""], ["?tab=recurring", "?status=recurring"], ["?tab=recurring&suggested=accept", "?status=recurring"]]) {
    await go(url(old));
    await eventually(() => assert.equal(page.url(), url(now), old));
    await expectCount(page);
  }
  await go(url("?tab=queue"));
  assert.equal(new URL(page.url()).pathname, "/review");
  await rows(page).filter({ hasText: "Ask before a refund above the limit" }).waitFor();
  assert.equal(await rows(page).count(), 2, "only the candidates");
  for (const old of [url("?candidate=c2"), url("?tab=queue&candidate=c2"), `${dashboard.base}/review/candidate/c2`]) {
    await go(old);
    assert.equal(new URL(page.url()).searchParams.get("item"), "candidate:c2", old);
    await page.locator(".dodd-panel").getByRole("heading", { name: "Name the bank in every alert" }).waitFor();
  }
  // From the list, and Back.
  await go(url());
  await page.getByRole("link", { name: "2 lesson candidates wait" }).click();
  await rows(page).filter({ hasText: "Name the bank in every alert" }).waitFor();
  await page.goBack();
  await eventually(() => assert.equal(page.url(), url()));
  await go(url("?lesson=never-there"));
  await panel(page).getByText("There is no lesson with this name").waitFor();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await eventually(() => assert.equal(page.url(), url()));
  await go(url("?tab=pending"));
  await eventually(() => assert.equal(new URL(page.url()).pathname, "/review/lessons"));
});

// Everything the owner could do with a lesson on the page before this one.
flow("lessons.actions", desktop, async ({ page, go }) => {
  await restoring([lessonFile(ws, CUTOFF), lessonFile(ws, PRS), stateFile(ws, "queue.json"), stateFile(ws, "activations.json")], async () => {
    await go(url());
    await row(page, PRS).click();
    await panel(page).getByText("2026-12-01", { exact: true }).waitFor();
    await page.context().setOffline(true);
    await button(page, "Verified").press("Enter");
    await panel(page).getByText("The dashboard did not answer.").waitFor();
    await page.context().setOffline(false);
    await afterWrite(page, dashboard.base, () => button(page, "Verified").press("Enter"));
    await panel(page).getByText("2026-12-01", { exact: true }).waitFor({ state: "detached" });
    assert.match(await said(page, PRS), /Working$/, "a check changes nothing else");
    assert.ok(await button(page, "Verified").evaluate((e) => e === document.activeElement), "focus after the check");
    // Again, with the date of today: nothing on the page changes, so a word says it.
    await expectToastAbove(page, "Verified today");

    await row(page, CUTOFF).click();
    await eventually(() => assert.equal(query(page), `?lesson=${CUTOFF}`));
    await panel(page).getByText("3 recurrences", { exact: true }).waitFor();
    assert.match(await panel(page).getByRole("link", { name: "Retry payouts after bank timeout" }).getAttribute("href"), /^\/library\?item=missions%2F/);
    await button(page, "Escalate: Always").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    assert.match(await said(page, CUTOFF), /Recurring$/, "Cancel changes nothing");
    await panel(page).getByText("Proposed: Always, because it recurred 1 time after it was injected: the reminder alone is not enough.").waitFor();
    // An answer that the change waits: the page says so.
    await page.route("**/api/lessons/*", (r) => r.fulfill({ json: { approved: false, pending: true } }), { times: 1 });
    await button(page, "Escalate: Always").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Always", exact: true }).press("Enter");
    await expectToastAbove(page, "The change to Always is saved. It now waits for your approval.");
    await button(page, "Escalate: Always").click();
    await afterWrite(page, dashboard.base, () => page.getByRole("alertdialog").getByRole("button", { name: "Always", exact: true }).press("Enter"));
    await eventually(async () => assert.match(await said(page, CUTOFF), /Always 18 deliveries 0 recurrences 2h ago Working$/));
    await panel(page).getByText("3 recurrences, 0 since it was made stronger").waitFor();
    assert.equal(await button(page, "Escalate: Always").count(), 0);
    assert.ok(await page.evaluate(() => document.activeElement !== document.body), "focus after the change");

    await row(page, "check-eu-vat-rounding").click();
    await panel(page).getByRole("link", { name: "Review", exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/review" && u.searchParams.get("item") === "lesson:check-eu-vat-rounding");
    await page.locator(".dodd-panel").getByRole("heading", { name: "Round EU VAT line items at invoice total" }).waitFor();
  });
});

// The dashboard goes away right after a check: the page stays, and shows the new date once it is back.
flow("lessons.away", desktop, async ({ page, go }) => {
  await restoring([lessonFile(ws, PRS), stateFile(ws, "queue.json"), stateFile(ws, "activations.json")], async () => {
    await go(url(`?lesson=${PRS}`));
    const date = panel(page).getByText("2026-12-01", { exact: true });
    await date.waitFor();
    await page.evaluate(() => { globalThis.same = true; });
    await page.route("**/*", (r) => (r.request().method() === "POST" ? r.continue() : r.abort()));
    await button(page, "Verified").press("Enter");
    await expectToastAbove(page, "Verified today");
    await page.waitForTimeout(1000); // Next would have left the page by then
    assert.deepEqual([await page.evaluate(() => globalThis.same).catch(() => false), await date.count()], [true, 1]);
    await page.unroute("**/*");
    await date.waitFor({ state: "detached", timeout: 15_000 });
    assert.equal(await page.evaluate(() => globalThis.same), true);
  });
});

// What can't be read is named and is no 0, the rest stays; paused lessons are listed, and an empty list is empty.
flow("lessons.unreadable", desktop, async ({ page, go }) => {
  const folder = path.join(ws, "content", "vault", "lessons");
  const [log, queue, approvals] = ["fired.jsonl", "queue.json", "activations.json"].map((name) => stateFile(ws, name));
  const text = async () => (await page.locator("main").innerText()).replace(/\s+/g, " ");
  try {
    await restoring([lessonFile(ws, PRS), lessonFile(ws, "name-the-ledger"), log, queue, approvals], async () => {
      writeLesson(ws, "no-summary", "No summary", { summary: "" });
      fs.writeFileSync(lessonFile(ws, PRS), "---\ntitle: a: b\n---\n");
      await go(url());
      await page.getByText("1 lesson can't be read: no-summary").waitFor();
      assert.match(await said(page, PRS), /Its file has a problem .*Working$/, "sessions still get the approved version");
      await row(page, PRS).click();
      await panel(page).getByText(/^Its file has a problem: /).waitFor();
      assert.equal(await button(page, "Verified").count(), 0, "no press that can't work");
      await page.keyboard.press("Escape");
      await panel(page).waitFor({ state: "detached" });
      await page.getByText("Details").click();
      await page.getByText("content/vault/lessons/no-summary/README.md is not a valid lesson").waitFor();
      await expectAccessible(page);
      // Now the whole folder: the lessons from before stay, and the next read after the repair is right again.
      fs.renameSync(folder, path.join(root, "away"));
      fs.writeFileSync(folder, "");
      await retry(page);
      await page.getByText("Lessons can't be read now. These are the ones from before.").waitFor();
      assert.deepEqual(await expectCount(page), [11, 11]);
      fs.rmSync(folder);
      fs.renameSync(path.join(root, "away"), folder);
      fs.rmSync(path.dirname(lessonFile(ws, "no-summary")), { recursive: true });
      await retry(page);
      await eventually(async () => assert.equal(await page.getByText("can't be read").count(), 0));

      // A folder in place of a lesson's file: an approved one stays, a new one is named, and neither was removed.
      for (const id of [PRS, "name-the-ledger"]) {
        fs.rmSync(lessonFile(ws, id));
        fs.mkdirSync(lessonFile(ws, id));
      }
      await go(url("?lesson=name-the-ledger"));
      await page.getByText(/^2 lessons can't be read: /).waitFor();
      await panel(page).getByText("This lesson can't be read. See the message above the list.").waitFor();
      assert.match(await said(page, PRS), /Its file can't be read .*Working$/);
      assert.deepEqual(await expectCount(page), [10, 10]);

      fs.rmdirSync(lessonFile(ws, "name-the-ledger"));
      writeLesson(ws, "name-the-ledger", "Name the ledger in every correction");
      fs.rmdirSync(lessonFile(ws, PRS));
      fs.writeFileSync(lessonFile(ws, PRS), "---\ntitle: a: b\n---\n");
      fs.rmSync(log);
      fs.mkdirSync(log);
      fs.writeFileSync(queue, "{");
      await go(url());
      await page.getByText("Some of this page can't be read: Deliveries, Candidates and recurrences").waitFor();
      assert.match(await said(page, CUTOFF), /– deliveries – recurrences – .*Unknown$/);
      assert.deepEqual(await expectCount(page), [11, 11]);
      assert.ok(!/ in 14 days/.test(await page.locator(".topbar").innerText()), "no sum of what is not known");
      assert.equal(await page.getByRole("link", { name: /lesson candidate/ }).count(), 0, "how many wait is not known, and the message above says so");
      assert.ok(!(await text()).includes(root), "no path of this computer");

      fs.writeFileSync(approvals, "{");
      await go(url());
      await page.getByText("Lessons are paused: the approvals on this machine can't be read").waitFor();
      fs.rmSync(approvals);
      await go(url());
      await page.getByText("Lessons are paused: no session gets one until you approve them").waitFor();
      await page.getByText(`can't be read: Deliveries, Candidates and recurrences, ${PRS}`).waitFor();
      assert.deepEqual(await heads(page), ["Waiting for approval · 10"], "all but the one whose file is not valid now");
      await expectAccessible(page);
      await page.locator(".dodd-page .dodd-alert").getByRole("link", { name: "Review" }).click();
      await page.waitForURL((u) => u.pathname === "/review/lessons");
    });
    fs.renameSync(folder, path.join(root, "away"));
    fs.writeFileSync(folder, "");
    await go(url());
    await page.getByText("Lessons can't be read", { exact: true }).waitFor();
    assert.equal(await page.getByText("No lessons yet").count(), 0);
    // Approved lessons whose files are gone stay until the owner approves that; without an approval there are none.
    fs.rmSync(folder);
    await retry(page);
    await eventually(async () => assert.match(await said(page, CUTOFF), /Its removal waits for approval/));
    await restoring([approvals], async () => {
      fs.rmSync(approvals);
      await go(url());
      await page.getByText("No lessons yet. A candidate becomes one when you accept it.").waitFor();
      assert.equal(await page.getByText("Lessons are paused").count(), 0);
    });
  } finally {
    fs.rmSync(path.join(folder, "no-summary"), { recursive: true, force: true });
    if (fs.existsSync(path.join(root, "away"))) {
      fs.rmSync(folder, { recursive: true, force: true });
      fs.renameSync(path.join(root, "away"), folder);
    }
  }
});

flow("lessons.widths", desktop, async ({ page, go }) => {
  await go(url());
  await expectWidths(page);
  await go(url(`?lesson=${CUTOFF}`));
  for (const width of [1280, 1440, 1920, 2560]) {
    await page.setViewportSize({ width, height: 1080 });
    await expectNotClipped(page);
    const box = await page.evaluate(() => {
      const [list, side] = ["list", "panel"].map((part) => document.querySelector(`.dodd-page > [data-part='${part}']`).getBoundingClientRect());
      const main = document.querySelector("main").getBoundingClientRect();
      return { apart: side.left - list.right, end: innerWidth - side.right, top: side.top - main.top, bottom: innerHeight - side.bottom, over: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(box.apart >= 0 && Math.abs(box.end) < 1 && Math.abs(box.top) < 2 && Math.abs(box.bottom) < 2 && box.over < 1, `at ${width}px: ${JSON.stringify(box)}`);
  }
});
