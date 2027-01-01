// The Sessions list on the page kit (what every list does is spec 27): whose sessions it shows, its search and its subagents, over
// made-up homes. The open session is spec 43.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before } from "node:test";
import { AGENTS, claudeId, codexId, OWN, RETRY, REVIEWER, SUBAGENT, SUBAGENTS, writeClaude, writeMany, writeNoSessions, writeSessions } from "../fixtures/sessions.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, expectCount, expectWidths, focused, links, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { NO_TRANSCRIPT, query, row, sessionDashboards } from "../lib/sessions-page.mjs";
import { flow } from "../lib/spec.mjs";

const { serve, homesOf, keepAlive, stop } = sessionDashboards("dodd-sessions-list-");
const desktop = { server: "empty", kinds: ["desktop"] };
let main, many, nothing;
before(async () => {
  main = await serve("main", writeSessions);
  many = await serve("many", (ws, homes) => {
    const env = writeNoSessions(ws, homes);
    writeMany(homes, 120);
    // Nothing can be searched there: a file stands where the index would be kept.
    fs.mkdirSync(path.join(ws, ".dodd", "cache"), { recursive: true });
    fs.writeFileSync(path.join(ws, ".dodd", "cache", "sessions-index"), "");
    return env;
  });
  nothing = await serve("nothing", writeNoSessions);
  keepAlive("main");
});
after(stop);

const [NEWEST, LOG, WEBHOOK, RATES, QUEUE] = OWN;
const url = (words = "") => `${main.base}/sessions${words}`;
const said = async (page, words) => (await row(page, words).innerText()).replace(/\s+/g, " ").trim();
const search = (page) => page.getByRole("searchbox", { name: "Search sessions" });
const total = (page, n) => eventually(async () => assert.equal(await rows(page).count(), n));
const titles = (page) => links(page).allTextContents();
const panel = (page) => page.locator(".dodd-panel");
const toggle = (page) => page.getByRole("button", { name: `2 subagents of ${NEWEST}` });
/** The search answers from an index that a program of its own builds after the first question. */
const searched = (page) => eventually(async () => assert.equal(await page.getByText(/^Searched \d+ of/).count(), 0), { timeout: 30_000 });
const choose = async (page, filter, name) => {
  await page.getByRole("combobox", { name: new RegExp(`^${filter}`) }).click();
  await page.getByRole("option", { name, exact: true }).click();
};

flow("sessions.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  await openList(page, go, url());
  assert.deepEqual(await expectCount(page), [7, 10]);
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  assert.deepEqual(await titles(page), OWN, "the owner's own, the one with the last word first");
  assert.equal(await rows(page).filter({ hasText: new RegExp(AGENTS.join("|")) }).count(), 0, "no agent's session stands among them");
  await eventually(async () => assert.match(await said(page, NEWEST), /48 min/, "the length comes once the files are read"), { timeout: 20_000 });
  const first = await said(page, NEWEST);
  for (const part of ["Claude Code", "ATLAS ATLAS-142", "Working now", "2 subagents"]) assert.ok(first.includes(part), `${part}: ${first}`);
  assert.match(await said(page, LOG), /Codex/);
  assert.match(await said(page, WEBHOOK), /T3 Code/);
  assert.doesNotMatch(await said(page, LOG), /Working now|subagent/);
  assert.equal(await panel(page).count(), 0, "no session opens by itself");
  await expectAccessible(page);
  if (phone) {
    await expectNotClipped(page);
    await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    // The keys, the state and where it ran stay on one line on a narrow phone, too.
    await page.setViewportSize({ width: 360, height: 740 });
    const middles = await row(page, NEWEST).evaluate((e) => ["key", "status", "lead"].map((part) => { const r = e.querySelector(`:scope > [data-part='${part}']`).getBoundingClientRect(); return (r.top + r.bottom) / 2; }));
    assert.ok(Math.max(...middles) - Math.min(...middles) < 3, JSON.stringify(middles));
    await expectNotClipped(page);
  } else await expectWidths(page);
});

flow("sessions.started-by", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url());
  await total(page, 7);
  if (phone) {
    await page.getByRole("button", { name: /^Filters/ }).click();
    assert.equal(await page.getByRole("radio", { name: "Me", exact: true }).isChecked(), true);
    await page.getByRole("radio", { name: "Agents", exact: true }).check();
  } else {
    await page.getByRole("combobox", { name: /^Started by/ }).click();
    assert.deepEqual(await page.getByRole("option").allTextContents(), ["Me", "Agents", "All"]);
    await page.getByRole("option", { name: "Agents", exact: true }).click();
  }
  await total(page, 3);
  assert.equal(query(page), "?by=agents");
  assert.deepEqual((await titles(page)).sort(), [...AGENTS].sort());
  assert.match(await said(page, AGENTS[0]), /^Job /);
  await go(url("?by=all"));
  assert.deepEqual(await expectCount(page), [10, 10]);
});

