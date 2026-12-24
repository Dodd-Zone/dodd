// P23, the lessons and the open lesson: the ones of frame 0059. The candidates are decided in Review.
import fs from "node:fs";
import * as lessons from "@dodd/lessons";
import { lessonFile, writeLesson, writeLessons } from "../../fixtures/lessons.mjs";
import { settled } from "../../lib/record.mjs";

const USED = "Preserve idempotency keys across refund retries";
const FOLDER = "content/vault/lessons";
const APPROVALS = ".dodd/lessons/activations.json";
const at = (id) => `/library/lessons?lesson=${id}`;
/** A panel that has just come refuses a press. */
const verify = async (page) => {
  const button = page.locator(".dodd-panel").getByRole("button", { name: "Mark verified", exact: true });
  await button.waitFor();
  await settled(page);
  await button.press("Enter");
};
const approveAll = ({ ws, remove }) => {
  remove(APPROVALS);
  lessons.createBaseline(ws, (id) => fs.readFileSync(lessonFile(ws, id), "utf8"));
};

export const P23 = {
  url: "/library/lessons",
  write: ({ ws }) => writeLessons(ws, lessons),
  states: {
    default: { expect: [USED, "2 lesson candidates wait", "2 changes wait for approval"] },
    paused: { change: ({ remove }) => remove(APPROVALS), expect: /^Lessons are paused on this machine\. No lesson is approved here yet\./ },
    problem: { change: ({ put }) => put(`${FOLDER}/prefer-small-prs/README.md`, "---\ntitle: a: b\n---\n"), url: at("prefer-small-prs"), expect: /^Its file has a problem: / },
    waiting: { url: at("name-the-ledger"), expect: "No session gets it before you approve it." },
    recurring: { url: at("check-bank-cutoff-times"), expect: ["Bank B timeout log review", "Proposed: Always", "Give it to every session"] },
    // The step after "every session": the lesson came back all the same, and it says which tool calls it is about.
    "ask-first": {
      change: (kit) => { writeLesson(kit.ws, "log-upstream-timeout-code", "Record upstream HTTP status on bank timeout", { always: true, triggers: { tools: ["^Bash$"], input: ["deploy"] } }); approveAll(kit); },
      url: at("log-upstream-timeout-code"),
      act: async ({ page }) => {
        const button = page.locator(".dodd-panel").getByRole("button", { name: "Ask before matching tool calls", exact: true });
        await button.waitFor();
        await settled(page);
        await button.press("Enter");
      },
      expect: [(page) => page.getByRole("alertdialog", { name: "Ask before matching tool calls?" }), "“Record upstream HTTP status on bank timeout”: A tool call that matches it then waits until you allow it."],
    },
    loading: { hold: USED, expect: "Loading lessons", never: USED },
    empty: { change: ({ remove }) => { remove(FOLDER); remove(APPROVALS); }, expect: "No lessons yet. A candidate becomes one when you accept it." },
    "no-match": { url: "/library/lessons?q=nothing-like-it", expect: ["No lessons match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ block }) => block(".dodd/lessons/fired.jsonl"), expect: ["Some of this page can't be read: Deliveries", USED] },
    unreadable: { change: ({ block }) => block(FOLDER), expect: ["Lessons can't be read", "Retry"], never: "No lessons yet" },
    "old-data": {
      once: true,
      change: ({ block }) => block(".dodd/lessons/fired.jsonl"),
      act: async ({ page, block }) => { block(FOLDER); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Lessons can't be read now. These are the ones from before.", USED],
    },
    "unknown-record": { url: at("never-there"), expect: /^No lesson called “never-there”/ },
    long: { change: ({ ws }) => writeLesson(ws, "a-long-one", `${"A lesson whose title goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, { always: true, summary: "One sentence that never ends. ".repeat(8).trim() }), url: at("a-long-one"), expect: "A lesson whose title goes on" },
    one: { change: (kit) => { kit.remove(FOLDER); writeLesson(kit.ws, "the-only-one", "The only lesson", { always: true }); approveAll(kit); }, expect: "The only lesson", never: USED },
    many: { change: (kit) => { for (let i = 1; i <= 150; i++) writeLesson(kit.ws, `more-${i}`, `Lesson ${i} of many`, { always: true }); approveAll(kit); }, expect: "Show 50 more" },
    "change-fails": {
      url: at("prefer-small-prs"),
      act: async ({ page }) => {
        await page.route("**/api/lessons/*", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
        await verify(page);
      },
      expect: "Not marked verified: The file is locked. Try again.",
    },
    offline: { url: at("prefer-small-prs"), act: async ({ page, ctx }) => { await ctx.setOffline(true); await verify(page); }, expect: "Not marked verified: Dodd isn't answering. If it doesn't come back in a minute, start Dodd again." },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
