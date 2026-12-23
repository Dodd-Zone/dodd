// P14, the Inbox and its open note: the notes of frame 0041.
import { writeBroken, writeNote, writeNotes } from "../../fixtures/notes.mjs";

const NOTE = "Ask the NOVA accountant about reverse charge for services";
const open = "/inbox?note=inbox/reverse-charge.md";
const config = ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n");
/** Up to the press that would make a task of the note. Something has been typed. */
const process = async (page) => {
  await page.getByRole("button", { name: "Process note", exact: true }).click();
  await page.getByLabel("Resulting task title").fill("Ask about reverse charge before Friday");
  await page.getByRole("button", { name: "Create task", exact: true }).click();
};
const edit = async (page, text) => {
  await page.getByRole("button", { name: "Edit note", exact: true }).click();
  if (text) await page.locator("textarea.ie-body").fill(text);
};
const save = (page) => page.locator(".ie").getByRole("button", { name: "Save", exact: true }).click();
const typed = (page) => page.getByLabel("Resulting task title");

export const P14 = {
  url: "/inbox",
  write: ({ ws }) => writeNotes(ws),
  states: {
    default: { expect: [NOTE, "Archive old VERGE checkout experiments from Q3"] },
    note: { url: open, expect: ["Does the invoice need the customer's VAT number printed?", "Process note"] },
    "unreadable-notes": { change: ({ ws }) => { writeBroken(ws); }, act: ({ page }) => page.getByText("Details").click(), expect: ["2 notes can't be read: quick-idea.md, untitled-3.md", "a text with a colon needs quotes (line 2)"] },
    "note-gone": { url: "/inbox?note=inbox/never-there.md", expect: "This note is no longer in the Inbox" },
    processed: { url: "/inbox?note=inbox/bank-holidays.md&status=processed", expect: ["Move the payout window on bank holidays", "Tell partners about shifted payouts"] },
    archived: { url: "/inbox?note=inbox/duplicate.md&status=archived", expect: "The same as the note on Bank B" },
    process: { url: open, act: ({ page }) => page.getByRole("button", { name: "Process note", exact: true }).click(), expect: (page) => typed(page) },
    edit: { url: open, act: ({ page }) => edit(page), expect: (page) => page.locator("textarea.ie-body") },
    "edit-newer": {
      once: true,
      url: open,
      act: async ({ page, ws, atNow }) => {
        await edit(page, "Does the invoice need the number printed? The accountant says yes.");
        atNow(() => writeNote(ws, "reverse-charge", NOTE, { hours: 2, source: "capture", text: "Changed by an agent." }));
        await save(page);
      },
      expect: "Not saved: the note changed on the disk meanwhile.",
    },
    "edit-offline": { url: open, act: async ({ page, ctx }) => { await edit(page, "The accountant says yes."); await ctx.setOffline(true); await save(page); }, expect: "Not saved: the dashboard did not answer." },
    "archive-undo": "waits for Undo in the new note panel (RD-53)",
    "delete-undo": "waits for Undo in the new note panel (RD-53)",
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
        await process(page);
      },
      expect: ["The file is locked", typed],
    },
    offline: { url: open, act: async ({ page, ctx }) => { await ctx.setOffline(true); await process(page); }, expect: ["The dashboard did not answer.", typed] },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
