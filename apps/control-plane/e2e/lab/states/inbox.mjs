// P14, the Inbox and its open note: the notes of frame 0041.
import fs from "node:fs";
import { fileOf, writeBroken, writeNote, writeNotes } from "../../fixtures/notes.mjs";
import { panel, settled } from "../../lib/record.mjs";

const NOTE = "Ask the NOVA accountant about reverse charge for services";
const open = "/inbox?note=inbox/reverse-charge.md";
const config = ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n");
const button = (page, name) => panel(page).getByRole("button", { name, exact: true });
const typed = (page) => panel(page).getByLabel("Title", { exact: true });
/** The title of frame 0041 is typed, and its project is chosen. */
const fill = async (page) => {
  await settled(page); // a press on the panel, or on the list of a field in it, counts only then
  await typed(page).fill("Confirm reverse-charge wording with the accountant");
  await panel(page).getByRole("combobox", { name: "Project" }).fill("NOVA");
  await page.getByRole("option", { name: /NOVA/ }).first().click();
};
const create = async (page) => { await fill(page); await button(page, "Create").press("Enter"); };
/** Another kind is chosen: the note becomes a learning. */
const asLearning = async (page) => {
  await settled(page);
  await panel(page).getByRole("combobox", { name: "Kind" }).press("Enter");
  await page.getByRole("option", { name: "Learning", exact: true }).click();
};
/** NOVA is a project once a task has it. */
const withProject = ({ put }) => put("content/tasks/T-0004-task.md", "---\nid: T-0004\ntitle: Check the November invoices\nstatus: todo\nowner: me\nproject: NOVA\n---\n");
const edit = async (page, text) => {
  await button(page, "Edit").press("Enter");
  await panel(page).getByLabel("Text of the note", { exact: true }).fill(text);
};
const remove = async (page) => {
  await button(page, "Delete").press("Enter");
  await settled(page);
};

