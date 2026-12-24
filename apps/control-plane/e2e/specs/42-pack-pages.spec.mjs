// The pages that packs bring (/packs/<pack>/<page>, frame 0065), over a workspace of its own with made-up packs. What the document of a pack
// may do is the point here: it runs nothing, asks no address and sends nothing, and it is as high as what is in it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { damageSnapshot, DIGEST, writePackPages, writeSnapshot } from "../fixtures/pack-pages.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, focused } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { heading, panel } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-pages-")));
const ws = path.join(root, "ws");
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writePackPages(ws);
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0" } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (page) => `${dashboard.base}/packs/${page}`;
const frame = (page) => page.locator(".dodd-document-frame iframe");
const inside = (page) => page.frameLocator(".dodd-document-frame iframe");
const button = (page, name) => page.getByRole("button", { name, exact: true });
/** Every request that is no reading of the dashboard fails the test. `other`: a website whose requests the test counts itself. */
async function onlyReads(page, other = null) {
  const wrong = [];
  page.on("request", (r) => { if (other && r.method() === "GET" && r.url().startsWith(`${other}/`)) return; if (!["GET", "HEAD"].includes(r.method()) || (/^https?:/.test(r.url()) && new URL(r.url()).origin !== dashboard.base)) wrong.push(`${r.method()} ${r.url()}`); });
  return wrong;
}
/** The height of the frame, and whether anything in it is left over. */
const fits = (page) => frame(page).evaluate((f) => { const e = f.contentDocument.documentElement; return { height: Math.round(f.getBoundingClientRect().height), over: e.scrollHeight - e.clientHeight }; });
const settledAt = (page, says) => eventually(async () => { const at = await fits(page); assert.ok(says(at), JSON.stringify(at)); return at; });

flow("packs.page", { server: "empty" }, async ({ page, phone, go }) => {
  const wrong = await onlyReads(page);
  await go(url("fx-mail/today"));
  await inside(page).getByRole("heading", { name: "Three letters since yesterday" }).waitFor();
  assert.equal(await page.title(), "Mail today · Mail · System · Dodd");
  if (!phone) {
    const trail = page.locator(".topbar").getByRole("navigation");
    assert.deepEqual(await trail.getByRole("link").evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute("href")])), [["System", "/system"], ["Mail", "/system?tab=versions&pack=fx-mail"]]);
  }
  await page.getByText("What arrived since yesterday, and what asks for an answer.").waitFor();
  const tabs = page.getByRole("navigation", { name: "Mail: pages" });
  assert.deepEqual(await tabs.getByRole("link").allTextContents(), ["Mail today", "All letters", "Letters and calls", "Calls"]);
  assert.equal(await tabs.locator("[aria-current='page']").textContent(), "Mail today");
  assert.match(await page.locator(".dodd-document-frame > header").innerText(), /Mail · snapshot from\s+5 min ago/);
  await expectNotClipped(page);
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "main" });
  await tabs.getByRole("link", { name: "All letters" }).press("Enter");
  await page.waitForURL(url("fx-mail/letters"));
  await page.locator("main").getByText("Two books are due").first().waitFor();
  await eventually(async () => assert.equal(await page.title(), "All letters · Mail · System · Dodd"));
  assert.equal(await tabs.getByRole("link", { name: "All letters" }).evaluate((e) => e === document.activeElement), true, "the focus stays on the tab");
  await expectNotClipped(page);

  await go(url("fx-one/board"));
  await page.getByText("One page has not written this page yet. It shows here as soon as the pack does.").waitFor();
  assert.equal(await page.getByRole("navigation", { name: /: pages$/ }).count(), 0, "one page needs no tabs");
  await expectAccessible(page);
  assert.deepEqual(wrong, []);
});

flow("packs.states", desktop, async ({ page, go }) => {
  try {
    damageSnapshot(ws);
    await go(url("fx-mail/today"));
    const alert = page.locator(".dodd-alert").filter({ hasText: "Mail today can't be read" });
    await alert.waitFor();
    assert.equal(await page.getByText("has not written this page yet").count(), 0, "a damaged one is not a missing one");
    await alert.getByText("Details", { exact: true }).click();
    await alert.getByText("The file with it is damaged.").waitFor();
    await expectAccessible(page);
    writeSnapshot(ws, DIGEST);
    await alert.getByRole("button", { name: "Retry" }).press("Enter");
    await inside(page).getByText("The invoice for December").waitFor();
    await alert.waitFor({ state: "detached" });

    // It was read, and then it can't be: what was there stays, and the page says that it is from before.
    damageSnapshot(ws);
    await button(page, "Reload").press("Enter");
    await page.getByText("Mail today can't be read now. This is from before.").waitFor();
    await inside(page).getByText("The invoice for December").waitFor();
  } finally {
    writeSnapshot(ws, DIGEST);
  }

  // A source that fails, one that no module has, and none at all are three different things.
  await go(url("fx-mail/letters"));
  const torn = page.getByRole("region", { name: "Parcels" });
  await torn.waitFor();
  assert.doesNotMatch(await torn.innerText(), /Nothing waiting/, "one that can't be read is not empty");
  await go(url("fx-mail/half"));
  await page.getByText("Some of this page is not installed: fx-calls").waitFor();
  await page.getByText("Two books are due").first().waitFor();
  await go(url("fx-mail/none"));
  await page.getByText("Nothing to show: no installed module has fx-calls.").waitFor();
  await expectAccessible(page);
});

