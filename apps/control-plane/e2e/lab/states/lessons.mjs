// P23, the lessons and the open lesson: the ones of frame 0059. The queue of candidates (?tab=queue) goes to Review and is not here.
import fs from "node:fs";
import * as lessons from "@dodd/lessons";
import { lessonFile, writeLesson, writeLessons } from "../../fixtures/lessons.mjs";

const USED = "Preserve idempotency keys across refund retries";
const FOLDER = "content/vault/lessons";
const APPROVALS = ".dodd/lessons/activations.json";
const at = (id) => `/library/lessons?lesson=${id}`;
const press = (page, name) => page.locator(".c-inspector").getByRole("button", { name, exact: true }).click();
const approveAll = ({ ws, remove }) => {
  remove(APPROVALS);
  lessons.createBaseline(ws, (id) => fs.readFileSync(lessonFile(ws, id), "utf8"));
};

export const P23 = {
  url: "/library/lessons",
  write: ({ ws }) => writeLessons(ws, lessons),
  states: {
    default: { expect: [USED, "2 lesson candidates wait", "2 changes wait for approval"] },
    paused: { change: ({ remove }) => remove(APPROVALS), expect: "Lessons are paused: no session gets one until you approve them on this machine" },
    problem: { change: ({ put }) => put(`${FOLDER}/prefer-small-prs/README.md`, "---\ntitle: a: b\n---\n"), url: at("prefer-small-prs"), expect: /^Its file has a problem: / },
    waiting: { url: at("name-the-ledger"), expect: "No session gets it before you approve it." },
    recurring: { url: at("check-bank-cutoff-times"), expect: ["3 recurrences", "Bank B timeout log review", /^Proposed: Always/] },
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
    "unknown-record": { url: at("never-there"), expect: "There is no lesson with this name." },
    long: { change: ({ ws }) => writeLesson(ws, "a-long-one", `${"A lesson whose title goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, { always: true, summary: "One sentence that never ends. ".repeat(8).trim() }), url: at("a-long-one"), expect: "A lesson whose title goes on" },
    one: { change: (kit) => { kit.remove(FOLDER); writeLesson(kit.ws, "the-only-one", "The only lesson", { always: true }); approveAll(kit); }, expect: "The only lesson", never: USED },
    many: { change: (kit) => { for (let i = 1; i <= 150; i++) writeLesson(kit.ws, `more-${i}`, `Lesson ${i} of many`, { always: true }); approveAll(kit); }, expect: "Show 50 more" },
    "change-fails": {
      url: at("prefer-small-prs"),
      act: async ({ page }) => {
        await page.route("**/api/lessons/*", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
        await press(page, "Verified");
      },
      expect: "The file is locked",
    },
    offline: { url: at("prefer-small-prs"), act: async ({ page, ctx }) => { await ctx.setOffline(true); await press(page, "Verified"); }, expect: "The dashboard did not answer." },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
