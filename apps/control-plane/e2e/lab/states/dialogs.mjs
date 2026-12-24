// S07, every question that is asked before something happens, and every notice in the same dialog, over the pages they come from. Nothing
// here deletes, runs, updates or restarts anything: a state ends at the question, or answers the request itself. Dialogs with a form have
// rows of their own (P07, P16, S04, S06).
import { settled } from "../../lib/record.mjs";
import { MINE } from "../../fixtures/tasks.mjs";
import { approveApp } from "../../fixtures/own-tabs.mjs";
import { writeUpdate } from "../../fixtures/versions.mjs";
import { P09 } from "./task-settings.mjs";
import { P10 } from "./missions.mjs";
import { P14 } from "./inbox.mjs";
import { P20 } from "./project-settings.mjs";
import { P21 } from "./project-own-tabs.mjs";
import { P16 } from "./projects.mjs";
import { P02, P03 } from "./review.mjs";
import { P22 } from "./library.mjs";
import { P23 } from "./lessons.mjs";
import { P06 } from "./task.mjs";
import { P27 } from "./jobs.mjs";
import { P28 } from "./versions.mjs";
import { P30 } from "./feedback-list.mjs";

const wide = (page) => page.viewportSize().width > 760;
const panel = (page) => page.locator(".dodd-panel");
const dialog = (page) => page.getByRole("alertdialog");
const button = (at, name) => at.getByRole("button", { name, exact: typeof name === "string" });
/** What has just come refuses a press, and with the clock standing still a click looks like the second one of a double click. */
const press = async (page, at, name) => {
  await button(at, name).first().waitFor();
  await settled(page);
  await button(at, name).first().press("Enter");
};
/** What decides about an item of Review. */
const bar = (page) => panel(page).getByRole("group", { name: "Decision" });
/** Only the text of an issue is read from the dashboard. A press that would post it is refused. */
const onlyRead = (page) => page.route("**/api/proposals", (route) => (route.request().postDataJSON()?.action === "preview" ? route.fallback() : route.abort()));
const posting = (name) => async ({ page }) => {
  await press(page, bar(page), "Open an issue");
  await panel(page).getByRole("heading", { name: "What would be posted in acme/orbit" }).waitFor();
  await press(page, bar(page), name);
};
/** Another choice of a list, with the keys. */
const choose = async (page, list, option) => {
  await list.waitFor();
  await settled(page);
  await list.press("Enter");
  await page.getByRole("option", { name: option, exact: true }).click();
};
/** In the app's own dialog: the title and the two buttons of the question. */
const asks = (title, yes, no = "Cancel") => [(page) => dialog(page).getByText(title, { exact: true }), (page) => button(dialog(page), yes), (page) => button(dialog(page), no)];
/** A notice in the app's own dialog: its title, and what it says. */
const tells = (title, ...said) => [title, ...said].map((what, i) => (page) => { const at = page.getByRole("dialog", { name: title, exact: true }); return i ? at.getByText(what) : at; });
/** The question in the page, with its button. */
const inPage = (question, yes, at = (page) => page) => [question, (page) => button(at(page), yes)];

const trash = (title) => `Move “${title}” to trash? You can restore it in Task settings.`;
const TRASH = trash("Retry failed payouts after bank timeout"), NOTE = "Ask the NOVA accountant about reverse charge for services";
const askDelete = (page) => press(page, panel(page), "Delete");
/** The task's delete is asked and answered with yes; `answer` is what the dashboard makes of it. */
const deleted = (answer) => async ({ page }) => {
  await page.route("**/api/tasks/T-0004", (route) => (route.request().method() === "DELETE" ? answer(route) : route.fallback()));
  await askDelete(page);
  await press(page, panel(page), "Move to trash");
};

/** The dashboard's answer to a job that somebody starts on the staging copy. */
const staging = (page) => page.route("**/api/jobs/*/trigger", (route) => route.fulfill({ status: 409, json: { error: "This is the staging dashboard: the job runs against the staging copy, but anything it sends (messages, API writes, Claude tokens) is real.", staging: true } }));
const LOST = { status: 422, json: { error: "The comments would be lost.", code: "comments", mtime: 1 } };
/** Answers what an update would do. A press that would begin one, or clear the message of the last one, is refused or gets the answer `pressed`. */
const plan = (answer, pressed) => (page) => page.route("**/api/install/update", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { status: null, ...answer } }) : pressed ? route.fulfill(pressed) : route.abort()));
const PLAN = { plan: { core: { current: "0.64.0", target: null }, packs: [{ name: "backups", current: "1.4.2", target: "1.5.0" }, { name: "disk-space", current: "0.3.0", target: "0.4.0" }] }, blockers: [] };
const updateNow = ({ page }) => press(page, page, /^Update now/);
const restart = (page) => press(page, page, "Restart");
/** Answers the press that marks the shown reports as read. */
const marking = (answer) => (page) => page.route("**/api/bulk-read", (route) => route.fulfill(answer));
const markAll = async ({ page }) => { await press(page, page, "Mark all read"); await press(page, page, "Mark read"); };

