// S01, S02, S04, S05 and S08 to S12, the parts around every page: menu, top bar, Capture, More, messages, what stands there when a page
// is missing or breaks, the tab's title and the old addresses. They are opened over the tasks of frame 0035. Search (S03) is palette.mjs.
import fs from "node:fs";
import path from "node:path";
import { openRow, panel, settled } from "../../lib/record.mjs";
import { broken, IN_FRAME, IN_PAGE } from "../../fixtures/broken.mjs";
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
    // The owner's and the instance's name stand in the menu, which a phone has not.
    "long-names": { only: "wide", change: named(NAME, INSTANCE), expect: [new RegExp(`^${NAME}`), `Instance: ${INSTANCE}`] },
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
    default: { act: ({ page }) => capture(page), expect: [(page) => page.getByPlaceholder("What is on your mind?"), "If you close without saving, the text stays here."] },
    "kept-text": {
      act: noted(async (page) => {
        await page.keyboard.press("Escape");
        await page.locator("#capture").waitFor({ state: "detached" });
        await capture(page);
      }),
      expect: kept,
    },
    "save-fails": {
      act: noted(async (page) => { await fails(page, "/api/inbox", "The note could not be written to the Inbox folder: Dodd isn't allowed to write there. Check that the folder can be written to, then save again."); await page.locator("#capture-text").press("Control+Enter"); }),
      expect: ["The note could not be written to the Inbox folder: Dodd isn't allowed to write there. Check that the folder can be written to, then save again. It is not among the waiting notes of the Inbox. Your text is still here.", kept],
    },
    "not-known": {
      act: noted(async (page) => { await fails(page, "/api/inbox", "The Inbox can't be reached now.", { reads: true }); await page.locator("#capture-text").press("Control+Enter"); }),
      expect: [/It isn't known whether the note was saved, and the Inbox can't be read\./, kept],
    },
    saved: { once: true, act: noted((page) => page.locator("#capture-text").press("Control+Enter")), expect: "Saved to Inbox" },
    "keyboard-open": "not on this page: the browser of the tests has no keyboard on the screen, so it is looked at on a phone (RD-71)",
  },
};

// ---- More ------------------------------------------------------------------------------------------------
export const S05 = {
  url: "/tasks",
  only: "phone",
  write,
  states: {
    default: { act: ({ page }) => more(page), expect: ["Projects", "Task settings", "Search", "Feedback"] },
    "signed-out": "not on this page: not built, since nothing in the dashboard knows that somebody is signed out, and the sheet asks it for nothing (its rows are links and buttons)",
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
      expect: [(page) => toast(page, `Created “${NOTE}”`), (page) => button(page.locator(".dodd-toasts"), "Open"), (page) => page.locator(".dodd-row").filter({ hasText: NOTE })],
    },
    failed: {
      once: true,
      act: async ({ page }) => {
        await remove(page, TITLE);
        await fails(page, "/api/tasks/trash", "The task's file can't be moved out of the trash now, because another program uses the file. Try again in a moment.");
        await press(page, page.locator(".dodd-toasts"), "Undo");
      },
      expect: [(page) => page.locator('.dodd-toasts [data-tone="error"]').filter({ hasText: `“${TITLE}” is still in the trash: The task's file can't be moved out of the trash now, because another program uses the file. Try again in a moment.` }), (page) => button(page.locator(".dodd-toasts"), "Retry")],
    },
  },
};

// ---- a page that is missing ------------------------------------------------------------------------------
export const S09 = {
  url: "/taks",
  write,
  states: {
    default: { expect: ["There is no page at “/taks”: it may have moved, or the address has a typing error.", "Go to Overview"] },
    "typing-error": "the same as default",
    "old-address": "not on this page: every old address leads on to its new one (S12)",
    "deleted-record": { url: `/tasks/${MINE}`, change: ({ remove: take }) => take("content/tasks/T-0004-task.md"), expect: ["This task is not there any more.", "All tasks"] },
    project: { url: "/projects/GONE", expect: ["No project called “GONE”. It may have been renamed or removed.", "All projects"] },
    roadmap: { url: "/roadmaps/gone", expect: ["No roadmap called “gone”. It may have been renamed or deleted.", "All roadmaps"] },
    "pack-page": { url: "/packs/gone/page", expect: ["There is no page “page” in a pack “gone”. Either may have been renamed or removed.", "Look in Versions and updates"] },
  },
};

// ---- a page that breaks ----------------------------------------------------------------------------------
export const S10 = {
  url: "/tasks",
  write,
  states: {
    default: { before: broken("TasksList", IN_PAGE), breaks: IN_PAGE, expect: [/^Dodd could not show this page\. /, "Go to Overview"] },
    "one-page": "the same as default",
    details: { before: broken("TasksList", IN_PAGE), breaks: IN_PAGE, act: ({ page }) => page.locator("summary").filter({ hasText: "Details" }).click(), expect: [IN_PAGE, "Copy details"] },
    "whole-app": { before: broken("Shell", IN_FRAME), breaks: IN_FRAME, expect: [/^Dodd could not show this page\. .* restart Dodd on its computer/, "Go to Overview"] },
    // Without a network, which is the same for the page as a dashboard that is gone. The process itself is stopped in specs/46-server-away.
    "not-reachable": {
      act: async ({ page, ctx }) => { await row(OTHER)(page).waitFor(); await ctx.setOffline(true); await page.locator('.dodd-tabs [data-page="roadmaps"]').click(); },
      expect: ["Dodd isn't answering. If it doesn't come back in a minute, start Dodd again.", (page) => button(page.locator(".dodd-toasts"), "Retry")],
    },
    "not-reachable-typed": {
      url: "/inbox",
      act: async ({ page, ctx }) => { await capture(page); await page.locator("#capture-text").fill(NOTE); await ctx.setOffline(true); await page.locator("#capture-text").press("Control+Enter"); },
      expect: ["It isn't known whether the note was saved. Dodd isn't answering. What you typed is still here. If it doesn't come back in a minute, start Dodd again. Then press Save: the Inbox is read first.", kept],
    },
    "not-reachable-broken": {
      before: broken("TasksList", IN_PAGE), breaks: IN_PAGE,
      act: async ({ page, ctx }) => { await ctx.setOffline(true); await press(page, page.locator(".dodd-error-page"), "Retry"); },
      expect: ["Dodd could not show this page. Nothing that was saved has changed. Dodd isn't answering. If it doesn't come back in a minute, start Dodd again.", "Go to Overview"],
    },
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
    "with-filter": { url: "/activity?days=30&area=decision", act: leadsTo("/activity?since=30d&type=review"), expect: (page) => page.getByRole("heading", { name: "Feed", level: 1 }) },
    "with-record": { url: `/?task=${MINE}`, act: leadsTo(`/tasks?task=${MINE}`), expect: (page) => panel(page).getByText("Confirm exponential backoff") },
    "unknown-value": { url: "/pulse?status=nonsense", act: leadsTo("/system?status=nonsense"), expect: (page) => page.getByRole("heading", { name: "Jobs", level: 1 }) },
  },
};
