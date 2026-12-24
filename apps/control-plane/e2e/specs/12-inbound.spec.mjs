// Case 12: Inbound, the records of the installed sources as one list on the page kit (what every list does is spec 27), and its open
// record. Fixture: the two made-up sources of e2e/fixtures/e2e-workspace.ts.
import assert from "node:assert/strict";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { expectRecord, heading, openRow, panel, query, settled, watchWrites } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const EXPORT = "Move the nightly export job to the new storage account and verify every archive checksum";
const TOKEN = "Rotate the deploy token without downtime";
const row = (page, words) => rows(page).filter({ hasText: words });
const said = async (page, words) => (await row(page, words).innerText()).replace(/\s+/g, " ");
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
const toast = (page, words) => page.locator(".dodd-toasts [data-part='toast']").filter({ hasText: words });

flow("inbound.list", {}, async ({ page, go }) => {
  await openList(page, go, "/inbound");
  await eventually(async () => assert.equal((await expectCount(page))[0], await rows(page).count()));
  const groups = page.locator(".dodd-page > [data-part='list'] [data-part='rows']");
  for (const source of ["Review requests", "Release alerts"]) await groups.getByRole("heading", { name: new RegExp(source) }).waitFor();
  assert.match(await said(page, EXPORT), /Review requests.*Review this PR/);
  assert.match(await said(page, TOKEN), /Review requests.*4 days ago.*Open/);
  await page.getByText("At most 50 requests are read.").waitFor(); // the note of the source's own table stands in its group
  assert.equal(await panel(page).count(), 0, "no record opens by itself");
  await expectAccessible(page);

  await go("/inbound?q=deploy+token");
  await eventually(async () => assert.deepEqual(await links(page).allTextContents(), [TOKEN], "the search reads the title"));
  await go("/inbound?source=fx-alerts");
  await eventually(async () => assert.ok((await rows(page).allInnerTexts()).length > 0 && (await rows(page).allInnerTexts()).every((words) => words.includes("Release alerts")), "one source"));
  await go("/inbound?q=nothing+of+the+kind");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await eventually(async () => assert.ok((await rows(page).count()) > 0));
});

// A source's own filter holds only its rows, and the page's old address (?tab=) still opens it.
flow("inbound.address", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/inbound?tab=fx-reviews&filter=decision");
  await eventually(async () => assert.equal(new URL(page.url()).search, "?filter=decision&source=fx-reviews"));
  await eventually(async () => assert.deepEqual(await links(page).allTextContents(), [EXPORT]));
});

flow("inbound.record", {}, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: "/inbound?source=fx-reviews", param: "record", name: TOKEN, noun: "record", from: "/api/inbound/record", phone, missing: "No source sends this record any more. It may have been closed or deleted there." });
  await go("/inbound?source=fx-reviews");
  await openRow(page, EXPORT);
  assert.equal(query(page).get("record"), "fx-reviews:pr-412");
  await panel(page).getByRole("link", { name: "Open in Review" }).waitFor(); // the heading is there before the record is read
  const words = (await panel(page).innerText()).replace(/\s+/g, " ");
  for (const part of ["The source asked for your decision", "acme/atlas-core · mira", "Repository acme/atlas-core", "State Review requested", "Touches the export job", "Make a task", "A task gets a copy of its text.", "Archiving hides it here and in Review until it shows new activity. Nothing changes at the source."]) assert.ok(words.includes(part), `the record says: ${part}`);
  await expectAccessible(page);

  // Its item in Review opens, with the same state word, and Back returns to the record.
  await settled(page);
  await panel(page).getByRole("link", { name: "Open in Review" }).click();
  await eventually(async () => assert.equal(query(page).get("item"), "inbound:fx-reviews/pr-412"));
  await heading(page).filter({ hasText: EXPORT }).waitFor();
  await panel(page).getByText("Review this PR").first().waitFor();
  await page.goBack();
  await eventually(async () => assert.equal(query(page).get("record"), "fx-reviews:pr-412"));
  await panel(page).getByRole("link", { name: "Open in Review" }).waitFor();
  await heading(page).filter({ hasText: EXPORT }).waitFor();
});

