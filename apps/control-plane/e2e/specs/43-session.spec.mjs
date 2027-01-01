// The open session beside the Sessions list (spec 42) over made-up homes: three panes where the window has room for them, the words that were
// searched, the way to a subagent and back, and a session that goes on. What the loader reads is scripts/session-page.selftest.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before } from "node:test";
import { claudeId, files, OWN, RETRY, SUBAGENT, SUBAGENTS, writeClaude, writeNoSessions, writeSessions } from "../fixtures/sessions.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { edgeContrast } from "../lib/device.mjs";
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { expectRecord, heading, panel } from "../lib/record.mjs";
import { NO_TRANSCRIPT, query, sessionDashboards } from "../lib/sessions-page.mjs";
import { flow } from "../lib/spec.mjs";

const { serve, homesOf, keepAlive, stop } = sessionDashboards("dodd-session-");
const desktop = { server: "empty", kinds: ["desktop"] };
let main, growing;
before(async () => {
  main = await serve("main", writeSessions);
  growing = await serve("growing", (ws, homes) => {
    const env = writeNoSessions(ws, homes);
    writeClaude(homes, claudeId(1), ["A session that goes on", ...Array.from({ length: 60 }, (_, i) => `Part ${i + 1} is done.`)], { ago: 30_000, minutes: 60, talk: true });
    return env;
  });
  keepAlive("main");
});
after(stop);

const [NEWEST, , , , , PROBE] = OWN;
const url = (words = "") => `${main.base}/sessions${words}`;
const transcript = (page) => panel(page).locator(".dodd-transcript");
const messages = (page) => panel(page).locator(".dodd-transcript [data-part='messages']");
const details = (page) => panel(page).locator(".dodd-session-details");
const fold = (page) => panel(page).locator(".dodd-session-fold summary").filter({ hasText: "Session details" });
const unfold = async (page) => { if (!(await fold(page).evaluate((summary) => summary.parentElement.open))) await fold(page).press("Enter"); };
const link = (page, name) => panel(page).getByRole("link", { name });
const said = async (part) => (await part.innerText()).replace(/\s+/g, " ").trim();
const open = async (page, go, words) => {
  await go(url(words));
  await messages(page).waitFor();
};

flow("session.panes", desktop, async ({ page, go }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await open(page, go, `?session=${RETRY}`);
  await details(page).waitFor();
  const [list, middle, right] = await Promise.all([page.locator(".dodd-page .dodd-row").first(), transcript(page), details(page)].map((part) => part.boundingBox()));
  assert.ok(list.x + list.width <= middle.x && middle.x + middle.width <= right.x, "the list, the transcript, the details");
  assert.ok(middle.width >= 700 && middle.width <= 800, `the transcript is ${middle.width}px wide`);
  assert.equal(right.width, 320);
  const toolbar = await page.locator(".dodd-page .dodd-toolbar").boundingBox();
  assert.ok(toolbar.y + toolbar.height <= list.y, "the toolbar covers nothing of the first row");
  assert.ok(await messages(page).evaluate((box) => box.scrollHeight > box.clientHeight), "it scrolls by itself");
  assert.equal(await fold(page).count(), 0);
  await eventually(async () => assert.match(await said(details(page)), /Where it ran Claude Code · atlas-api Model .*sonnet.* Start .+ Length 48 min Tokens \S+/i), { timeout: 20_000 });
  for (const [name, to] of [
    ["ATLAS", "/projects/ATLAS"], ["ATLAS-142", "/tasks?task=T-0001"], ["Payouts reliability", "/missions/payouts-reliability"], ["Payments 2027", "/roadmaps/payments-2027"],
  ]) assert.equal(await details(page).getByRole("link", { name, exact: true }).getAttribute("href"), to);
  assert.match(decodeURIComponent(await link(page, "Open in the Library").getAttribute("href")), /^\/library\?item=.*2026-12-22-retry\/summary\.md$/);
  assert.equal(await details(page).getByText("Parent session").count(), 0, "nobody started it");
  await expectAccessible(page);
  await expectNotClipped(page);

  // What could not be read stands above the transcript, not over it.
  await page.route((u) => u.pathname === "/api/sessions/record", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), partial: [{ name: "Roadmaps", reason: "The roadmaps can't be read." }] } });
  });
  await open(page, go, `?session=${RETRY}`);
  const note = panel(page).locator("[data-part='body'] > .dodd-panel-section").filter({ hasText: "Roadmaps" });
  await note.waitFor();
  const [above, below] = [await note.boundingBox(), await transcript(page).boundingBox()];
  assert.ok(above.y + above.height <= below.y, "the note ends where the transcript begins");
  await page.unrouteAll();

  // Narrower, the details are a fold above the transcript.
  for (const width of [1499, 1241, 1024, 761]) {
    await page.setViewportSize({ width, height: 900 });
    await fold(page).waitFor();
    assert.equal(await details(page).count(), 0, `${width}px`);
    assert.ok((await fold(page).boundingBox()).y < (await transcript(page).boundingBox()).y, `${width}px`);
    await expectNotClipped(page);
  }
});