flow("packs.missing", { server: "empty" }, async ({ page, phone, go }) => {
  for (const at of ["fx-mail/never", "never/today", "core/today"]) {
    assert.equal((await go(url(at))).status(), 404, at);
    await page.getByText(/^There is no page “(never|today)” in a pack “(fx-mail|never|core)”/).waitFor();
  }
  assert.match(await page.title(), /^Pack page not found/);
  await expectNotClipped(page);
  await expectAccessible(page);
  await go(url("fx-mail/never"));
  await page.locator("main").getByRole("link", { name: "Look in Versions and updates" }).press("Enter");
  await page.waitForURL((u) => u.search === "?tab=versions&pack=fx-mail");
  await heading(page).filter({ hasText: "Mail" }).waitFor();
  await panel(page).getByText("Overview has no cards of packs, so this pack's are shown nowhere: Letters today.").waitFor();

  // Off: its page says so, and is no 404.
  assert.equal((await go(url("fx-away/list"))).status(), 200);
  await page.getByText("This pack is turned off.").waitFor();
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row" });

  // While the settings can't be read, nobody knows whether there is such a page.
  const file = path.join(ws, "dodd.config.yaml");
  const good = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, "moduleRoots: 5\n");
  try {
    // The dashboard looks at its settings again after two seconds.
    await eventually(async () => {
      assert.equal((await go(url("fx-mail/today"))).status(), 200);
      await page.getByText("This pack can't be read").waitFor({ timeout: 1500 });
    }, { timeout: 15_000 });
    assert.equal(await page.getByText("There is no page").count(), 0);
  } finally {
    fs.writeFileSync(file, good);
  }
  await page.getByRole("button", { name: "Retry" }).press("Enter");
  await eventually(async () => assert.equal(await page.getByText("This pack can't be read").count(), 0));
});

