// The command palette (frame 0066): results grouped by kind, "#" and ">", its commands, and what it says when a part of
// the workspace can't be searched or the search can't be asked. Opening and Escape are case 13; the states of the lab are
// e2e/lab/states/palette.mjs.
import assert from "node:assert/strict";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { drawn, escapeIsBack, LOW, systemColours } from "../lib/device.mjs";
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const box = (page) => page.getByRole("dialog", { name: "Search and commands" });
const input = (page) => page.locator("#palette-input");
const options = (page) => page.locator("#palette [role=option]");
const groups = (page) => page.locator("#palette [role=group]").evaluateAll((all) => all.map((g) => g.getAttribute("aria-label")));

async function open(page, phone) {
  if (phone) {
    await page.locator(".dodd-phone-tabs").getByRole("button", { name: /more/i }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /search/i }).click();
  } else await page.keyboard.press("Control+k");
  await input(page).waitFor();
  await eventually(async () => assert.ok(await input(page).evaluate((el) => el === document.activeElement), "focus is in the field"));
}

flow("palette.groups", {}, async ({ page, phone, go, shot }) => {
  await go("/tasks");
  await open(page, phone);
  // Without a word: the pages.
  assert.deepEqual(await groups(page), ["Go to"]);
  // A destination has the icon of the menu.
  const drawn = (rows) => rows.evaluateAll((all) => Object.fromEntries(all.map((row) => [(row.querySelector("[data-part=label], [data-part=title]") ?? row).textContent, row.querySelector("svg").innerHTML])));
  const [menu, here] = [await drawn(page.locator(".dodd-rail a[data-page]")), await drawn(options(page))];
  assert.equal(Object.keys(menu).length, 7);
  for (const [name, icon] of Object.entries(menu)) assert.equal(here[name], icon, name);
  await shot("empty");

  await input(page).fill("runbook");
  await eventually(async () => assert.ok((await groups(page)).includes("Tasks")));
  assert.equal(await options(page).first().getAttribute("aria-selected"), "true");
  assert.equal(await input(page).getAttribute("aria-activedescendant"), "palette-option-0");
  await eventually(async () => assert.match(await box(page).locator("[role=status][aria-live]").textContent(), /^\d+ match/));
  await expectNotClipped(page, { scope: "#palette" });
  await expectAccessible(page, "#palette");
  await shot("found");

  // Without a result the sentence stands right under the field, above a phone's keyboard.
  await input(page).fill("nothing-like-it");
  const none = box(page).locator("[data-part=none]").filter({ hasText: /^(No matches\. Try fewer words|Nothing found in what can be searched)/ });
  await none.waitFor();
  // Over it only the field, and the alert where a part of the workspace can't be searched.
  const over = await box(page).locator(".dodd-palette > :is([data-part=head], .dodd-alert)").last().boundingBox();
  const at = (await none.boundingBox()).y;
  assert.ok(Math.abs(at - (over.y + over.height)) <= 1, `the sentence is at ${at}, what stands over it ends at ${over.y + over.height}`);
  await shot("none");

  // "#" leaves the tasks alone.
  await input(page).fill("#runbook");
  await eventually(async () => assert.ok((await groups(page)).every((g) => g.startsWith("Tasks"))));
  await options(page).first().waitFor();
  // Enter opens the first, as a new step of the history.
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.searchParams.get("task") === "T-0003");
  await box(page).waitFor({ state: "detached" });
  await page.goBack();
  await page.waitForURL((u) => !u.searchParams.has("task"));
});

