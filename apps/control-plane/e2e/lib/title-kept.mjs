// A new title whose save failed is not lost without a question, whatever the record is: specs 32 (notes) and 39 (tasks).
import assert from "node:assert/strict";
import { links } from "./list-page.mjs";
import { eventually } from "./page.mjs";
import { heading, panel, settled } from "./record.mjs";

const asksToLeave = (page) => page.getByRole("alertdialog", { name: "Leave without saving?" });
/** In the header: a note's form for a task has a field of that name, too. */
const titleField = (page) => panel(page).locator("[data-part=edit] > textarea");
const rowOf = (page, name) => links(page).filter({ hasText: name }).first();
const LEAVES = {
  "another row": (page, other) => rowOf(page, other).click(),
  closing: (page) => panel(page).getByRole("button", { name: "Close panel" }).click(),
  Back: (page) => page.evaluate(() => history.back()),
};
const hasFocus = (at, words) => eventually(async () => assert.equal(await at.evaluate((e) => e === document.activeElement), true, words));

/** Opens the record with a click, and types `text` as its title. */
async function typeTitle(page, name, text) {
  await rowOf(page, name).click();
  await heading(page).filter({ hasText: name }).waitFor();
  await settled(page);
  await panel(page).locator("[data-part=rename]").click();
  await page.keyboard.type(text);
}

/** How a save can fail: `fail` before Enter, `mend` before the record is left. */
const FAILURES = {
  "changed elsewhere": { fail: ({ theirs }) => theirs(), says: /The title is now “Theirs”/ },
  "error 500": {
    fail: ({ page, writes }) => page.route(writes, (route) => (route.request().method() === "GET" ? route.fallback() : route.fulfill({ status: 500, json: { error: "The file is locked" } }))),
    mend: ({ page, writes }) => page.unroute(writes),
    says: /Could not save the title: The file is locked/,
  },
  "no connection": { fail: ({ page }) => page.context().setOffline(true), mend: ({ page }) => page.context().setOffline(false), says: /Could not save the title/ },
};

/** Every failure with every way out: `for (const [failure, way] of TITLE_LOSSES)`. */
export const TITLE_LOSSES = Object.keys(FAILURES).flatMap((failure) => Object.keys(LEAVES).map((way) => [failure, way]));

/**
 * After a failed save leaving asks, again after typing on; "Keep editing" keeps the text, "Discard changes" drops it and sends nothing.
 * `name`, `other`: the titles of two rows. `writes`: matches the address that saves the title. `theirs`: writes the title "Theirs" into the file.
 * `restore`: writes the file as it was. `stored`: what is in the file.
 */
export async function expectTitleKept(page, go, [failure, way], { url, name, other, writes, theirs, restore, stored }) {
  const { fail, mend, says } = FAILURES[failure], leave = LEAVES[way], asks = asksToLeave(page), field = titleField(page);
  await go(url);
  await typeTitle(page, name, "Mine");
  try {
    await fail({ page, writes, theirs });
    await field.press("Enter");
    await panel(page).getByRole("alert").filter({ hasText: says }).waitFor();
    const sent = [];
    page.on("request", (r) => { if (r.method() !== "GET" && writes(new URL(r.url()))) sent.push(r.method()); });
    const before = stored(), open = page.url();

    await leave(page, other);
    await asks.waitFor({ timeout: 5_000 }).catch(() => assert.fail(`the title was dropped without a question: ${page.url()}`));
    await asks.getByRole("button", { name: "Keep editing" }).click();
    await asks.waitFor({ state: "detached" });
    assert.deepEqual([page.url(), await field.inputValue()], [open, "Mine"], "Keep editing keeps the record and the text");
    // As after every question: the focus is on the control that asked, and Back is none.
    await hasFocus(way === "another row" ? rowOf(page, other) : way === "closing" ? panel(page).getByRole("button", { name: "Close panel" }) : field, "the focus after Keep editing");
    const described = await field.evaluate((e) => (e.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" | "));
    assert.match(described, says, "the field is described by what went wrong");
    assert.match(described, /Only Enter saves this title now\./, "and by what saves it");

    await field.focus();
    await page.keyboard.press("End");
    await page.keyboard.type(" more");
    await settled(page);
    await leave(page, other);
    await asks.waitFor();
    await mend?.({ page, writes });
    await asks.getByRole("button", { name: "Discard changes" }).click();
    if (way === "another row") {
      await heading(page).filter({ hasText: other }).waitFor();
      await hasFocus(heading(page), "the focus after Discard changes");
    } else {
      await panel(page).waitFor({ state: "detached" });
      await hasFocus(rowOf(page, failure === "changed elsewhere" ? "Theirs" : name), "the focus after Discard changes");
    }
    await settled(page);
    assert.deepEqual([await asks.count(), sent, stored()], [0, [], before], "one question, and nothing is sent");
  } finally {
    await mend?.({ page, writes });
    restore();
  }
}