const edited = async (page) => {
  await press(page, panel(page), "Edit the schedule of session-index");
  await panel(page).getByRole("textbox", { name: "Cron expression" }).fill("*/20 * * * *");
};
const DAMAGED = "F-d0d0dada0000";

export const S07 = {
  url: `/tasks?task=${MINE}`,
  write: P06.write,
  states: {
    // ---- a question in the page, and what becomes of it
    default: { act: ({ page }) => askDelete(page), expect: inPage(TRASH, "Move to trash") },
    working: { act: deleted(() => {}), expect: "Moving to trash…", never: TRASH },
    fails: { act: deleted((route) => route.fulfill({ status: 500, json: { error: "The file can't be moved now (EBUSY)." } })), expect: "Could not delete the task: The file can't be moved now (EBUSY).", never: TRASH },
    // Only the question closes: the task stays open, and the focus is on the button that asked.
    escape: { act: async ({ page }) => { await askDelete(page); await settled(page); await page.keyboard.press("Escape"); }, expect: (page) => panel(page).locator("button:focus").filter({ hasText: "Delete" }), never: TRASH },

    // ---- a question in the app's own dialog
    restart: { url: P28.url, write: P28.write, before: plan({}), act: ({ page }) => restart(page), expect: asks("Restart Dodd?", "Restart") },
    "focus-returns": {
      url: P28.url, write: P28.write, before: plan({}),
      act: async ({ page }) => { await restart(page); await press(page, dialog(page), "Cancel"); await dialog(page).waitFor({ state: "detached" }); },
      expect: (page) => page.locator("button:focus").filter({ hasText: "Restart" }), never: "Restart Dodd?",
    },
    "escape-dialog": {
      url: P28.url, write: P28.write, before: plan({}),
      act: async ({ page }) => { await restart(page); await dialog(page).waitFor(); await settled(page); await page.keyboard.press("Escape"); await dialog(page).waitFor({ state: "detached" }); },
      expect: (page) => page.locator("button:focus").filter({ hasText: "Restart" }), never: "Restart Dodd?",
    },
    update: { url: P28.url, write: P28.write, before: plan(PLAN), act: updateNow, expect: [...asks("Update now?", "Update"), /^This updates backups from 1\.4\.2 to 1\.5\.0, Disk space from 0\.3\.0 to 0\.4\.0\./] },
    "update-stops-servers": { url: P28.url, write: P28.write, before: plan({ ...PLAN, blockers: ["claude (412)", "claude (977)"], mcpOnly: true }), act: updateNow, expect: asks("Stop the Dodd MCP servers?", "Stop them and continue") },
    "update-blocked": { url: P28.url, write: P28.write, before: plan({ ...PLAN, blockers: ["editor (412)"] }), act: updateNow, expect: tells("Close these first", /editor \(412\)/) },
    "update-unknown": { url: P28.url, write: P28.write, before: plan({ error: "The releases can't be read: the network is down." }), act: updateNow, expect: tells("Cannot check the update", "The releases can't be read: the network is down.") },
    "update-not-needed": { url: P28.url, write: P28.write, before: plan({ plan: { upToDate: true } }), act: updateNow, expect: tells("Up to date", "Everything is on its newest release.") },
    "update-must-wait": { url: P28.url, write: P28.write, before: plan({ plan: { blockers: ["backups has changes that are not committed"] } }), act: updateNow, expect: tells("The update can't start yet", /backups has changes that are not committed/) },
    "update-not-started": {
      url: P28.url, write: P28.write, before: plan(PLAN, { status: 409, json: { error: "A job is running.", blockers: ["nightly-backup"] } }),
      act: async ({ page }) => { await updateNow({ page }); await press(page, dialog(page), "Update"); },
      expect: tells("The update did not start", "A job is running.", /nightly-backup/),
    },
    // The dashboard stays away, and by the clock of the page eleven minutes pass: it says so after ten.
    "still-updating": {
      url: P28.url, write: P28.write, change: ({ ws }) => writeUpdate(ws, { state: "upgrading", at: new Date().toISOString() }),
      before: (page) => page.route("**/api/install/update", (route) => route.abort()),
      act: async ({ page, ctx }) => { await page.getByText(/^An update is running/).waitFor(); await ctx.clock.setFixedTime(await page.evaluate(() => Date.now() + 11 * 60_000)); },
      expect: tells("Still updating?", /^The dashboard has not answered for ten minutes\. This page goes on asking\./),
    },
    "message-not-cleared": {
      url: P28.url, write: P28.write, change: ({ ws }) => writeUpdate(ws, { state: "failed", phase: "prepare", error: "No space left on the disk" }),
      before: plan({}, { status: 500, json: { error: "The message can't be removed (EACCES)." } }), act: ({ page }) => press(page, page, "Clear message"),
      expect: tells("Could not clear the message", "The message can't be removed (EACCES)."),
    },
    "restart-fails": "the same as change-fails of P28; a restart that takes long is told like still-updating, with its own title",
    "leave-without-saving": {
      url: "/system?job=session-index", write: P27.write,
      act: async ({ page }) => { await edited(page); await (wide(page) ? button(panel(page), "Close panel") : page.locator(".topbar [data-part='back']")).press("Enter"); },
      expect: [...asks("Leave without saving?", "Discard changes", "Keep editing"), "Not saved: schedule of “session-index”."],
    },
    "save-without-comments": {
      url: P09.url, write: P09.write,
      before: (page) => page.route("**/api/tasks/settings", (route) => (route.request().method() === "PUT" ? route.fulfill(LOST) : route.fallback())),
      act: async ({ page }) => { await page.getByRole("textbox", { name: "Status name", exact: true }).nth(1).fill("Next up"); await press(page, page, "Save changes"); },
      expect: asks("Save without the comments?", "Save without comments"),
    },
    "mission-status": {
      url: "/missions?mission=payouts-reliability", write: P10.write,
      act: ({ page }) => choose(page, panel(page).getByRole("combobox", { name: "Status", exact: true }), "On hold"),
      expect: [...asks("Change the status to On hold?", "Make it On hold"), /^“.+” goes from Active to On hold\.$/],
    },
    "lesson-stronger": {
      url: "/library/lessons?lesson=check-bank-cutoff-times", write: P23.write,
      act: ({ page }) => press(page, panel(page), "Give it to every session"),
      expect: [...asks("Give it to every session?", "Give it to every session"), "“Check the bank's cut-off time before retrying”: Every session on this machine then gets it at its start."],
    },
    "run-from-staging": {
      url: "/system?job=backup-nightly", write: P27.write,
      before: staging, act: ({ page }) => press(page, panel(page), "Run now"), expect: [...asks("Run a job from staging?", "Run it"), "Run backup-nightly anyway?"],
    },
    "check-from-staging": {
      url: P28.url, write: P28.write, before: async (page) => { await plan({})(page); await staging(page); },
      act: ({ page }) => press(page, page, "Check for releases"), expect: asks("Run on the staging copy?", "Run it"),
    },
    "check-fails": {
      url: P28.url, write: P28.write,
      before: async (page) => { await plan({})(page); await page.route("**/api/jobs/*/trigger", (route) => route.fulfill({ status: 500, json: { error: "The run can't be written down (EACCES)." } })); },
      act: ({ page }) => press(page, page, "Check for releases"), expect: tells("Could not run the release check", "The run can't be written down (EACCES)."),
    },

    // ---- the other questions in a page
    "run-job": { url: "/system?job=content-review", write: P27.write, act: ({ page }) => press(page, panel(page), "Run now"), expect: inPage(/^Run “content-review” now\? Each run spends tokens/, "Run", panel) },
    "switch-on": { url: "/system?job=dodd-improve-weekly", write: P27.write, act: async ({ page }) => { await panel(page).getByRole("switch").waitFor(); await settled(page); await panel(page).getByRole("switch").press("Space"); }, expect: inPage(/^Turn on “dodd-improve-weekly”\? Each run spends tokens/, "Turn on", panel) },
    "pause-all": { url: P27.url, write: P27.write, act: ({ page }) => press(page, page, "Pause all jobs"), expect: inPage(/^Pause all jobs\? 14 jobs will not start until you resume them\./, "Pause all") },
    "delete-note": { url: "/inbox?note=inbox/reverse-charge.md", write: P14.write, act: ({ page }) => askDelete(page), expect: [...inPage(trash(NOTE), "Move to trash", panel), (page) => panel(page).getByRole("heading", { name: NOTE })] },
    "to-an-agent": { act: ({ page }) => choose(page, panel(page).getByRole("combobox", { name: "Owner" }), "Agent"), expect: "Give this task to an agent? Only agents can change it then." },
    "remove-project": { ...P20.states["settings-only"], write: P20.write, act: ({ page }) => press(page, page, "Remove project"), expect: inPage(/^Remove Side project\?/, "Remove") },
    "app-access": {
      url: "/projects/ATLAS?tab=settings", write: P21.write, change: ({ ws }) => approveApp(ws),
      act: ({ page }) => press(page, page, "Grant selected capabilities: Read project tasks"),
      expect: inPage(/^Grant “Read project tasks” to /, "Grant selected capabilities"),
    },
    "app-access-revoke": {
      url: "/projects/ATLAS?tab=settings", write: P21.write,
      change: ({ ws, run }) => { approveApp(ws); run("app-grant.mjs"); },
      act: ({ page }) => press(page, page, "Revoke access: Read project tasks"),
      expect: inPage(/^Revoke “Read project tasks”\? .* can't do it any more\./, "Revoke access"),
    },
    "add-without-comments": {
      url: P16.url, write: P16.write,
      before: (page) => page.route("**/api/tasks/projects", (route) => (route.request().method() === "POST" ? route.fulfill(LOST) : route.fallback())),
      act: async ({ page }) => {
        await press(page, page.locator(".dodd-toolbar"), "Add project");
        const form = page.getByRole("dialog", { name: "Add project" });
        await form.getByRole("textbox", { name: /^Name/ }).fill("Sample ledger");
        await press(page, form, "Add project");
      },
      expect: inPage(/^Add it without the comments\?/, "Add without comments"),
    },
    "mark-all-read": { url: P22.url, write: P22.write, act: ({ page }) => press(page, page, "Mark all read"), expect: inPage(/^Mark \d+ reports read\?/, "Mark read") },
    "some-still-unread": { url: P22.url, write: P22.write, before: marking({ json: { marked: 1, failed: ["The weekly report"] } }), act: markAll, expect: tells("Some reports are still unread", "1 report marked read. Not marked, because the file can't be written: The weekly report.") },
    "mark-read-fails": { url: P22.url, write: P22.write, before: marking({ status: 500, json: { error: "The reports can't be written now (EACCES)." } }), act: markAll, expect: tells("Could not mark the reports read", "The reports can't be written now (EACCES).") },
    "decline-all": {
      url: "/review?q=leftover+of", write: (kit) => { const made = P02.write(kit); kit.run("review.mjs", "leftovers"); return made; },
      act: ({ page }) => press(page, page, "Decline all 3"), expect: inPage("Decline all 3? This closes them for good, and nothing more of them is written.", "Decline 3"),
    },
    "reject-report": {
      ...P30.states["report-unreadable"], write: P30.write, url: `/system?tab=feedback&report=${DAMAGED}`,
      act: ({ page }) => press(page, panel(page), "Reject"), expect: "Reject this report for good? It can't be read, so there is no copy of it.",
    },
    "reject-readable-report": { url: P03.states.feedback.url, write: P02.write, act: ({ page }) => press(page, bar(page), "Reject"), expect: inPage("Reject?", "Reject", bar) },
    "post-issue": { url: "/review?item=proposal%3Ap-ports", write: P02.write, before: onlyRead, act: posting("Open an issue"), expect: inPage("Post this text in acme/orbit?", "Open an issue", bar) },
    // The leak scan found an address in this one, so the plain button is gone.
    "post-anyway": {
      url: "/review?item=proposal%3Ap-mail", write: P02.write, before: onlyRead, act: posting("Post anyway"),
      expect: [...inPage("Post this text in acme/orbit?", "Post anyway", bar), /The leak scan found 1 place in this text that should not be public/],
    },
    shortcuts: { only: "wide", url: "/tasks", act: async ({ page }) => { await page.locator("nav a[href]").first().waitFor(); await settled(page); await page.keyboard.press("?"); }, expect: (page) => page.getByRole("dialog", { name: "Keyboard shortcuts" }) },

    archive: "not on this page: to archive asks nothing and can be undone (P14 archive-undo)",
    restore: "not on this page: to restore asks nothing in the trash (P09), and asks for a reason in the history of Review (P04 ask-restore)",
    "switch-off": "not on this page: to switch off asks nothing",
    discard: "the same as discard-asked of P07 and of S06, and discard-image of S06; Add project, the notes of a task and a note ask in the words of the first two",
    done: "the same as ask-done of P04",
    "lesson-asks-first": "the same as ask-first of P23",
    "outside-dodd": "the same as question and link-question of P21",
    "reject-several": "the same as the state of P03 with this name",
  },
};
