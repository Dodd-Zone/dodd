// P21, the tabs that a project brings itself: the ATLAS of frame 0064 with its report, and with an app.
import { APP, APPROVED, MANIFEST, QUESTION, REPORT, app, approveApp, report, startApprovals, writeOwnTabs } from "../../fixtures/own-tabs.mjs";
import { writeProjects } from "../../fixtures/projects.mjs";

const at = (tab) => `/projects/ATLAS?tab=${tab}`;
const inside = (page) => page.frameLocator(".dodd-project-document iframe");
/** What stands in the frame, once it is seen. */
const shows = (text) => (page) => inside(page).getByText(text);
const press = (page, name) => inside(page).getByRole("button", { name }).click({ delay: 100 });
const TITLE = "Payments audit, December";
/** The report is open, and then something happens to its file. */
const whileOpen = (then) => async ({ listening, ...kit }) => { await inside(kit.page).getByText(TITLE).waitFor(); await listening(); then(kit); };
const approved = ({ ws }) => approveApp(ws);
const wide = `<table><tr>${Array.from({ length: 30 }, (_, i) => `<td>Column-${i + 1}</td>`).join("")}</tr></table><p>${"Everything-in-one-word-without-a-place-to-break-".repeat(8)}</p>`;

export const P21 = {
  url: at("audit"),
  write: ({ ws, put }) => { writeProjects(ws); writeOwnTabs({ put }); },
  states: {
    default: { expect: ["report from the project folder", shows("Payments audit, December")] },
    app: { url: at("app"), change: approved, expect: shows("Nothing asked yet") },
    "file-missing": { url: at("gone"), expect: "This report file is missing: reports/bank-contracts.html" },
    "changed-while-open": { once: true, act: whileOpen(({ put }) => put(REPORT, report("Payments audit, corrected"))), expect: ["This report has a newer version.", "Show it", shows(TITLE)] },
    "gone-while-open": { once: true, act: whileOpen(({ remove }) => remove(REPORT)), expect: ["This report file is missing: reports/payments-audit.html", shows(TITLE)] },
    "not-approved": { url: at("app"), change: ({ ws }) => startApprovals(ws), expect: ["Waiting for approval", "Review"] },
    "newer-waits": { url: at("app"), change: ({ ws, put }) => { approveApp(ws); put(`${APP}/index.html`, app("Payout desk 2")); }, expect: ["Another version of this app waits for approval. This is the approved one.", shows("Payout desk")], never: shows("Payout desk 2") },
    "never-approved": { url: at("app"), expect: ["This app waits for your approval.", "Review"] },
    damaged: { url: at("app"), change: ({ ws, block }) => { approveApp(ws); block(APPROVED); }, expect: "The approved copy of this app is damaged, so it doesn't run." },
    error: { before: (page) => page.route("**/documents/audit*", (route) => route.fulfill({ status: 500, body: "" })), expect: "The report didn't start within 5 seconds.", never: shows("Payments audit, December") },
    "left-its-page": { url: at("app"), change: approved, act: ({ page }) => press(page, "Open the bank's page"), expect: "The app tried to open another page in its frame, so it was closed." },
    question: {
      url: at("app"), change: approved, before: (page) => page.route("**/app/actions", (route) => route.fulfill({ status: 200, json: QUESTION })), act: ({ page }) => press(page, "Replay failed payouts"),
      expect: ["Send this request?", QUESTION.prompt.effect, "Writes outside the workspace"],
    },
    "link-question": { act: ({ page }) => inside(page).getByRole("link", { name: "The statements online" }).click(), expect: ["Open a link outside Dodd?", "https://example.com/statements"] },
    "link-refused": { change: ({ put }) => put(REPORT, report("Payments audit, December", "<a href='notes/plan.md'>The plan</a>")), act: ({ page }) => inside(page).getByRole("link", { name: "The plan" }).click(), expect: "This link can't be opened from a report. To follow it, open the report's file in a browser." },
    "link-address": { change: ({ put }) => put(REPORT, report("Payments audit, December", "<a href='http://example.com/statements'>Old statements</a>")), act: ({ page }) => inside(page).getByRole("link", { name: "Old statements" }).click(), expect: ["Dodd can't open this link", "http://example.com/statements"] },
    "no-access": { url: at("app"), change: approved, act: ({ page }) => press(page, "Read a task"), expect: "The app has no access to “Read project tasks”." },
    "own-script": { change: ({ put }) => put(REPORT, report("Payments audit, December", "<script>draw()</script>")), expect: "This report has a script of its own, and no report runs one here." },
    loading: { before: (page) => page.route("**/documents/audit*", () => {}), expect: (page) => page.locator(".dodd-project-document .dodd-skeleton"), never: "didn't start" },
    empty: "not on this page: a project without a tab of its own has none of these pages",
    "no-match": "not on this page: nothing is searched here",
    "source-unreadable": { change: ({ block }) => block(REPORT), expect: ["Payments audit can't be shown", "Details"] },
    unreadable: { change: ({ put }) => put(MANIFEST, "version: 1\nkey: ATLAS\nname: [\n"), expect: "This project can't be read" },
    "old-data": "not on this page: a report that can't be read any more says so in its place",
    "unknown-record": { url: at("no-such-report"), expect: "This project has no tab “no-such-report”, so the overview is shown." },
    long: { change: ({ put }) => put(REPORT, report("A title that goes on and on ".repeat(8), wide)), expect: shows("Column-30") },
    one: "the same as default",
    many: { change: ({ put }) => put(REPORT, report("Payments audit, December", Array.from({ length: 300 }, (_, i) => `<p>Payout ${i + 1} of many</p>`).join(""))), expect: shows("Payout 300 of many") },
    "change-fails": "not on this page: what an app changes, it says itself",
    offline: { act: async ({ page, ctx }) => { await inside(page).getByText("Payments audit, December").waitFor(); await ctx.setOffline(true); await page.getByRole("button", { name: "Reload" }).click(); }, expect: "The report didn't start within 5 seconds." },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
