// P02 and P03, what waits on the Review page and one item of each kind. The fixture writes through the packages of the app, so it is a program.
import { createHash } from "node:crypto";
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
const later = "waits for the second part of this page (RD-52)";

export const P02 = {
  url: "/review",
  write,
  states: {
    default: { expect: [FIRST, "Check the port first"] },
    "queue-clear": "the same as empty",
    "kind-unreadable": "the same as source-unreadable",
    "already-decided": {
      once: true, url: QUESTION,
      change: ({ ws }) => put(ws, ".dodd/decisions/Q-port00.json", { id: "Q-port00", question: FIRST, options: ["Port 4100", "Port 4200"], allow_other: true, asked_by: { kind: "task", ref: "T-0001" }, created: "2026-12-20T12:00:00.000Z", answered: "2026-12-22T09:00:00.000Z", answer: { option: "Port 4200", note: null }, by: "owner" }),
      expect: /^It was decided/,
    },
    "decision-fails": {
      url: QUESTION,
      act: async ({ page }) => { await page.route("**/api/decisions/*/answer", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } })); await press(page, "Port 4200"); },
      expect: /The file is locked/,
    },
    "changed-while-open": {
      once: true, url: at("lesson:name-the-port"),
      act: async ({ page, ws }) => {
        await bar(page).waitFor();
        await settled(page);
        await bar(page).getByRole("checkbox", { name: "I reviewed this revision" }).check();
        writeLesson(ws, "name-the-port", { summary: "Another text than the one that was open." });
        await press(page, "Approve");
      },
      expect: "This was changed while you had it open; review the new revision",
    },
    "several-chosen": later,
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
    offline: "waits for a repair in the page kit: when a change gets no answer because the dashboard is away, the page goes over to the browser's own error page",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};

const item = (url, expect) => ({ url: at(url), expect });

export const P03 = {
  url: QUESTION,
  write,
  states: {
    default: { expect: [choice("Port 4100"), choice("Port 4200")] },
    question: "the same as default",
    "lesson-candidate": item("candidate:c-port", choice("Reject")),
    "lesson-change": item("lesson:read-first", [choice("Approve"), "Title of read-first"]),
    "knowledge-update": later,
    activation: item("activation:skill:claude/release", "skill claude/release"),
    proposal: item("proposal:p-cache", [choice("Reject"), "Suggested by the monthly review"]),
    inbound: later,
    feedback: item(`feedback:F-${createHash("sha256").update(REPORT).digest("hex").slice(0, 12)}`, [choice("Keep"), choice("Reject"), "All of it can be seen."]),
    "stale-base": later,
    "own-answer": later,
    "ask-for-changes": later,
    "reject-several": later,
    loading: later, empty: "not on this page: it is about one item", "no-match": "not on this page: it is about one item",
    "source-unreadable": later, unreadable: later, "old-data": later, "unknown-record": "the same as the state of P02 with this name", long: "the same as the state of P02 with this name",
    one: "not on this page: it is about one item", many: "not on this page: it is about one item",
    "change-fails": "the same as decision-fails of P02", offline: "the same as the state of P02 with this name",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