flow("session.search", { server: "empty" }, async ({ page, go }) => {
  await open(page, go, `?q=timeout&session=${RETRY}`);
  const search = panel(page).getByRole("searchbox", { name: "Search this session" });
  const count = panel(page).locator(".dodd-transcript [data-part='count']");
  assert.equal(await search.inputValue(), "timeout", "what the list was searched for");
  const has = await edgeContrast(panel(page).locator(".dodd-transcript .dodd-search"));
  assert.ok(has >= 3, `its edge is seen: ${has.toFixed(2)}:1`);
  await eventually(async () => assert.equal(await said(count), "timeout · 1 of 4"));
  await search.press("Enter");
  await search.press("Enter");
  await eventually(async () => assert.match(await said(count), /^timeout · [23] of 4$/));
  await search.fill("permission");
  await eventually(async () => assert.match(await said(count), /^permission · 1 of \d$/));
  assert.match(query(page), /^\?q=timeout&/, "the list keeps its words");
  // The words stand in a refused call, so its fold is open.
  await panel(page).getByText("you haven't granted it yet").waitFor();
  await expectAccessible(page);
});

flow("session.transcript", { server: "empty" }, async ({ page, phone, go }) => {
  await open(page, go, `?where=claude-code&session=${RETRY}`);
  const words = await said(messages(page));
  for (const part of ["Me ", NEWEST, "Agent ", "The worker hits a hard request timeout", "Ran 3 tools: read 2 files, searched", "Ran 2 tools: ran 1 command", "1 failed", "1 refused", "Working now"]) assert.ok(words.includes(part), `${part}: ${words}`);
  await panel(page).getByText("services/atlas-api/retry.ts").first().waitFor();
  await panel(page).getByRole("button", { name: /Copy/ }).first().waitFor();
  const calls = panel(page).getByRole("button", { name: /1 failed/ });
  await calls.press("Enter");
  await panel(page).getByText("the key changes on the second attempt").waitFor();
  assert.equal(await calls.getAttribute("aria-expanded"), "true");
  assert.equal(await panel(page).locator("[data-part='calls']").first().evaluate((at) => getComputedStyle(at).borderInlineStartWidth), "0px", "a quiet surface, no line at the edge");

  // The details, where they are a fold.
  await unfold(page);
  await link(page, "ATLAS-142").waitFor();
  await expectNotClipped(page);
  await expectAccessible(page);
  await page.getByRole("region", { name: `Transcript of ${NEWEST}`, exact: true }).waitFor();
  assert.equal(await page.getByRole("region", { name: NEWEST, exact: true }).count() + await page.getByRole("complementary", { name: NEWEST, exact: true }).count() + await page.getByRole("dialog", { name: NEWEST, exact: true }).count(), 1, "one region of that name: the panel");
  if (phone) {
    await expectTargets(page, { scope: ".dodd-panel", allow: ".dodd-transcript" });
    await messages(page).locator("[data-part='entry']").last().scrollIntoViewIfNeeded();
    await eventually(async () => assert.equal((await transcript(page).getByRole("search").boundingBox()).y, 0, "the search stays at the upper edge"));
  }

  // To a subagent, from the place where it was started, and back.
  await link(page, `Subagent: ${SUBAGENTS[0]}`).press("Enter");
  await heading(page).filter({ hasText: SUBAGENTS[0] }).waitFor();
  assert.equal(query(page), `?where=claude-code&session=${SUBAGENT}`, "the filters stay");
  await eventually(async () => assert.match(await said(messages(page)), /^Main agent .*Read the log of Bank B/));
  await unfold(page);
  await link(page, NEWEST).press("Enter");
  await heading(page).filter({ hasText: NEWEST }).waitFor();
  await page.goBack();
  await heading(page).filter({ hasText: SUBAGENTS[0] }).waitFor();
});

flow("session.record", { server: "empty" }, async ({ page, phone, go }) => {
  await expectRecord(page, go, { url: url("?where=claude-code"), param: "session", name: PROBE, noun: "session", from: "/api/sessions/record", phone, missing: NO_TRANSCRIPT });
  await go(url("?session=nonsense"));
  await panel(page).getByText(NO_TRANSCRIPT).waitFor();
});

// A session that is written while it is open: its end stays in sight, and what was read stays when its file goes.
flow("session.goes-on", desktop, async ({ page, go }) => {
  const { retry } = files(homesOf("growing"));
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.clock.install();
  await go(`${growing.base}/sessions?session=${RETRY}`);
  const box = messages(page);
  await box.waitFor();
  const atEnd = () => box.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight);
  await eventually(async () => assert.ok((await atEnd()) < 4, "it opens at its end"));
  const [last] = fs.readFileSync(retry, "utf8").trim().split("\n").slice(-1);
  const at = new Date().toISOString();
  fs.appendFileSync(retry, `${last.replace(/"timestamp":"[^"]+"/, `"timestamp":"${at}"`).replace(/Part \d+ is done\./, "And here is one more.")}\n`);
  const later = async (words) => eventually(async () => {
    await page.clock.fastForward(61_000);
    assert.equal(await panel(page).getByText(words).count(), 1);
  }, { timeout: 20_000 });
  await later("And here is one more.");
  await eventually(async () => assert.ok((await atEnd()) < 4, "and stays there"));

  fs.rmSync(retry);
  await later("The transcript of this session is not there any more.");
  await panel(page).getByText("And here is one more.").waitFor();
});