// Make a task: a refusal says why and makes nothing; two presses make one task, which the record shows from then on.
flow("inbound.task", { server: "rw" }, async ({ page, phone, go }) => {
  const [key, title] = phone ? ["pr-409", "Add BTC and ETH price tiles"] : ["pr-412", EXPORT];
  await go("/inbound?source=fx-reviews&status=active");
  await openRow(page, title);
  await settled(page);
  for (const [answer, words] of [
    [{ status: 409, json: { error: "locked", reason: "busy" } }, "No task was made: something else is writing tasks. Try again in a moment."],
    [{ status: 409, json: { error: "Review requests can't be read.", reason: "unreadable" } }, "No task was made: Review requests can't be read."],
    [{ status: 403, json: { error: "Only the dashboard's own page makes a task from an Inbound item." } }, "No task was made: Only the dashboard's own page"],
    [{ status: 404, json: { error: "That item isn't loaded." } }, "No task was made: Review requests no longer sends this record"],
    [null, "The dashboard did not answer, so the task may or may not be there."],
  ]) {
    await page.route("**/api/inbound/promote", (route) => (answer ? route.fulfill(answer) : route.abort()), { times: 1 });
    await settled(page);
    await button(page, "Make a task").click();
    await panel(page).getByText(words).waitFor();
  }

  await settled(page);
  const writes = watchWrites(page);
  await button(page, "Make a task").evaluate((b) => (b.click(), b.click()));
  const link = panel(page).getByRole("link", { name: /^Open (T|[A-Z]+)-\d+$/ });
  await link.waitFor();
  assert.deepEqual(writes(), ["POST /api/inbound/promote"], "two presses write once");
  await toast(page, "made from").getByRole("button", { name: "Open" }).waitFor();
  assert.equal(await button(page, "Make a task").count(), 0, "the record shows its task instead");
  assert.match(await link.getAttribute("href"), /^\/tasks\?task=T-\d{4,}$/);
  await expectAccessible(page);

  // A second tab, or a page that was open before: the same task, nothing new.
  const again = await page.evaluate(async (id) => {
    const res = await fetch("/api/inbound/promote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    return [res.status, (await res.json()).created];
  }, `fx-reviews:${key}`);
  assert.deepEqual(again, [200, false]);

  // Archive in Dodd works as before on a record that has a task, and the task stays.
  await settled(page);
  await button(page, "Archive in Dodd").click();
  await button(page, "Restore").waitFor();
  await link.waitFor();
  await settled(page);
  await button(page, "Restore").click();
  await button(page, "Archive in Dodd").waitFor();
});

// Archive in Dodd: what it does is said before, two presses archive once, Undo takes it back, and the key does the same.
flow("inbound.archive", { server: "rw" }, async ({ page, phone, go }) => {
  const title = phone ? "Split the long Atlas README into a guide and a reference page" : "Orbit: fix the crash on cold start when the offline cache is empty";
  await go("/inbound?source=fx-reviews");
  await openRow(page, title);
  await settled(page);
  const writes = watchWrites(page);
  await button(page, "Archive in Dodd").evaluate((b) => (b.click(), b.click()));
  await button(page, "Restore").waitFor();
  assert.deepEqual(writes(), ["POST /api/inbound/archive"], "two presses write once");
  if (!phone) await eventually(async () => assert.equal(await row(page, title).count(), 0, "it has left the active list"));
  const undo = toast(page, "Archived in Dodd, the source is unchanged").getByRole("button", { name: "Undo" });
  await undo.waitFor();
  await settled(page);
  await undo.click();
  await button(page, "Archive in Dodd").waitFor();
  if (!phone) await eventually(async () => assert.equal(await row(page, title).count(), 1, "and is back"));

  await settled(page);
  await page.keyboard.press("e");
  await button(page, "Restore").waitFor();
  await settled(page);
  await button(page, "Restore").click();
  await button(page, "Archive in Dodd").waitFor();
});

// A record that was archived and has shown new activity since says Returned, and Status finds it.
flow("inbound.returned", { server: "rw" }, async ({ page, phone, base, go }) => {
  const [source, key, title] = phone ? ["fx-alerts", "al-1", "Staging deploy of Atlas 3.14"] : ["fx-reviews", "pr-409", "Add BTC and ETH price tiles"];
  const res = await page.request.post(`${base}/api/inbound/archive`, { data: { source, key, archived: true, activityAt: "2020-01-01T00:00:00.000Z" } });
  assert.ok(res.ok(), "seeding an archived record whose source shows newer activity");
  await go("/inbound?status=returned");
  await eventually(async () => assert.match(await said(page, title), /Returned/));
  await openRow(page, title);
  await panel(page).getByText("You archived it earlier. The source shows new activity, so it is back.").waitFor(); // the panel stands before the record is read
  await settled(page);
  await button(page, "Archive in Dodd").click();
  await button(page, "Restore").waitFor();
});

// The keys of the list and Back: j and k step through the records, and the focus comes back to the row.
flow("inbound.keys", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/inbound?source=fx-reviews");
  const names = await links(page).allTextContents();
  await openRow(page, names[0]);
  await page.keyboard.press("j");
  await heading(page).filter({ hasText: names[1] }).waitFor();
  await page.keyboard.press("k");
  await heading(page).filter({ hasText: names[0] }).waitFor();
  await page.keyboard.press("Escape");
  await panel(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focused(page), names[0]));
});

