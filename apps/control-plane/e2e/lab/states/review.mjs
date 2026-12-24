// P02 and P03, what waits on the Review page and one item of each kind. The fixture writes through the packages of the app, so it is a program.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { settled } from "../../lib/record.mjs";
import { addIdea, addQuestion, put, writeLesson } from "../../fixtures/review.mjs";

const FIRST = "Which port does the ORBIT preview use?";
/** The feedback report of the fixture: its id comes from its text. */
const REPORT = "The Save button is cut off\nIt happens on **every** wide screen.";
const at = (id) => `/review?item=${encodeURIComponent(id)}`;
const QUESTION = at("question:Q-port00");
const bar = (page) => page.locator(".dodd-panel").getByRole("group", { name: "Decision" });
/** What has just come refuses a press. */
const press = async (page, name) => {
  await bar(page).waitFor();
  await settled(page);
  await bar(page).getByRole("button", { name, exact: true }).press("Enter");
};
/** The choice of the bar, which is there only once the item can be decided. */
const choice = (name) => (page) => bar(page).getByRole("button", { name, exact: true });
/** Nothing leaves the workspace: there is no `gh` where the dashboard looks for it. */
const seed = (what) => ({ root, run }) => {
  run("review.mjs", what);
  return { env: { DODD_GH_BIN: path.join(root, "no-gh.mjs") } };
};
const write = seed("kinds");
/** Two of the ideas, chosen. */
const choose = async ({ page }) => {
  await page.getByRole("button", { name: "Select", exact: true }).press("Enter");
  for (const title of ["Name the ports", "Cache the brief"]) await page.getByRole("checkbox", { name: `Choose Build "${title}"?` }).check();
};
const REASON = { name: "Reason", exact: true };
const set = (page) => page.getByRole("region", { name: "What would be approved: Lessons are paused on this machine" });