/** A title that is saved asks nothing, also not for a moment; one that is still on its way when the record is left asks nothing either, and says so if it fails then. */
export async function expectNoQuestion(page, go, { url, name, other, writes, restore, stored }) {
  try {
    await go(url);
    await page.evaluate(() => {
      window.questions = 0;
      new MutationObserver(() => { if (document.querySelector("[role=alertdialog]")) window.questions++; }).observe(document.body, { childList: true, subtree: true });
    });
    let release, gate;
    const hold = () => { gate = new Promise((done) => { release = done; }); };
    let answer = (route) => route.continue();
    await page.route(writes, async (route) => {
      if (route.request().method() === "GET") return route.fallback();
      await gate;
      await answer(route).catch(() => {});
    });
    // Enter, and the record is left while the save is on its way.
    hold();
    await typeTitle(page, name, "Mine");
    await titleField(page).press("Enter");
    await panel(page).locator("textarea[aria-busy=true]").waitFor();
    await LEAVES["another row"](page, other);
    await heading(page).filter({ hasText: other }).waitFor();
    release();
    await eventually(() => assert.match(stored(), /title: "?Mine"?/));
    await rowOf(page, "Mine").waitFor();
    // Leaving the field saves, too, and the same way out goes on.
    await settled(page);
    hold();
    release();
    await typeTitle(page, "Mine", "Mine again");
    await LEAVES.closing(page);
    await panel(page).waitFor({ state: "detached" });
    await eventually(() => assert.match(stored(), /title: "?Mine again"?/));
    await rowOf(page, "Mine again").waitFor();
    // It fails once the record is left: a message names the record and says why.
    await settled(page);
    hold();
    answer = (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } });
    await typeTitle(page, "Mine again", "Too late");
    await titleField(page).press("Enter");
    await panel(page).locator("textarea[aria-busy=true]").waitFor();
    await LEAVES["another row"](page, other);
    await heading(page).filter({ hasText: other }).waitFor();
    release();
    await page.locator(".dodd-toasts [data-part='toast']").filter({ hasText: "Could not save the title of “Mine again”: The file is locked" }).waitFor();
    assert.equal(await page.evaluate(() => window.questions), 0);
    assert.match(stored(), /title: "?Mine again"?/);
  } finally {
    restore();
  }
}

/** Changed elsewhere, and somebody types the title from before again: it is asked about like any other, and Enter saves it. */
export async function expectOldTitleBack(page, go, { url, name, other, theirs, restore, stored }) {
  try {
    await go(url);
    await typeTitle(page, name, "Mine");
    theirs();
    const field = titleField(page);
    await field.press("Enter");
    await panel(page).getByRole("alert").filter({ hasText: "The title is now “Theirs”" }).waitFor();
    await field.fill(name);
    await LEAVES["another row"](page, other);
    await asksToLeave(page).getByRole("button", { name: "Keep editing" }).click();
    await asksToLeave(page).waitFor({ state: "detached" });
    assert.equal(await field.inputValue(), name);
    await field.press("Enter");
    await field.waitFor({ state: "detached" });
    assert.ok(stored().includes(name), "Enter saves it");
  } finally {
    restore();
  }
}