flow("inbound.widths", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/inbound");
  await expectWidths(page);
  await page.setViewportSize({ width: 1440, height: 900 });
});

flow("inbound.phone", { kinds: ["phone"] }, async ({ page, go }) => {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await go("/inbound");
    await expectNotClipped(page);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    await openRow(page, TOKEN);
    await expectNotClipped(page);
    await expectTargets(page, { scope: ".dodd-panel" });
    const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll(".app, .page-container, main")].map((e) => e.scrollWidth - e.clientWidth)));
    assert.ok(wide < 1, `at ${width}px something scrolls sideways by ${wide}px`);
  }
});

flow("inbound.heights", {}, async ({ page, go }) => {
  await go("/inbound");
  await page.locator(".dodd-row").first().waitFor();
  if (page.viewportSize().width > 1000) {
    const off = await page.locator(".dodd-row:has([data-part='tags'])").evaluateAll((rows) => rows.map((row) => {
      const middle = (part) => { const { top, bottom } = row.querySelector(part).getBoundingClientRect(); return (top + bottom) / 2; };
      const title = middle("[data-part='title']");
      return Math.max(...[".dodd-time [data-part='text']", "[data-part='status'] .dodd-status"].filter((part) => row.querySelector(part)).map((part) => Math.abs(middle(part) - title)));
    }));
    assert.ok(off.length && Math.max(...off) <= 1, `time and state stand at the height of the title: ${off}`);
    return;
  }
  // On a phone the time of a fact is as large as a finger, and its fact no higher than the others.
  await page.locator(".dodd-row a[data-part='title']").first().click();
  const facts = page.locator(".dodd-inbound-facts");
  await facts.first().waitFor();
  const gaps = await facts.locator("> div:has(.dodd-time)").evaluateAll((all) => all.map((fact) => fact.querySelector(".dodd-time [data-part='text']").getBoundingClientRect().top - fact.querySelector("dt").getBoundingClientRect().bottom));
  assert.ok(gaps.length && gaps.every((gap) => gap <= 8), `a time stands under its name as other values do: ${gaps}`);
});

flow("inbound.empty", { server: "empty", kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/inbound");
  await page.getByText("No sources are connected yet. A pack adds one").waitFor();
  assert.equal(await page.getByText("Nothing arrived").count(), 0, "one sentence, not two");
});
