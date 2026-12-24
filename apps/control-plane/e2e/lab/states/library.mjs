// P22, the Library and its open document: the documents of frame 0058.
import fs from "node:fs";
import path from "node:path";
import { fileOf, idOf, writeDocument, writeLibrary } from "../../fixtures/library.mjs";

const at = (id) => `/library?item=${encodeURIComponent(id)}`;
const NEWEST = "Content health 14";
const markRead = (page) => page.getByRole("button", { name: "Mark read", exact: true }).press("Enter");
const learning = (kit, name, title, text) => writeDocument(kit.ws, `vault/learnings/${name}/README.md`, { title, date: "2026-12-20" }, `# ${title}\n\n${text}`, 3600_000);
/** A square of 1 by 1. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const opened = (name) => at(`vault/learnings/${name}/README.md`);

export const P22 = {
  url: "/library",
  write: ({ ws }) => writeLibrary(ws),
  states: {
    default: { expect: [NEWEST, "Audit the ATLAS payout rounding"] },
    "unread-report": { url: at(idOf.report(14)), expect: "The quarterly zanzibar check found nothing." },
    "item-gone": { url: at("vault/never/README.md"), expect: "This document is not there any more. It may have been moved, renamed or deleted." },
    image: {
      change: (kit) => { learning(kit, "a-picture", "Where the button stands", "![The new button](shot.png)\n\nIt moved to the end of the line.\n\n![The old one](gone.png)"); fs.writeFileSync(path.join(path.dirname(fileOf(kit.ws, "vault/learnings/a-picture/README.md")), "shot.png"), PNG); },
      url: opened("a-picture"), expect: ["It moved to the end of the line.", "The old one (this picture is not there, or can't be shown)"],
    },
    code: { change: (kit) => learning(kit, "some-code", "Replay a dead letter", `\`\`\`js\nexport async function replay(event) {\n  const answer = await send(event, { retries: 3, waitMs: 250 });\n  if (!answer.ok) throw new Error("the partner did not answer");\n}\n\`\`\`\n\nRun it with \`node replay.mjs\`.`), url: opened("some-code"), expect: "the partner did not answer" },
    "large-file": { change: (kit) => learning(kit, "a-large-one", "Every payout of the year", Array.from({ length: 4000 }, (_, i) => `- Payout ${i + 1} went out on time.`).join("\n")), url: opened("a-large-one"), expect: "Payout 1 went out on time." },
    "broken-link": { url: at(idOf.mission("2026-12-01-payout-audit")), expect: "never-written (no document has this name)" },
    "link-card": {
      height: 2400, // the card closes when the window changes its size, as the lab's does for a long page
      change: (kit) => learning(kit, "a-link", "What the audit found", "It began with [[2026-12-01-payout-audit]]."), url: opened("a-link"),
      act: async ({ page }) => { const link = page.locator("a.wiki-link").first(); await link.waitFor(); await link.focus(); }, expect: (page) => page.locator(".dodd-link-card").getByText("Active"),
    },
    "newer-file": "not on this page: a note is edited in the Inbox (changed-elsewhere of P14)",
    "search-fails": { url: "/library?q=zanzibar", before: (page) => page.route("**/api/search?*", (route) => route.fulfill({ status: 500, body: "{}" })), expect: "The text of documents can't be searched now." },
    loading: { hold: NEWEST, expect: "Loading documents", never: NEWEST },
    empty: "not on this page: the instructions of Dodd's own jobs always stand here",
    "no-match": { url: "/library?q=nothing-like-it&type=report", expect: ["No documents match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ block }) => block("content/vault"), expect: ["Some of this page can't be read: content/vault", NEWEST] },
    unreadable: { cut: NEWEST, expect: ["Documents can't be read", "Retry"], never: NEWEST },
    "old-data": {
      change: ({ block }) => block("content/vault"),
      act: async ({ page, loseRefresh }) => { await loseRefresh(NEWEST); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Documents can't be read now. These are the ones from before.", NEWEST],
    },
    "unknown-record": "the same as item-gone",
    long: { change: (kit) => learning(kit, "a-long-one", `${"A document whose title goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`, "Text."), url: opened("a-long-one"), expect: "A document whose title goes on" },
    one: "not on this page: the instructions of Dodd's own jobs always stand here",
    many: { change: (kit) => { for (let i = 1; i <= 400; i++) learning(kit, `more-${i}`, `Learning ${i} of many`, "Text."); }, expect: "Show 50 more" },
    "change-fails": { url: at(idOf.report(14)), act: async ({ page }) => { await page.route((u) => u.pathname === "/api/reports/read", (r) => r.fulfill({ status: 500, json: { error: "The file is locked" } })); await markRead(page); }, expect: "Not marked read: The file is locked. Try again." },
    offline: { url: at(idOf.report(14)), act: async ({ page, ctx }) => { await ctx.setOffline(true); await markRead(page); }, expect: "Not marked read: Dodd isn't answering. If it doesn't come back in a minute, start Dodd again." },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