flow("sessions.address", desktop, async ({ page, go }) => {
  for (const [address, n] of [["?where=codex", 2], ["?where=codex,t3", 4], ["?project=ATLAS", 2], ["?project=none", 0], ["?status=active", 1], ["?status=past", 6], ["?by=all&status=past", 9], ["?by=all&where=job", 1], ["?by=nonsense", 0]]) {
    await go(url(address));
    assert.equal((await expectCount(page))[0], n, address);
  }
  await page.getByText('No sessions match these filters. Started by has no "nonsense".').waitFor();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await total(page, 7);
  assert.deepEqual([query(page), await focused(page)], ["", "Search sessions"]);
  await choose(page, "Where", "Codex");
  await total(page, 2);
  await choose(page, "Status", "Past");
  await eventually(() => assert.equal(query(page), "?where=codex&status=past"));
  await page.reload();
  await total(page, 2);
  await go(url("?where=antigravity"));
  await page.getByText("Sessions of Antigravity are not in this list").waitFor();

  // Old addresses.
  for (const [old, now, open] of [
    ["/sessions/codex", "?where=codex"], ["/sessions/claude", "?where=claude-code"],
    [`/sessions?id=${claudeId(1)}`, `?session=${RETRY}`, NEWEST], [`/sessions/codex?id=${codexId(2)}`, `?where=codex&session=codex:${codexId(2)}`, QUEUE],
  ]) {
    await go(`${main.base}${old}`);
    await eventually(() => assert.deepEqual([new URL(page.url()).pathname, query(page)], ["/sessions", now]));
    if (open) await panel(page).getByRole("heading", { name: open }).first().waitFor();
  }
});

flow("sessions.search", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url());
  await search(page).fill("timeout");
  await total(page, 5);
  await searched(page);
  assert.equal(query(page), "?q=timeout");
  const marks = row(page, NEWEST).locator("mark");
  await marks.first().waitFor();
  assert.match(await marks.first().textContent(), /^timeout$/i);
  await expectNotClipped(page);
  await expectAccessible(page);

  // Said by a subagent only: it stands below its session, with the place.
  await search(page).fill("settlement");
  await eventually(async () => assert.deepEqual(await titles(page), [NEWEST, ...SUBAGENTS]));
  assert.match(await row(page, SUBAGENTS[0]).locator("mark").textContent(), /settlement/);
  assert.equal(await count(page), "1 of 10", "a subagent is no session of its own");
  if (phone) return;

  await search(page).fill("nothing-has-this");
  await page.getByText("No sessions match these filters").waitFor();
  await page.getByRole("button", { name: "Clear filters" }).press("Enter");
  await total(page, 7);
});