flow("palette.commands", {}, async ({ page, phone, go, shot }) => {
  await go("/tasks");
  await open(page, phone);
  await input(page).fill(">");
  await eventually(async () => assert.equal(await options(page).count(), 5));
  assert.deepEqual(await groups(page), ["Commands"]);
  // An option is called by what it does: the signs beside it are for the eye.
  await box(page).getByRole("option", { name: "Capture", exact: true }).waitFor();
  await shot("commands");

  await input(page).fill(">single-key");
  await eventually(async () => assert.equal(await options(page).count(), 1));
  await page.keyboard.press("Enter");
  await page.getByText("Single-key shortcuts are off", { exact: true }).waitFor();
  await open(page, phone);
  await input(page).fill(">single-key");
  await options(page).filter({ hasText: "Turn single-key shortcuts on" }).click();
  await page.getByText("Single-key shortcuts are on", { exact: true }).waitFor();

  // The list of the keys is a dialog of its own, from the search and by "?".
  await open(page, phone);
  await input(page).fill("keyboard shortcuts");
  await options(page).filter({ hasText: "Keyboard shortcuts" }).click();
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await keys.getByText("Move through a list").waitFor();
  await keys.getByLabel("Single-key shortcuts").waitFor();
  await shot("keys");
  await page.keyboard.press("Escape");
  await keys.waitFor({ state: "hidden" });
  await page.keyboard.press("?");
  await keys.waitFor();
  await page.keyboard.press("Escape");
  await keys.waitFor({ state: "hidden" });

  await open(page, phone);
  await input(page).fill(">create task");
  await options(page).filter({ hasText: "Create task" }).click();
  await page.getByRole("dialog", { name: /task/i }).waitFor();
});

flow("palette.enter", {}, async ({ page, phone, go }) => {
  await go("/tasks");
  await open(page, phone);
  const chosen = () => page.locator("#palette [role=option][aria-selected=true]").innerText();
  let answer;
  const asked = new Promise((resolve) => { answer = resolve; });
  await page.route("**/api/names**", async (route) => {
    await asked;
    await route.continue();
  });
  // A row the arrows chose stays chosen when the answer adds rows.
  await input(page).fill("re");
  await input(page).press("ArrowDown");
  const [before, count] = [await chosen(), await options(page).count()];
  answer();
  await eventually(async () => assert.ok((await options(page).count()) > count));
  assert.equal(await chosen(), before);

  // While the search is still out, a page and a command need no answer.
  await page.unroute("**/api/names**");
  await page.route("**/api/names**", () => {});
  // "feedback" names a page and a command: the arrows pass from the one to the other, and Enter runs the chosen one.
  await input(page).press("Escape");
  await open(page, phone);
  await input(page).fill("feedback");
  assert.deepEqual(await groups(page), ["Go to", "Commands"]);
  await input(page).press("ArrowDown");
  assert.equal(await input(page).getAttribute("aria-activedescendant"), "palette-option-1");
  await input(page).press("Enter");
  await page.getByRole("dialog", { name: /feedback/i }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: /feedback/i }).waitFor({ state: "detached" });
  await open(page, phone);
  await input(page).fill("feedback");
  await input(page).press("Enter");
  await page.waitForURL((u) => u.pathname === "/system" && u.searchParams.get("tab") === "feedback");
});

flow("palette.leaving", {}, async ({ page, phone, go }) => {
  await go("/tasks");
  await open(page, phone);
  await input(page).fill("jobs");
  await options(page).first().click();
  await page.waitForURL((u) => u.pathname === "/system");
  // Another page under it closes it.
  await open(page, phone);
  await page.goBack();
  await page.waitForURL((u) => u.pathname === "/tasks");
  await box(page).waitFor({ state: "detached" });
});

flow("palette.touch", { kinds: ["tablet"] }, async ({ page, go }) => {
  await go("/tasks");
  await open(page, false);
  await input(page).fill("runbook");
  await options(page).first().waitFor();
  await expectTargets(page, { scope: "#palette" });
  // The rows are no buttons to that count, so they are measured here.
  const heights = await options(page).evaluateAll((all) => all.map((o) => o.getBoundingClientRect().height));
  assert.ok(heights.every((h) => h >= 43.5), `every row has the height of a finger, the lowest has ${Math.min(...heights)}px`);
});

flow("palette.back", { kinds: ["phone"] }, async ({ page, go }) => {
  await go("/tasks");
  await escapeIsBack(page);
  const at = page.url();
  // With the field empty and focused, then with words in it and the results focused. The key is hidden from the page, so
  // the browser makes its own close request of it, as Android does of Back. In a filled field the browser would only empty it.
  for (const words of ["", "jobs"]) {
    await open(page, true);
    if (words) {
      await input(page).fill(words);
      await page.locator("#palette-results").focus();
    }
    await page.keyboard.press("Escape");
    await box(page).waitFor({ state: "detached" });
    assert.equal(page.url(), at);
  }
});