flow("packs.document", desktop, async ({ page, go }) => {
  // Everything that a document could try: none of it runs, and no address is asked.
  const other = "https://example.invalid";
  const wrong = await onlyReads(page, other);
  // The browser announces a request that the document's policy stops, too. Here only what goes out arrives; the link at the end shows that it would.
  const sent = [];
  await page.context().route(`${other}/**`, (r) => { sent.push(r.request().url()); return r.fulfill({ body: "made up" }); });
  const said = [];
  page.on("dialog", (d) => { said.push(d.message()); void d.dismiss(); });
  writeSnapshot(ws, `<h1>A document that tries</h1>
    <script>parent.document.title = "taken"; top.taken = 1; fetch("/api/tasks", { method: "POST" })</script>
    <img src="${other}/pixel.png" onerror="top.taken = 2" alt="A picture"><svg onload="top.taken = 3"></svg>
    <link rel="stylesheet" href="${other}/a.css"><style>@import "${other}/b.css"; p { background: url("${other}/c.png") }</style>
    <iframe src="${other}/frame"></iframe><object data="${other}/o"></object><video src="${other}/v" autoplay></video>
    <base href="${other}/"><meta http-equiv="refresh" content="0;url=${other}/away">
    <form action="/api/tasks" method="post"><button>Send it</button></form>
    <p><a href="javascript:top.taken=4">Run this</a> <a href="${other.replace("https", "http")}/plain">Not safe</a> <a href="/api/tasks">Raw data</a> <a href="/review/activation">Rights</a></p>
    <p><a href="/tasks">Tasks</a> <a href="#end">The end</a> <a href="${other}/site" target="_top">A website</a></p>
    <div style="height:3000px"></div><p id="end">The last line</p>`);
  try {
    await go(url("fx-mail/today"));
    const doc = inside(page);
    await doc.getByRole("heading", { name: "A document that tries" }).waitFor();
    await doc.getByRole("button", { name: "Send it" }).click();
    for (const name of ["Run this", "Not safe", "Raw data", "Rights"]) await doc.getByRole("link", { name }).click();
    await page.waitForTimeout(500);
    assert.deepEqual([wrong, sent, said, await page.evaluate(() => globalThis.taken ?? null), page.url()], [[], [], [], null, url("fx-mail/today")]);
    assert.equal(await page.title(), "Mail today · Mail · System · Dodd");
    assert.equal(await frame(page).getAttribute("sandbox"), "allow-same-origin", "never together with allow-scripts");
    await doc.getByRole("heading", { name: "A document that tries" }).waitFor();

    // A place in it, another website in a tab of its own, and a page of the dashboard.
    await doc.getByRole("link", { name: "The end" }).click();
    await eventually(async () => assert.equal(await doc.getByText("The last line").evaluate((e) => { const f = e.ownerDocument.defaultView.frameElement.getBoundingClientRect(); const y = f.top + e.getBoundingClientRect().top; return y > 0 && y < top.innerHeight; }), true, "the place is in view"));
    const [tab] = await Promise.all([page.context().waitForEvent("page"), doc.getByRole("link", { name: "A website" }).click()]);
    await tab.waitForURL(`${other}/site`);
    assert.deepEqual([sent, await tab.evaluate(() => opener)], [[`${other}/site`], null], "it can't reach back");
    await tab.close();
    await page.evaluate(() => { globalThis.marked = true; });
    await doc.getByRole("link", { name: "Tasks", exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/tasks");
    assert.equal(await page.evaluate(() => globalThis.marked), true, "without a load");
    await page.goBack();
    await page.waitForURL(url("fx-mail/today"));
  } finally {
    writeSnapshot(ws, DIGEST);
  }
});

flow("packs.height", { server: "empty" }, async ({ page, phone, go }) => {
  const show = async (html) => { writeSnapshot(ws, html); await go(url("fx-mail/today")); };
  try {
    await show("<p>Short</p>");
    const short = await settledAt(page, (at) => at.over === 0 && at.height >= 240);
    if (!phone) assert.equal(await page.evaluate(() => { const m = document.querySelector("main"); return m.scrollHeight - m.clientHeight; }), 0, "a short one needs no scrollbar");
    await show(`<div style="height:2500px">Long</div>`);
    await settledAt(page, (at) => at.over === 0 && at.height > 2500 && at.height < 2600);
    await expectNotClipped(page);
    // A fold that opens and closes, with the keys only.
    await show(`<details><summary>More of it</summary><div style="height:1800px">Folded</div></details>`);
    await settledAt(page, (at) => at.over === 0 && at.height === short.height);
    await inside(page).locator("summary").focus();
    await page.keyboard.press("Enter");
    await settledAt(page, (at) => at.over === 0 && at.height > 1800);
    assert.equal(await inside(page).locator("summary").evaluate((e) => e === e.ownerDocument.activeElement), true, "the focus stays");
    await page.keyboard.press("Enter");
    await settledAt(page, (at) => at.height === short.height);
    // One that is as high as its window, and a bit: it keeps the room, and does not grow without end.
    await show(`<div style="height:100vh">As high as the window</div><p>And a line</p>`);
    await page.waitForTimeout(600);
    const once = await fits(page);
    await page.waitForTimeout(600);
    assert.deepEqual([await fits(page), once.height], [once, short.height]);
    // Another width breaks its lines anew.
    await show(`<p>${"Words that take more lines on a narrow window. ".repeat(60)}</p>`);
    const wide = await settledAt(page, (at) => at.over === 0);
    await page.setViewportSize({ width: phone ? 360 : 768, height: phone ? 844 : 500 });
    await settledAt(page, (at) => at.over === 0 && (phone ? at.height >= wide.height : at.height > 240));
    await expectNotClipped(page);
  } finally {
    writeSnapshot(ws, DIGEST);
  }
});

flow("packs.reload", desktop, async ({ page, go }) => {
  await go(url("fx-mail/today"));
  await inside(page).getByText("The invoice for December").waitFor();
  const steps = await page.evaluate(() => history.length);
  writeSnapshot(ws, "<p>Written anew</p>", 0);
  try {
    await button(page, "Reload").press("Enter");
    await inside(page).getByText("Written anew").waitFor();
    await eventually(async () => assert.match(await page.locator(".dodd-document-frame > header").innerText(), /snapshot from\s+just now/));
    assert.equal(await page.evaluate(() => history.length), steps, "a new document is no step for Back");
    await eventually(async () => assert.match(await focused(page), /^Reload/, "the focus stays on the button"));
  } finally {
    writeSnapshot(ws, DIGEST);
  }
});

flow("packs.widths", desktop, async ({ page, go }) => {
  const file = path.join(ws, "packs/fx-mail/modules/fx-mail/dodd.module.yaml");
  const good = fs.readFileSync(file, "utf8");
  const long = `${"A page whose name goes on for as long as anybody could type it ".repeat(2)}${"without-a-place-to-break-".repeat(5)}`;
  fs.writeFileSync(file, good.replace("label: Mail today", `label: ${long}`).replace("What arrived since yesterday, and what asks for an answer.", "no-place-to-break".repeat(30)));
  writeSnapshot(ws, `<table><tr>${"<td>a-cell-without-a-place-to-break</td>".repeat(12)}</tr></table>`);
  try {
    for (const width of [1920, 1440, 1024, 768, 390, 360]) {
      await page.setViewportSize({ width, height: 900 });
      await go(url("fx-mail/today"));
      await frame(page).waitFor();
      await expectNotClipped(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `nothing scrolls sideways at ${width}px`);
    }
  } finally {
    fs.writeFileSync(file, good);
    writeSnapshot(ws, DIGEST);
  }
});
