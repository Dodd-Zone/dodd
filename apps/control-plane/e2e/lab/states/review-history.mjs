// P04, what was decided on the Review page, over the workspace of e2e/specs/38-review-history.spec.mjs, in which everything is decided already.
import { ago, editQueue, put } from "../../fixtures/review.mjs";
import { settled } from "../../lib/record.mjs";

const NEWEST = "Record another port", QUESTION = "Ship the ORBIT rate table before or after the freeze?";
const LIST = "/review?tab=history";
const at = (id) => `${LIST}&item=${encodeURIComponent(id)}`;
const seed = (what) => ({ run }) => run("review.mjs", what);
const panel = (page) => page.locator(".dodd-panel");
/** Words in the panel: the row beside it can say the same. */
const said = (words) => (page) => panel(page).getByText(words).first();
const answered = (ws, name, question, hours, answer) => put(ws, `.dodd/decisions/Q-${name}.json`, { id: `Q-${name}`, question, options: ["Before", "After"], allow_other: true, asked_by: { kind: "session", ref: "session-42" }, created: ago(hours + 1), answer: { ...answer, at: ago(hours) } });
/** Without the first approval of the lessons and of the skills nothing is decided in the workspace that only has its stores. */
const nothing = ({ remove }) => { remove(".dodd/lessons/activations.json"); remove(".dodd/activation"); };

/** The applied update, by its row: its id is another one in each workspace. */
const openUpdate = async (page) => {
  await page.getByRole("link", { name: /ORBIT retry policy/ }).first().press("Enter");
  await panel(page).getByRole("tab", { name: /Compare files/ }).waitFor();
  await settled(page);
};
const done = (page) => panel(page).getByRole("button", { name: "Mark as done", exact: true });
const restore = (page) => panel(page).getByRole("button", { name: "Propose restore", exact: true });
const askRestore = async (page) => {
  await openUpdate(page);
  await restore(page).press("Enter");
  await panel(page).getByRole("textbox", { name: "Why should they be put back?" }).fill("Too many retries.");
};

export const P04 = {
  url: LIST,
  write: seed("decided"),
  states: {
    default: { expect: [NEWEST, QUESTION] },
    "page-2": { act: async ({ page }) => page.getByRole("button", { name: /^Show \d+ more/ }).press("Enter"), expect: "Older question 60?" },
    "record-missing": { url: at("activation:activation-paused"), expect: said("No single change is kept for this approval.") },
    question: { url: at("question:Q-rate01"), expect: said("Only once the preview is green.") },
    "long-reason": { url: at("candidate:c-rerun"), expect: said("End of the reason.") },
    feedback: { act: async ({ page }) => page.getByRole("link", { name: /Board columns are cut off/ }).press("Enter"), expect: said("All of them can be reached.") },
    files: { act: async ({ page }) => { await openUpdate(page); await panel(page).getByRole("tab", { name: /Compare files/ }).press("Enter"); }, expect: said("Deliveries retry up to 6 times.") },
    "ask-restore": { act: async ({ page }) => askRestore(page), expect: (page) => panel(page).locator("textarea:not(:placeholder-shown)") },
    "ask-done": {
      url: `${at("proposal:p-names")}&outcome=issue,task`,
      act: async ({ page }) => {
        await done(page).press("Enter");
        await panel(page).getByRole("textbox", { name: "Where was it built?" }).fill("Release 0.66.0");
      },
      expect: (page) => panel(page).locator("textarea:not(:placeholder-shown)"),
    },
    "closed-elsewhere": {
      once: true, url: `${at("proposal:p-flaky")}&outcome=issue,task`,
      act: async ({ page, ws, atNow }) => {
        await done(page).press("Enter");
        await panel(page).getByRole("textbox", { name: "Where was it built?" }).fill("Release 0.67.0");
        atNow(() => editQueue(ws, "idea", (items) => { const idea = items.find((i) => i.cid === "p-flaky"); Object.assign(idea, { status: "done", outcome: { ...idea.outcome, note: "Release 0.65.0", was: "issue" } }); }));
        await settled(page);
        await done(page).press("Enter");
      },
      expect: said("What you typed was not saved: “Release 0.67.0”"),
    },
    loading: { hold: NEWEST, expect: "Loading decided items", never: NEWEST },
    empty: { write: seed("stores"), change: nothing, expect: "Nothing was decided yet" },
    "no-match": { url: `${LIST}&q=nothing-like-it`, expect: ["No decided items match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ ws }) => put(ws, ".dodd/proposals/queue.json", "{"), expect: ["Some of this page can't be read: Ideas", QUESTION] },
    unreadable: { cut: NEWEST, expect: ["Decided items can't be read", "Retry"], never: NEWEST },
    "old-data": {
      change: ({ ws }) => put(ws, ".dodd/proposals/queue.json", "{"),
      act: async ({ page, loseRefresh }) => { await loseRefresh(NEWEST); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Decided items can't be read now. These are the ones from before.", NEWEST],
    },
    "unknown-record": { url: at("question:Q-neverasked"), expect: "Nothing that was decided has this address." },
    "record-unreadable": { url: at("proposal:p-split"), change: ({ ws }) => put(ws, ".dodd/proposals/queue.json", "{"), expect: said("This decision can't be read") },
    long: {
      change: ({ ws }) => answered(ws, "long00", `${"A question that goes on for as long as anybody could type it, and then some, ".repeat(6)}${"without-a-place-to-break-".repeat(6)}?`, 1, { choice: "An answer that takes a whole sentence, because nobody could say it in fewer words", note: `${"And a note that is just as long. ".repeat(12)}${"no-place-to-break-".repeat(8)}` }),
      url: at("question:Q-long00"), expect: said("The whole question"),
    },
    one: { write: seed("stores"), change: (to) => { nothing(to); answered(to.ws, "only00", "The only question?", 1, { choice: "After" }); }, expect: "The only question?" },
    many: { change: ({ ws }) => { for (let i = 1; i <= 300; i++) answered(ws, `many${String(i).padStart(3, "0")}`, `Question ${i} of many?`, 5 + i, { choice: "Before" }); }, expect: "Show 50 more" },
    "change-fails": {
      act: async ({ page }) => {
        await page.route("**/api/knowledge-updates", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
        await askRestore(page);
        await restore(page).press("Enter");
      },
      expect: said(/The file is locked/),
    },
    offline: { act: async ({ page, ctx }) => { await askRestore(page); await ctx.setOffline(true); await restore(page).press("Enter"); }, expect: said(/No answer came, so it isn't known whether the restore was proposed/) },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
