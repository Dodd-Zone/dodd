// P30, Feedback reports: System > Feedback and the report beside the list, frame 0062.
import fs from "node:fs";
import path from "node:path";
import { addFeedback, feedbackId } from "../../fixtures/review.mjs";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const ME = { by: { who: "me", label: null, session: null }, state: "kept" };
const DETAILS = '{\n  "dodd": "0.66.0",\n  "system": "Windows 11, Node 26",\n  "page": "Tasks"\n}';
const DAMAGED = "F-d0d0dada0000";
const idOf = (item) => item.slice("feedback:".length);

/** The reports of the frame, in their order: the first one has a picture and waits for nobody. */
function write({ ws }) {
  const first = idOf(addFeedback(ws, "The due date in the panel shows 24 Dec but the row says 3 days overdue.", {
    ...ME, hours: 1, expected: "Both show the same date.", page: "Tasks", record: "/tasks?task=T-0004", details: DETAILS, image: { type: "image/png", bytes: PNG.length },
  }));
  fs.writeFileSync(path.join(ws, ".dodd", "feedback", first, "image.png"), PNG);
  addFeedback(ws, "Run now does nothing after a job failed.", { hours: 3, kind: "doesnt-work", page: "Jobs", record: "/system?job=weekly-review" });
  addFeedback(ws, "A way to sort missions by their last change.", { ...ME, hours: 26, kind: "missing", page: "Missions" });
  addFeedback(ws, "Kind and status are hard to tell apart on a phone.", { ...ME, hours: 50, kind: "confusing", page: "Review" });
  addFeedback(ws, "A keyboard shortcut for the next item that waits.", { hours: 120, kind: "idea", page: "Review", state: "kept", keptAt: new Date().toISOString() });
}

const report = (words) => async ({ page }) => {
  await page.locator(".dodd-page .dodd-row", { hasText: words }).click();
  await page.locator(".dodd-panel").getByRole("heading", { name: words }).waitFor();
};

export const P30 = {
  url: "/system?tab=feedback",
  write,
  states: {
    default: { expect: ["The due date in the panel shows 24 Dec", "Doesn't work", "Waiting", "Kept"] },
    "waiting-for-approval": { url: `/system?tab=feedback&report=${feedbackId("Run now does nothing after a job failed.")}`, expect: ["Waiting for approval", "Review"] },
    "with-image": { act: report("The due date in the panel shows 24 Dec"), expect: (page) => page.locator(".dodd-panel img.feedback-picture") },
    "without-image": { act: report("A way to sort missions by their last change."), expect: ["This report stays in this workspace. Nothing is sent.", "No technical details."] },
    "details-emptied": "the same as without-image: that report kept no technical details",
    "report-unreadable": {
      url: `/system?tab=feedback&report=${DAMAGED}`,
      change: ({ put }) => put(`.dodd/feedback/${DAMAGED}/report.json`, "{ broken"),
      expect: ["This report can't be shown: it is damaged or from a newer Dodd.", "Reject", DAMAGED],
    },
    loading: { hold: "A way to sort missions", expect: "Loading reports", never: "A way to sort missions" },
    empty: { write: () => {}, expect: "No feedback yet" },
    "no-match": { url: "/system?tab=feedback&q=nothing-like-it", expect: ["No reports match these filters", "Clear filters"] },
    "source-unreadable": "the same as unreadable: the page has one source, the reports' folder",
    unreadable: { change: ({ block }) => block(".dodd/feedback"), expect: ["Reports can't be read", "Retry"], never: "No feedback yet" },
    "old-data": {
      // The page as it was read six minutes ago, from a dashboard that no longer answers. It looks at the clock once a minute, and here once a second.
      before: async (page) => {
        await page.addInitScript(() => { const every = globalThis.setInterval; globalThis.setInterval = (run, ms, ...more) => every(run, ms === 60_000 ? 1000 : ms, ...more); });
        await page.route("**/api/health*", (route) => route.abort());
        await page.route((url) => url.pathname === "/system", async (route) => {
          if (route.request().resourceType() !== "document") return route.abort();
          const response = await route.fetch();
          await route.fulfill({ response, body: (await response.text()).replace(/(asOf\\*":\\*")([^"\\]+)/g, (_, name, when) => name + new Date(Date.parse(when) - 6 * 60_000).toISOString()) });
        });
      },
      expect: [/Updated 6 min ago · stale/, "The due date in the panel shows 24 Dec"],
    },
    "unknown-record": { url: "/system?tab=feedback&report=F-ffffffffffff", expect: "No report called “F-ffffffffffff”. It may have been renamed or deleted." },
    long: {
      change: ({ ws }) => { addFeedback(ws, `A report whose first line goes on for as long as anybody could type it ${"without-a-place-to-break-".repeat(8)}`, { ...ME, hours: 0, page: "Versions and updates" }); },
      expect: "A report whose first line goes on",
    },
    one: { write: ({ ws }) => { addFeedback(ws, "The only report", ME); }, expect: "The only report" },
    many: { change: ({ ws }) => { for (let i = 1; i <= 60; i++) addFeedback(ws, `Report ${i} of many`, { ...ME, hours: 200 + i }); }, expect: "Show 15 more" },
    "change-fails": {
      url: `/system?tab=feedback&report=${DAMAGED}`,
      change: ({ put }) => put(`.dodd/feedback/${DAMAGED}/report.json`, "{ broken"),
      act: async ({ page }) => {
        await page.route(`**/api/feedback/${DAMAGED}`, (route) => route.fulfill({ status: 500, json: { error: "The decision couldn't be saved: another program uses the file. Nothing was changed." } }));
        await page.locator(".dodd-panel").getByRole("button", { name: "Reject", exact: true }).press("Enter");
        await page.waitForTimeout(600); // a press at once is taken for the second of a double-click
        await page.locator(".dodd-panel").getByRole("button", { name: "Reject", exact: true }).press("Enter");
      },
      expect: "Not rejected. The decision couldn't be saved: another program uses the file. Nothing was changed. Try again in a moment.",
    },
    offline: "the same as change-fails: the only change is Reject",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