export const P02 = {
  url: "/review",
  write,
  states: {
    default: { expect: [FIRST, "Check the port first"] },
    "queue-clear": "the same as empty",
    "settings-unreadable": { write: seed("stores"), change: ({ ws }) => put(ws, "dodd.config.yaml", "moduleRoots: [\n"), expect: [/^Some of this page can't be read/, (page) => page.locator('[data-page="review"] .dodd-count-badge[data-state="unavailable"]')] },
    "pack-unreadable": { change: ({ ws }) => { fs.mkdirSync(path.join(ws, "mods", "shut"), { recursive: true }); fs.chmodSync(path.join(ws, "mods", "shut"), 0o444); }, expect: [/^Some of this page can't be read/, FIRST, (page) => page.locator('[data-page="review"] .dodd-count-badge[data-state="partial"]')] },
    "kind-unreadable": "the same as source-unreadable",
    "already-decided": {
      once: true, url: QUESTION,
      change: ({ ws }) => put(ws, ".dodd/decisions/Q-port00.json", { id: "Q-port00", question: FIRST, options: ["Port 4100", "Port 4200"], allow_other: true, asked_by: { kind: "task", ref: "T-0001" }, created: "2026-12-20T12:00:00.000Z", answer: { choice: "Port 4200", at: "2026-12-22T09:00:00.000Z" } }),
      expect: /^It was decided/,
    },
    "decision-fails": {
      url: QUESTION,
      act: async ({ page }) => { await page.route("**/api/decisions/*/answer", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })); await press(page, "Port 4200"); },
      expect: /The file is locked/,
    },
    "changed-while-open": {
      once: true, url: at("lesson:name-the-port"),
      act: async ({ page, ws, atNow }) => {
        await bar(page).waitFor();
        await settled(page);
        await bar(page).getByRole("checkbox", { name: "I reviewed this revision" }).check();
        atNow(() => writeLesson(ws, "name-the-port", { summary: "Another text than the one that was open." }));
        await press(page, "Approve");
      },
      expect: "This was changed while you had it open; review the new revision",
    },
    "several-chosen": { act: choose, expect: ["Lesson candidates and ideas can be rejected together. Everything else is decided by itself.", (page) => page.getByRole("button", { name: "Reject 2", exact: true })] },
    "nothing-approved": {
      change: ({ remove }) => remove(".dodd/lessons/activations.json"),
      act: async ({ page }) => page.getByRole("button", { name: "Look at the set" }).press("Enter"),
      expect: [/^Lessons are paused on this machine\. No lesson is approved here yet\./, (page) => set(page).getByText("Title of read-first"), (page) => set(page).getByRole("button", { name: "Approve current set" })],
    },
    loading: { hold: "Check the port first", expect: "Loading items", never: "Check the port first" },
    empty: { write: seed("stores"), expect: "Nothing waits for you" },
    "no-match": { url: "/review?q=nothing-like-it", expect: ["No items match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ ws }) => put(ws, ".dodd/lessons/queue.json", "{"), expect: ["Some of this page can't be read: Lesson candidates", FIRST] },
    unreadable: { cut: "Check the port first", expect: ["Items can't be read", "Retry"], never: "Check the port first" },
    "old-data": {
      change: ({ ws }) => put(ws, ".dodd/proposals/queue.json", "{"),
      act: async ({ page, loseRefresh }) => { await loseRefresh("Check the port first"); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Items can't be read now. These are the ones from before.", FIRST],
    },
    "unknown-record": { url: at("question:Q-neverasked"), expect: "Nothing waits under this address." },
    long: { change: ({ ws }) => addQuestion(ws, "long", `${"A question that goes on for as long as anybody could type it, and then some, ".repeat(4)}${"without-a-place-to-break-".repeat(6)}?`, { options: ["An answer that takes a whole sentence, because nobody could say it in fewer words", "No"], hours: 60 }), url: at("question:Q-long00"), expect: /^A question that goes on/ },
    one: { write: seed("stores"), change: ({ ws }) => { addQuestion(ws, "only", "The only question?"); }, expect: "The only question?" },
    many: { change: ({ ws }) => { for (let i = 1; i <= 120; i++) addIdea(ws, `p-many-${i}`, `Idea ${i} of many`, { hours: 100 + i }); }, expect: "Show 50 more" },
    "change-fails": "the same as decision-fails",
    offline: { url: QUESTION, act: async ({ page, ctx }) => { await bar(page).waitFor(); await ctx.setOffline(true); await press(page, "Port 4200"); }, expect: "No answer came, so it is not known whether this was applied" },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};

/** Words in the panel: the row beside it can say the same. */
const said = (words) => (page) => page.locator(".dodd-panel").getByText(words);
const item = (id, ...expect) => ({ url: at(id), expect });
const note = (page) => bar(page).getByRole("textbox", { name: "Your note", exact: true });
/** The updates have counted ids (computer.cjs), in the order in which the fixture writes them. */
const update = (n) => `update:ORBIT/00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const reads = (url) => url.pathname === "/api/review/record";

export const P03 = {
  url: QUESTION,
  write,
  states: {
    default: { expect: [choice("Port 4100"), choice("Port 4200"), "exports/port-use-2026-12-20.csv"] },
    question: "the same as default",
    "lesson-candidate": item("candidate:c-port", said('Make "Check the port first" a lesson?'), choice("Accept"), choice("Reject")),
    "lesson-change": item("lesson:read-first", said('Escalate the lesson "Title of read-first"?'), choice("Approve")),
    "knowledge-update": item(update(6), said('Apply "Record the new port" to the knowledge of ORBIT?'), choice("Apply")),
    activation: item("activation:skill:claude/release", said(/skill claude\/release/), (page) => bar(page).getByRole("button", { name: /^Approve/ })),
    proposal: item("proposal:p-cache", said('Build "Cache the brief"?'), choice("Reject"), "Suggested by the monthly review"),
    inbound: item("inbound:feed/deploy-1", said("Approve the ORBIT deploy"), choice("Archive")),
    feedback: item(`feedback:F-${createHash("sha256").update(REPORT).digest("hex").slice(0, 12)}`, choice("Keep"), choice("Reject"), "All of it can be seen."),
    "stale-base": item(update(7), said(/A file changed since this was proposed, so it can't be applied/), choice("Decline")),
    "own-answer": {
      act: async ({ page }) => { await bar(page).getByRole("textbox", { name: "Your answer", exact: true }).fill("Port 4300, because the other two are taken."); },
      expect: [choice("Another answer"), (page) => bar(page).locator("textarea:not(:placeholder-shown)")],
    },
    "ask-for-changes": {
      once: true, url: at("candidate:c-port"),
      act: async ({ page }) => {
        const here = page.url();
        await note(page).fill("Say which port, and why.");
        const asked = page.waitForResponse("**/api/review/ask-for-changes");
        await press(page, "Ask for changes");
        await asked;
        await page.goto(here); // by itself the page goes on to the next item
      },
      expect: [said(/^You asked for changes .*“Say which port, and why\.”/), choice("Accept")],
    },
    "reject-several": {
      url: "/review",
      act: async (at) => {
        await choose(at);
        await at.page.getByRole("textbox", REASON).fill("Not this year.");
        await at.page.route("**/api/review/reject-several", (route) => route.fulfill({ json: { done: [], refused: [{ id: "proposal:p-ports", reason: "error", message: "Something else is writing to the list. Try again." }, { id: "proposal:p-cache", reason: "changed", message: "It was changed since it was shown. Nothing was done." }], outcomeFailed: [] } }));
        await at.page.getByRole("button", { name: "Reject 2", exact: true }).press("Enter");
      },
      expect: [/^2 of 2 didn't go through as asked: /, (page) => page.getByRole("button", { name: "Reject 1", exact: true })],
    },
    "own-page": { url: "/review/question/Q-port00", expect: [choice("Port 4100"), (page) => page.locator(".dodd-record")] },
    loading: { before: (page) => page.route(reads, () => {}), expect: (page) => page.locator(".dodd-panel [aria-busy=true], .dodd-panel[aria-busy=true]"), never: choice("Port 4200") },
    empty: "not on this page: it is about one item", "no-match": "not on this page: it is about one item",
    "source-unreadable": "not on this page: it is about one item, and the list says what it can't read (P02)",
    unreadable: { before: (page) => page.route(reads, (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })), expect: ["This item can't be read", "Retry"], never: choice("Port 4200") },
    "old-data": {
      once: true, url: at("candidate:c-port"),
      act: async ({ page, ws }) => { await bar(page).waitFor(); put(ws, ".dodd/lessons/queue.json", "{"); await press(page, "Reject"); },
      expect: ["This item can't be read now. What you see is from before.", said('Make "Check the port first" a lesson?')],
    },
    "unknown-record": "the same as the state of P02 with this name", long: "the same as the state of P02 with this name",
    one: "not on this page: it is about one item", many: "not on this page: it is about one item",
    "change-fails": "the same as decision-fails of P02", offline: "the same as the state of P02 with this name",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