export const P14 = {
  url: "/inbox",
  write: ({ ws }) => writeNotes(ws),
  states: {
    default: { expect: [NOTE, "Archive old VERGE checkout experiments from Q3"] },
    note: { url: open, change: withProject, act: ({ page }) => fill(page), expect: ["Does the invoice need the customer's VAT number printed?", "Creates a task for you in NOVA. Nothing is written until you choose Create.", "Delete"] },
    "unreadable-notes": { change: ({ ws }) => { writeBroken(ws); }, act: ({ page }) => page.getByText("Details").click(), expect: ["2 notes can't be read: quick-idea.md, untitled-3.md", "a text with a colon needs quotes (line 2)"] },
    "note-gone": { url: "/inbox?note=inbox/never-there.md", expect: "This note is no longer in the Inbox. It may have been filed as something else or deleted." },
    // The clock stands still here, so a newer list doesn't lead to a newer note: the change that comes too late does.
    "went-away": {
      once: true, url: open,
      act: async ({ page, ws }) => { await typed(page).fill("Ask about reverse charge before Friday"); fs.rmSync(fileOf(ws, "reverse-charge")); await button(page, "Create").press("Enter"); },
      expect: ["This note is no longer in the Inbox. What you see is from before.", "Typed and not saved", "Ask about reverse charge before Friday"],
    },
    all: { url: "/inbox?status=all", expect: [NOTE, "Waiting", "Processed", "Archived"] },
    processed: { url: "/inbox?note=inbox/bank-holidays.md&status=processed", expect: ["Task created: Move the payout window on bank holidays", "Open T-0003"], never: "Creates a task" },
    "task-deleted": { url: "/inbox?note=inbox/old-logo.md&status=processed", expect: "It became the task T-0099, which has been deleted since." },
    created: { once: true, url: open, change: withProject, act: ({ page }) => create(page), expect: ["Task created: Confirm reverse-charge wording with the accountant", /Open T-\d+/], never: "Creates a task" },
    archived: { url: "/inbox?note=inbox/duplicate.md&status=archived", expect: ["The same as the note on Bank B", "Move back to the Inbox"] },
    // On a phone the caption says what the preview shows.
    process: { url: open, change: withProject, act: async ({ page }) => { await fill(page); if (await button(page, "Preview").count()) await button(page, "Preview").press("Enter"); }, expect: ["Creates a task for you in NOVA."] },
    "other-kind": { url: open, act: ({ page }) => asLearning(page), expect: ["Moves the note into a new item: Learning.", "File name"] },
    filed: { once: true, url: open, act: async ({ page }) => { await asLearning(page); await button(page, "Create").press("Enter"); }, expect: ["Filed as Learning", "Open it"], never: "Moves the note" },
    unsaved: { url: open, act: ({ page }) => edit(page, "Ask only about services."), expect: ["1 unsaved change: text of the note", "Discard"] },
    "changed-elsewhere": {
      once: true, url: open,
      act: async ({ page, ws }) => {
        await edit(page, "Ask only about services.");
        const file = fileOf(ws, "reverse-charge");
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/\n---\n[\s\S]*$/, "\n---\n\nWritten by an agent meanwhile.\n"));
        await button(page, "Save").press("Enter");
      },
      expect: ["The text of the note is now “Written by an agent meanwhile.”", "The text as it is saved now"],
    },
    "archive-undo": { once: true, url: open, act: ({ page }) => button(page, "Archive").press("Enter"), expect: [`“${NOTE}” is archived`, "Undo"] },
    "delete-asks": { url: open, act: ({ page }) => remove(page), expect: [`Move “${NOTE}” to trash? You can restore it in Task settings.`, "Cancel"] },
    "delete-undo": { once: true, url: open, act: async ({ page }) => { await remove(page); await button(page, "Move to trash").press("Enter"); }, expect: [`“${NOTE}” is in the trash`, "Undo"] },
    "in-trash": { change: ({ ws }) => { fs.mkdirSync(`${ws}/content/.trash/inbox`, { recursive: true }); fs.renameSync(fileOf(ws, "reverse-charge"), `${ws}/content/.trash/inbox/reverse-charge.md`); }, url: open, expect: ["is in the trash.", "Restore from trash"] },
    "note-unreadable": { change: ({ ws }) => { writeBroken(ws); }, url: "/inbox?note=inbox/quick-idea.md", expect: ["This note can't be read", "Retry"] },
    loading: { hold: NOTE, expect: "Loading notes", never: NOTE },
    empty: { write: config, expect: "Inbox is empty" },
    "no-match": { url: "/inbox?q=nothing-like-it", expect: ["No notes match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ block }) => block("content/tasks"), expect: ["Some of this page can't be read: Tasks", NOTE] },
    unreadable: { change: ({ block }) => block("content/inbox"), expect: ["Notes can't be read", "Retry"], never: "Inbox is empty" },
    "old-data": { once: true, act: async ({ block, listening }) => { await listening(); block("content/inbox"); }, expect: ["Notes can't be read now. These are the ones from before.", NOTE] },
    "unknown-record": "the same as note-gone",
    long: { change: ({ ws }) => writeNote(ws, "a-long-one", `${"A note that somebody spoke into the phone without taking a breath ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, { hours: 1, source: "capture", text: "A long story. ".repeat(200) }), url: "/inbox?note=inbox/a-long-one.md", expect: "A note that somebody spoke into the phone" },
    one: { write: (kit) => { config(kit); writeNote(kit.ws, "only", "The only note", { hours: 1 }); }, expect: "The only note" },
    many: { change: ({ ws }) => { for (let i = 1; i <= 150; i++) writeNote(ws, `more-${i}`, `Note ${i} of many`, { hours: 400 + i }); }, expect: "Show 50 more" },
    "change-fails": {
      url: open,
      act: async ({ page }) => {
        await page.route("**/api/inbox/triage", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
        await typed(page).fill("Ask about reverse charge before Friday");
        await button(page, "Create").press("Enter");
      },
      expect: ["Could not create it: The file is locked", typed],
    },
    offline: { url: open, act: async ({ page, ctx }) => { await ctx.setOffline(true); await button(page, "Create").press("Enter"); }, expect: ["The dashboard did not answer.", typed] },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
