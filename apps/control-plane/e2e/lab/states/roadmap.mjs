// P13, the page of one roadmap: the workspace of e2e/fixtures/roadmap-page.mjs.
import { LONG, PR, SLUG, writeRoadmapPage } from "../../fixtures/roadmap-page.mjs";

const page = `/roadmaps/${SLUG}`;
const streams = `content/roadmaps/${SLUG}/streams`;
const readme = `content/roadmaps/${SLUG}/README.md`;
const only = ({ put }, steps) => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put(readme, "---\ntype: roadmap\ntitle: Payments 2027\n---\n");
  if (steps) put(`${streams}/only.yaml`, `stream: only\ntitle: Only stream\nphases:\n  - id: "1"\n    title: Work\n    items:\n${steps}`);
};
const many = (put, name, count) => put(`${streams}/${name}.yaml`, `stream: ${name}\ntitle: ${name}\nphases:\n  - id: "1"\n    title: Work\n    items:\n${Array.from({ length: count }, (_, i) => `      - { step: "1.${i + 1}", title: ${name} step ${i + 1}, status: todo }\n`).join("")}`);
const TITLE = "Retry failed payouts";

export const P13 = {
  url: page,
  write: ({ ws }) => writeRoadmapPage(ws),
  states: {
    default: { expect: ["Payments 2027", TITLE, "Drifting: 1 step", "Decide in Review"] },
    "stream-unreadable": { change: ({ put }) => put(`${streams}/zeta.yaml`, "stream: [\n"), expect: "can't be read. Correct its file, then retry." },
    "blocked-waiting-closed": {
      change: ({ put }) => put(`${streams}/gates.yaml`, `stream: gates\ntitle: Gates\nphases:\n  - id: "1"\n    title: Work\n    items:\n      - { step: "1.1", title: Sign the contract, status: waiting }\n      - { step: "1.2", title: Open the account, status: blocked, blocked_by: ["1.1"] }\n      - { step: "1.3", title: Pick the bank, status: done, note: "Proof: the contract was checked" }\n`),
      url: `${page}?status=all`, expect: ["Open the account", "Waits on Sign the contract", "Old dashboard"],
    },
    "task-open": { act: async ({ page: at }) => { await at.getByRole("link", { name: TITLE }).first().click(); }, expect: "Linked records" },
    "old-pr-state": {
      change: ({ put }) => put(".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: "open", checkedAt: new Date(Date.now() - 9 * 86_400_000).toISOString() } })),
      expect: "PR #412 open, as of 9 days ago",
    },
    loading: "not on this page: it is sent whole, so that an unknown roadmap answers 404",
    empty: { write: (kit) => only(kit), expect: "This roadmap has no streams yet" },
    "no-match": { url: `${page}?q=nothing-like-it`, expect: ["No steps match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ put }) => put("content/tasks/T-0001-step.md", "---\nid: T-0001\ntitle: [\n---\n"), expect: "Task T-0001: Its file can't be read." },
    unreadable: { change: ({ block }) => block(streams), expect: ["The roadmap can't be read", "Retry"], never: TITLE },
    "old-data": {
      once: true,
      act: async ({ page: at, block, put }) => {
        block(streams);
        // The page may not listen for changes yet: change its file again until it has read anew.
        const lost = at.getByText("The roadmap can't be read now. What you see is from before.");
        for (let turn = 1; turn <= 6 && !(await lost.isVisible()); turn++) {
          put(readme, `---\ntype: roadmap\ntitle: Payments 2027\nproject: ATLAS\n---\n\nTurn ${turn}.\n`);
          await lost.waitFor({ timeout: 2000 }).catch(() => {});
        }
      },
      expect: ["The roadmap can't be read now. What you see is from before.", TITLE],
    },
    "unknown-record": { url: "/roadmaps/no-such-plan", expect: ["No roadmap called “no-such-plan”", "All roadmaps"], never: TITLE },
    long: {
      change: ({ put }) => put(`${streams}/long.yaml`, `stream: long\ntitle: ${"A stream whose title goes on for as long as anybody could type it ".repeat(2)}\nphases:\n  - id: "1"\n    title: Work\n    items:\n      - { step: "1.1", title: ${LONG}, status: todo, note: "${"A note that says much. ".repeat(20)}" }\n`),
      expect: "A note that says much.",
    },
    one: { write: (kit) => only(kit, `      - { step: "1.1", title: The only step, status: todo }\n`), expect: "The only step" },
    many: { change: ({ put }) => { for (let i = 1; i <= 27; i++) many(put, `many-${String(i).padStart(2, "0")}`, 14); }, expect: "many-27 step 14" },
    "change-fails": {
      act: async ({ page: at }) => {
        await at.route("**/api/roadmaps/pr-status", (route) => route.fulfill({ status: 500, json: { error: "The file is locked" } }));
        await at.getByRole("button", { name: "Refresh pull request states" }).click();
      },
      expect: "Could not refresh the pull request states: the file is locked. What you see is from before.",
    },
    offline: {
      act: async ({ page: at, ctx }) => { await ctx.setOffline(true); await at.getByRole("button", { name: "Refresh pull request states" }).click(); },
      expect: "Could not refresh the pull request states: Dodd isn't answering. If it doesn't come back in a minute, start Dodd again. What you see is from before.",
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
