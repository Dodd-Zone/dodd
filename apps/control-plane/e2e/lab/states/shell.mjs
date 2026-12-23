// S01 to S05 and S08 to S12, the parts around every page: menu, top bar, Search, Capture, More, messages, what stands there when a page is
// missing or breaks, the tab's title and the old addresses. They are opened over the tasks of frame 0035.
import fs from "node:fs";
import path from "node:path";
import { openRow, panel, settled } from "../../lib/record.mjs";
import { addQuestion } from "../../fixtures/review.mjs";
import { fileOf, MINE, writeAround, writeTasks } from "../../fixtures/tasks.mjs";

const TITLE = "Retry failed payouts after bank timeout";
const OTHER = "Verify dead-letter queue alert threshold";
const NOTE = "Ask the bank which hours it answers in";
const wide = (page) => page.viewportSize().width > 760;
const button = (at, name) => at.getByRole("button", { name, exact: true });
/** What has just come refuses a press, and with the clock standing still a click looks like the second one of a double click. */
const press = async (page, at, name) => {
  await button(at, name).waitFor();
  await settled(page);
  await button(at, name).press("Enter");
};
const write = ({ ws, root }) => { writeTasks(ws); writeAround(ws, path.join(root, "home", "claude_config_dir")); };
const inFile = (file, from, to) => {
  const text = fs.readFileSync(file, "utf8");
  if (!text.includes(from)) throw new Error(`${path.basename(file)} does not say ${JSON.stringify(from)}`);
  fs.writeFileSync(file, text.replace(from, () => to));
};
/** Nothing is changed at this address any more; with `reads` nothing is read there either. */
const fails = (page, at, error, { reads = false } = {}) => page.route((url) => url.pathname === at, (route) => (!reads && route.request().method() === "GET" ? route.fallback() : route.fulfill({ status: 500, json: { error } })));

// ---- the menu --------------------------------------------------------------------------------------------
const named = (name, instance) => ({ put }) => put("dodd.config.yaml", `moduleRoots: []\nidentity:\n  name: ${name}\n  initials: AL\ninstance:\n  name: ${instance}\n`);
const NAME = "Maximiliana-Konstantina Featherstonehaugh-Papadimitriou of the Northern Islands";
const INSTANCE = "a-name-that-goes-on-for-as-long-as-anybody-could-type-it-without-a-space";
/** In the menu, on a phone at Review's tab. */
const badge = (state) => (page) => page.locator(`[data-page="review"] .dodd-count-badge[data-state="${state}"]`);
const more = async (page) => {
  await page.locator('.dodd-phone-tabs [data-action="more"]').click();
  await page.getByRole("dialog", { name: "More" }).waitFor();
};

export const S01 = {
  url: "/tasks",
  write: (kit) => {
    write(kit);
    named("Avery Lane", "made-up")(kit);
    for (const [i, question] of ["Which port does the ORBIT preview use?", "Does KITE keep its old logo?", "Who signs the NOVA export?"].entries()) addQuestion(kit.ws, `menu${i}`, question);
  },
  states: {
    default: { expect: [badge("exact"), (page) => (wide(page) ? page.getByText("Instance: made-up") : page.locator(".dodd-phone-tabs"))] },
    folded: { only: "wide", act: ({ page }) => button(page.locator(".dodd-rail"), "Collapse sidebar").click(), expect: [(page) => page.locator('.dodd-rail[data-state="collapsed"]'), badge("exact")] },
    "count-partial": { change: ({ put }) => put(".dodd/feedback", ""), expect: badge("partial") },
    "long-names": { change: named(NAME, INSTANCE), act: ({ page }) => (wide(page) ? undefined : more(page)), expect: [new RegExp(`^${NAME}`), (page) => page.getByText(wide(page) ? `Instance: ${INSTANCE}` : "Refresh this page")] },
    "short-window": {
      only: "wide", height: 360,
      // The menu is higher than the window, and its foot can still be reached.
      act: async ({ page }) => {
        await page.waitForFunction(() => { const menu = document.querySelector(".dodd-rail"); return menu.scrollHeight > menu.clientHeight; });
        await button(page.locator(".dodd-rail"), "Feedback").focus();
        await page.waitForFunction(() => document.querySelector(".dodd-rail").scrollTop > 0);
      },
      expect: (page) => button(page.locator(".dodd-rail"), "Feedback").and(page.locator(":focus")),
    },
  },
};