flow("sessions.search-stopped", desktop, async ({ page, go }) => {
  // No name holds the word: names are found without the index.
  await go(`${many.base}/sessions?q=nothing-has-this`);
  const why = page.getByText("Searched 0 of 120 sessions. The search index can't be written.");
  await why.waitFor({ timeout: 30_000 });
  await page.getByText("Nothing found, but not every session could be searched").waitFor();
  const read = page.waitForResponse((r) => r.url().includes("_rsc=") && new URL(r.url()).pathname === "/sessions");
  // Exactly "Retry": until the page has the answer it is "Retrying…" and takes no press.
  const again = page.getByRole("button", { name: "Retry", exact: true });
  await again.press("Enter");
  await read;
  await again.waitFor();
  assert.equal(await why.count(), 1, "it still says why");
  // Dodd is stopped: the press ends and says so.
  await page.route("**/icon.svg", (route) => route.abort());
  await again.press("Enter");
  await page.getByText(/^Dodd isn't answering\..* Searched 0 of 120 sessions\./).waitFor();
  await again.waitFor();
});

// The rows are those of the newest words: a slow earlier answer must not replace them (V60-30).
flow("sessions.search-race", desktop, async ({ page, go }) => {
  await go(url("?q=limit"));
  await searched(page);
  await go(url());
  await total(page, 7);
  let release, arrived;
  const held = new Promise((done) => { release = done; });
  const asked = new Promise((done) => { arrived = done; });
  await page.route((u) => u.pathname === "/sessions" && u.searchParams.has("_rsc") && u.searchParams.get("q") === "socket", async (route) => {
    arrived();
    await held;
    await route.continue().catch(() => {});
  });
  await search(page).fill("socket");
  await asked;
  await search(page).fill("rates");
  release();
  await eventually(async () => assert.deepEqual(await titles(page), [RATES]));
  await page.waitForTimeout(500);
  assert.deepEqual([await titles(page), await search(page).inputValue()], [[RATES], "rates"]);
});

flow("sessions.subagents", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url());
  await total(page, 7);
  assert.equal(await toggle(page).getAttribute("aria-expanded"), "false");
  await toggle(page).press("Enter");
  assert.deepEqual((await titles(page)).slice(0, 4), [NEWEST, ...SUBAGENTS, LOG], "below their session");
  assert.equal(await toggle(page).getAttribute("aria-expanded"), "true");
  assert.match(await said(page, SUBAGENTS[0]), /Subagent.*Done/);
  assert.match(await said(page, SUBAGENTS[1]), /Working now/);
  assert.equal(await count(page), "7 of 10", "they count for no session");
  await expectAccessible(page);
  if (phone) await expectTargets(page, { scope: "main", allow: ".dodd-row" });
  await toggle(page).press("Enter");
  await total(page, 7);

  // A link to one of them shows where it belongs.
  await go(url(`?session=${SUBAGENT}`));
  await panel(page).getByRole("heading", { name: SUBAGENTS[0] }).first().waitFor();
  assert.equal(await rows(page).filter({ hasText: SUBAGENTS[0] }).count(), 1);
});

flow("sessions.record", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url("?where=claude-code"));
  const list = page.url();
  for (const back of [() => page.keyboard.press("Escape"), () => page.goBack()]) {
    await row(page, NEWEST).locator("a").press("Enter");
    await panel(page).getByText("The worker hits a hard request timeout").first().waitFor();
    assert.equal(query(page), `?where=claude-code&session=${RETRY}`);
    await eventually(async () => assert.match(await page.title(), new RegExp(`^${NEWEST}`)));
    await expectNotClipped(page);
    await back();
    await eventually(async () => assert.deepEqual([page.url(), await focused(page)], [list, NEWEST]));
    assert.equal(await panel(page).count(), 0);
  }
  // A session that is not in the list as it is filtered now, and one by the name that older links have for it.
  await go(url(`?session=${REVIEWER}`));
  await panel(page).getByText("The change is right. The timeout has a test.").waitFor();
  if (!phone) assert.equal(await rows(page).count(), 7, "it does not join the owner's own");
  await go(url(`?session=claude-code:${claudeId(2)}`));
  await panel(page).getByText("The limit is 40 a second.").waitFor();
  if (!phone) assert.equal(await row(page, WEBHOOK).locator("a").getAttribute("aria-current"), "true");
  for (const gone of [`claude-code:${claudeId(999)}`, "nonsense"]) {
    await go(url(`?session=${gone}`));
    await panel(page).getByText(NO_TRANSCRIPT).waitFor();
  }
});

flow("sessions.show-more", desktop, async ({ page, go }) => {
  await go(`${many.base}/sessions`);
  await total(page, 50);
  assert.equal(await count(page), "120 of 120");
  await page.getByRole("button", { name: "Show more" }).click();
  await total(page, 100);
  assert.equal(query(page), "?limit=100");
  const link = links(page).nth(80);
  await link.scrollIntoViewIfNeeded();
  const name = await link.textContent();
  await link.press("Enter");
  await panel(page).getByRole("heading", { name }).first().waitFor();
  await page.goBack();
  await eventually(async () => assert.equal(await focused(page), name));
  await total(page, 100);
  await page.getByRole("button", { name: "Show more" }).press("Enter");
  await page.getByText("That's everything").waitFor();
  await total(page, 120);
});

flow("sessions.goes-on", desktop, async ({ page, go }) => {
  await page.clock.install();
  await go(`${nothing.base}/sessions`);
  await page.getByText("No sessions yet").waitFor();
  writeClaude(homesOf("nothing"), claudeId(1), ["A session that has just begun", "Yes."], { minutes: 0 });
  await eventually(async () => {
    await page.clock.fastForward(61_000);
    assert.deepEqual(await titles(page), ["A session that has just begun"]);
  }, { timeout: 20_000 });
});