flow("palette.failures", {}, async ({ page, phone, go, shot }) => {
  await go("/tasks");
  await open(page, phone);
  // A slow answer is said to be on its way, and a failed one is no empty result.
  let answer;
  const asked = new Promise((resolve) => { answer = resolve; });
  await page.route("**/api/names**", async (route) => {
    await asked;
    await route.fulfill({ status: 500, json: { error: "The index is busy" } });
  });
  await input(page).fill("runbook");
  await eventually(async () => assert.equal(await box(page).locator("[role=status][aria-live]").textContent(), "Searching…"));
  answer();
  await box(page).getByText("The search can't be asked: The index is busy").waitFor();
  await page.waitForTimeout(400); // the count is said a moment after the answer
  assert.doesNotMatch(await box(page).locator("[role=status][aria-live]").textContent(), /No matches/);
  await shot("not-asked");
  await page.unroute("**/api/names**");
  await page.waitForTimeout(600); // a press at once is taken for the second of a double-click
  await box(page).getByRole("button", { name: "Retry" }).click();
  await options(page).first().waitFor();

  await input(page).fill("nothing-like-it");
  // The made-up workspace has a damaged job, so the answer says that not all of it was searched.
  await box(page).getByText("Nothing found in what can be searched.").waitFor();
  await box(page).getByText("Some of this can't be searched: Jobs").waitFor();
  assert.equal(await options(page).count(), 0);

  // One Escape closes, with words in the field too.
  await input(page).press("Escape");
  await box(page).waitFor({ state: "detached" });
});

flow("palette.forced-colours", { kinds: ["desktop"] }, async ({ page, go }) => {
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ forcedColors: "active", colorScheme });
    await go("/tasks");
    await open(page);
    await input(page).fill("runbook");
    await eventually(async () => assert.ok((await groups(page)).includes("Tasks")));
    const { Highlight, HighlightText } = await systemColours(page);
    const row = page.locator("#palette [role=option][aria-selected=true]");
    for (const part of [row, row.locator("svg")]) assert.equal((await drawn(part)).color, HighlightText, colorScheme);
    assert.equal((await drawn(row)).backgroundColor, Highlight, colorScheme);
    assert.notEqual((await drawn(page.locator("#palette [role=option][aria-selected=false]"))).backgroundColor, Highlight, colorScheme);
  }
});

// The made-up workspace has a damaged job, so an alert stands over the results. In a low window it took all of their room.
flow("palette.low", { kinds: ["desktop"] }, async ({ page, go }) => {
  for (const size of [...LOW, { width: 1280, height: 200 }]) {
    const at = `${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await go("/tasks");
    await open(page);
    await input(page).fill("e");
    const alert = box(page).locator(".dodd-alert"), list = page.locator("#palette-results"), chosen = page.locator("#palette [role=option][aria-selected=true]");
    await alert.waitFor();
    const whole = async (locator, name) => {
      const share = await locator.evaluate((e) => { const b = e.getBoundingClientRect(), n = Math.floor(b.height) - 2; return Array.from({ length: n }, (_, i) => e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + 1.5 + i))).filter(Boolean).length / n; });
      assert.ok(share > 0.95, `${at}: ${Math.round(share * 100)}% of ${name} is seen`);
    };
    await eventually(() => whole(chosen, "the first result"));
    const room = await list.boundingBox();
    assert.ok(room.height >= 88 && room.y + room.height <= size.height + 1, `${at}: the results have ${room.height}px`);
    await page.mouse.move(size.width / 2, room.y + room.height / 2);
    await page.mouse.wheel(0, 120);
    await eventually(async () => assert.ok(await list.evaluate((e) => e.scrollTop) > 0, `${at}: the wheel moves the results`));
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown");
    await whole(chosen, "the chosen result");
    await whole(input(page), "the field");
    // What can't be searched is read by scrolling in it, to its last line.
    const seen = await alert.boundingBox();
    assert.ok(seen.height >= 40, `${at}: the alert has ${seen.height}px`);
    await page.mouse.move(size.width / 2, seen.y + seen.height / 2);
    await page.mouse.wheel(0, 1000);
    await eventually(async () => assert.ok(await alert.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop) <= 1, `${at}: the end of the alert`));
    await whole(input(page), "the field");
  }
});