// ---- the top bar -----------------------------------------------------------------------------------------
const LONG = `${"A title that goes on for as long as anybody could type it ".repeat(3)}to its end`;

export const S02 = {
  url: "/tasks",
  write,
  states: {
    default: { expect: [(page) => page.locator('.dodd-tabs [data-page="tasks"][aria-current="page"]'), (page) => page.locator('.dodd-tabs [data-page="roadmaps"]')] },
    "many-tabs": "the same as default: Work has the most tabs, five",
    "full-page": { url: `/tasks/${MINE}`, expect: [(page) => (wide(page) ? page.locator(".dodd-trail [data-part=current]").filter({ hasText: TITLE }) : page.locator(".topbar [data-part=back]")), (page) => page.getByRole("heading", { level: 1, name: TITLE })] },
    "long-trail": {
      only: "wide", url: `/tasks/${MINE}`,
      change: ({ ws }) => {
        inFile(fileOf(ws, 4), `title: "${TITLE}"`, `title: "${LONG}"`);
        inFile(path.join(ws, "content", "missions", "payouts-reliability", "README.md"), "title: Payouts reliability", `title: Payouts reliability, ${LONG}`);
      },
      expect: (page) => page.locator(".dodd-trail [data-part=current]").filter({ hasText: LONG }),
    },
  },
};

// ---- Search ----------------------------------------------------------------------------------------------
const search = (words) => async ({ page }) => {
  if (wide(page)) await page.keyboard.press("Control+k");
  else {
    await more(page);
    await page.getByRole("button", { name: "Search, jump or run a command" }).click();
  }
  await page.locator("#palette-input").fill(words);
};
const group = (name) => (page) => page.locator("#palette-results .palette-group").getByText(name, { exact: true });
const result = (name) => (page) => page.locator("#palette-results").getByRole("option", { name });

export const S03 = {
  url: "/tasks",
  write,
  states: {
    default: { act: search("payout"), expect: [group("Tasks"), group("Library"), result(TITLE)] },
    "empty-query": { act: search(""), expect: [group("Commands"), group("Go to"), group("Tasks"), group("Library")] },
    "nothing-found": { act: search("a word that is nowhere"), expect: "No matches. Try fewer words, or # to search tasks." },
    tags: { act: search("# payout"), expect: [result(TITLE), group("Tasks")], never: [group("Library"), group("Commands")] },
    commands: { act: search("> "), expect: [result("Create task"), group("Commands")], never: [group("Go to"), group("Tasks")] },
    "source-unreadable": "waits for the new command palette (RD-69): today's leaves out what it can't read and does not say so",
  },
};

// ---- Capture ---------------------------------------------------------------------------------------------
const capture = async (page) => {
  await (wide(page) ? button(page.locator(".topbar"), "Capture") : page.locator('.dodd-phone-tabs [data-action="capture"]')).press("Enter");
  await page.locator("#capture-text").waitFor();
};
const noted = (then = () => {}) => async ({ page }) => {
  await capture(page);
  await page.locator("#capture-text").fill(NOTE);
  await then(page);
};
const kept = (page) => page.locator("#capture-text").filter({ hasText: NOTE });

