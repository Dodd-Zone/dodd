// P19, the Context tab of a project: the ATLAS of frame 0052.
import { fileOf } from "../../fixtures/project-context.mjs";
import { writeProjects } from "../../fixtures/projects.mjs";

const at = (more = "", key = "ATLAS") => `/projects/${key}?tab=context${more}`;
const RETRY = `content/${fileOf("retry-policy")}`;
const many = (count) => JSON.stringify({ version: 1, sources: Array.from({ length: count }, (_, i) => ({ id: `note-${i + 1}`, title: `Note ${i + 1} on payouts`, path: `projects/orbit/note-${i + 1}.md`, owner: "ATLAS" })) });

export const P19 = {
  url: at("&q=retry&item=retry-policy"),
  write: ({ ws, run }) => { writeProjects(ws); run("project-context.mjs"); },
  states: {
    default: { expect: ["Source revision", "When to retry"] }, // on a phone the source covers the list
    closed: { url: at("&q=retry"), expect: ["Matching evidence", "12 sources: 8 own, 4 shared", "Who to ask at the banks", "Name the bank before a replay", "2 decided updates", "Sends the payout webhooks"] },
    raw: { url: at("&item=retry-policy&view=raw"), expect: "status: agreed" },
    revision: { url: at("&item=retry-policy"), act: ({ page }) => page.locator(".dodd-panel summary").filter({ hasText: "Source revision" }).press("Enter"), expect: ["Listed in project-context.yaml", "Open in the Library"] },
    "main-sources": { url: at("&item=bank-b-timeouts"), expect: "Bank B needs a longer wait before a retry." },
    "update-stuck": { url: at(), change: ({ remove }) => remove(`content/${fileOf("dead-letters")}`), expect: "A file isn't available" },
    "no-context": { url: at("", "NOVA"), change: ({ remove }) => remove("project-context.yaml"), expect: ["NOVA has no sources yet", "No updates wait for NOVA", "No project is named as related"] },
    "context-unreadable": { url: at(), change: ({ put }) => put("project-context.yaml", "version: ["), expect: "Context can't be read" },
    "source-gone": { change: ({ remove }) => remove(RETRY), expect: "This source can't be shown" },
    loading: "not on this page: it is over too soon: only files of this PC are read",
    empty: "the same as no-context",
    "no-match": { url: at("&q=nothing-like-this"), expect: "No source holds “nothing-like-this”" },
    "source-unreadable": { url: at("&q=bank"), change: ({ block }) => block(RETRY), expect: ["Some of this page can't be read: Retry policy for payouts", "Can't be opened", "Who to ask at the banks"] },
    unreadable: "the same as context-unreadable",
    "old-data": "waits for a tab that keeps its last good content: today a tab that can't be read says so in its place",
    "unknown-record": { url: at("&item=no-such-source"), expect: "ATLAS has no such source" },
    long: {
      change: ({ put }) => put(RETRY, `# ${"A title that goes on and on ".repeat(8)}\n\n${"Everything-in-one-word-without-a-place-to-break-".repeat(8)}\n\n| ${"Column | ".repeat(12)}\n|${"---|".repeat(12)}\n| ${"a value | ".repeat(12)}\n`),
      expect: "Everything-in-one-word",
    },
    one: { url: at(), change: ({ put }) => put("project-context.yaml", JSON.stringify({ version: 1, sources: [{ id: "only", title: "The only note", path: fileOf("sepa-cutoffs"), owner: "ORBIT", sharedWith: ["ATLAS"] }] })), expect: "The only note" },
    many: { url: at(), change: ({ put }) => { put("project-context.yaml", many(130)); for (let i = 1; i <= 130; i++) put(`content/projects/orbit/note-${i}.md`, `# Note ${i}\n`); }, expect: "The search looks into all of them." },
    "change-fails": "not on this page: nothing is changed here",
    offline: { url: at(), act: async ({ page, ctx }) => { await page.getByRole("link", { name: "Retry policy for payouts" }).first().waitFor(); await ctx.setOffline(true); await page.getByRole("link", { name: "Retry policy for payouts" }).first().click(); }, expect: "The dashboard did not answer" },
    "read-only": "not on this page: nothing is changed here",
  },
};