export const S04 = {
  url: "/tasks",
  write,
  states: {
    default: { act: ({ page }) => capture(page), expect: ["What is on your mind?", "Payments platform", (page) => page.locator("#capture-submit:disabled")] },
    "kept-text": {
      act: noted(async (page) => {
        await page.keyboard.press("Escape");
        await page.locator("#capture").waitFor({ state: "detached" });
        await capture(page);
      }),
      expect: kept,
    },
    "discard-asked": { act: noted((page) => page.locator("#capture-cancel").press("Enter")), expect: ["Discard what you typed?", "Keep editing"] },
    "save-fails": {
      act: noted(async (page) => { await fails(page, "/api/inbox", "The note can't be written now (EACCES)."); await page.locator("#capture-submit").press("Enter"); }),
      expect: ["Not saved", `The note can't be written now (EACCES). It is not among the waiting notes of the Inbox. The note is back in the box: “${NOTE}”`],
    },
    "not-known": {
      act: noted(async (page) => { await fails(page, "/api/inbox", "The Inbox can't be reached now.", { reads: true }); await page.locator("#capture-submit").press("Enter"); }),
      expect: ["Not known if saved", /the Inbox can't be read\. The note is kept here\.$/],
    },
    saved: { once: true, act: noted((page) => page.locator("#capture-submit").press("Enter")), expect: `Saved to Inbox: ${NOTE}` },
    "full-form": { act: ({ page }) => capture(page).then(() => page.locator("#capture-more").press("Enter")), expect: ["Capture new item", "Destination"] },
    "keyboard-open": "not on this page: the browser of the tests has no keyboard on the screen, so it is looked at on a phone (RD-71)",
  },
};

// ---- More ------------------------------------------------------------------------------------------------
const last = (page) => page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "Task settings" });

export const S05 = {
  url: "/tasks",
  only: "phone",
  write,
  states: {
    default: { act: ({ page }) => more(page), expect: ["Refresh this page", "Versions and updates", /^Avery Lane · Owner/] },
    end: {
      act: async ({ page }) => { await more(page); await last(page).focus(); await page.locator(".phone-more").evaluate((sheet) => { sheet.scrollTop = sheet.scrollHeight; }); },
      expect: (page) => last(page).and(page.locator(":focus")),
    },
    "signed-out": "waits for the new More sheet (RD-69): today's does not know that somebody is signed out",
  },
};

// ---- messages --------------------------------------------------------------------------------------------
const toast = (page, text) => page.locator(".dodd-toasts [data-part=toast]").filter({ hasText: text });
const trashed = (title) => (page) => toast(page, `“${title}” is in the trash`);
const remove = async (page, title) => {
  await press(page, panel(page), "Delete");
  await press(page, panel(page), "Move to trash");
  await trashed(title)(page).waitFor();
  await panel(page).waitFor({ state: "detached" });
};

export const S08 = {
  url: `/tasks?task=${MINE}`,
  write,
  states: {
    default: { once: true, act: ({ page }) => remove(page, TITLE), expect: [trashed(TITLE), (page) => button(page.locator(".dodd-toasts"), "Undo")] },
    "with-undo": "the same as default",
    "two-at-once": { once: true, act: async ({ page }) => { await remove(page, TITLE); await openRow(page, OTHER); await remove(page, OTHER); }, expect: [trashed(TITLE), trashed(OTHER)] },
    "with-open": {
      once: true, url: "/tasks?create=1",
      act: async ({ page }) => {
        const dialog = page.getByRole("dialog", { name: "Create task" });
        await dialog.getByRole("textbox", { name: /^Title/ }).fill(NOTE);
        let answer;
        const gate = new Promise((done) => { answer = done; });
        await page.route((url) => url.pathname === "/api/tasks", async (route) => { await gate; await route.continue().catch(() => {}); });
        await button(dialog, "Create task").press("Enter");
        await button(dialog, "Creating…").waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
        answer();
      },
      expect: [(page) => toast(page, /Created T-\d+/), (page) => button(page.locator(".dodd-toasts"), "Open"), (page) => page.locator(".dodd-row").filter({ hasText: NOTE })],
    },
    failed: {
      once: true,
      act: async ({ page }) => {
        await remove(page, TITLE);
        await fails(page, "/api/tasks/trash", "The file can't be moved now (EBUSY).");
        await press(page, page.locator(".dodd-toasts"), "Undo");
      },
      expect: (page) => page.locator('.dodd-toasts [data-tone="error"]').filter({ hasText: `“${TITLE}” is still in the trash: The file can't be moved now (EBUSY).` }),
    },
  },
};

// ---- a page that is missing ------------------------------------------------------------------------------
export const S09 = {
  url: "/taks",
  write,
  states: {
    default: { expect: ["This address does not match a page", "Go to Overview"] },
    "typing-error": "the same as default",
    "old-address": "not on this page: every old address leads on to its new one (S12)",
    "deleted-record": { url: `/tasks/${MINE}`, change: ({ remove: take }) => take("content/tasks/T-0004-task.md"), expect: ["This task does not exist any more.", "All tasks"] },
    project: { url: "/projects/GONE", expect: ["No project called “GONE”", "All projects"] },
    roadmap: { url: "/roadmaps/gone", expect: ["No roadmap called “gone”. It may have been renamed or deleted.", "All roadmaps"] },
    "pack-page": { url: "/packs/gone/page", expect: ["No installed pack has this page", "Open Versions and updates"] },
  },
};

// ---- a page that breaks ----------------------------------------------------------------------------------
/** The list of the tasks breaks when the browser draws it: whatever piece of the script brings it, it comes changed. */
const brokenPage = (page) => page.addInitScript(() => {
  const mistake = () => { throw new Error("A made-up mistake in this page"); };
  const changed = new WeakSet();
  const all = (self.webpackChunk_N_E = []);
  let { push } = all;
  // The app puts its own `push` in this place, and keeps the one that it finds there.
  Object.defineProperty(all, "push", {
    set: (own) => { push = own; },
    get: () => { const now = push; return (piece) => {
      if (!changed.has(piece)) for (const [id, make] of Object.entries(piece[1])) piece[1][id] = (module, ...rest) => {
        make(module, ...rest);
        if (module.exports && Object.hasOwn(module.exports, "TasksList")) module.exports = Object.create(module.exports, { TasksList: { value: mistake } });
      };
      changed.add(piece);
      return now.call(all, piece);
    }; },
  });
});
/** The frame writes the date at the foot of More, and can't. */
const brokenFrame = (page) => page.addInitScript(() => { Date.prototype.toLocaleDateString = () => { throw new Error("A made-up mistake in the frame"); }; });

export const S10 = {
  url: "/tasks",
  write,
  states: {
    default: { before: brokenPage, breaks: "A made-up mistake in this page", expect: ["This page could not be shown", "Go to Overview"] },
    "one-page": "the same as default",
    "whole-app": { before: brokenFrame, expect: ["The dashboard could not start this page", "Reload from Overview"] },
    "not-reachable": "waits for a word on a dashboard that does not answer (RD-70)",
    restarting: "the same as restart of P28",
  },
};

// ---- the title of the tab --------------------------------------------------------------------------------
const called = (title) => ({ page }) => page.waitForFunction((wanted) => document.title === wanted, title);
const row = (title) => (page) => page.locator(".dodd-row").filter({ hasText: title });

export const S11 = {
  url: "/tasks",
  write,
  states: {
    default: { act: called("Work · Tasks · Dodd"), expect: row(OTHER) },
    "record-title": { url: `/tasks?task=${MINE}`, act: called(`${TITLE} · Work · Tasks · Dodd`), expect: (page) => panel(page).getByText(TITLE) },
    "with-count": "waits for a title that has a count (RD-70)",
  },
};

// ---- old addresses ---------------------------------------------------------------------------------------
/** Where the page is now, without the server's name. */
const leadsTo = (address) => ({ page }) => page.waitForFunction((wanted) => location.pathname + location.search === wanted, address);

export const S12 = {
  url: "/library/next",
  write,
  states: {
    default: { act: leadsTo("/tasks"), expect: row(OTHER) },
    "with-filter": { url: "/activity?days=30&area=decision", act: leadsTo("/activity?since=30d&type=review"), expect: (page) => page.getByRole("heading", { name: "Activity" }) },
    "with-record": { url: `/?task=${MINE}`, act: leadsTo(`/tasks?task=${MINE}`), expect: (page) => panel(page).getByText("Confirm exponential backoff") },
    "unknown-value": { url: "/pulse?status=nonsense", act: leadsTo("/system?status=nonsense"), expect: (page) => page.getByRole("heading", { name: "System" }) },
  },
};
