// P25, Sessions: the ones of frame 0056, seven of the owner's own, a job's run and two that agents started.
import fs from "node:fs";
import path from "node:path";
import { AGENTS, claudeId, files, OWN, RETRY, SUBAGENTS, writeClaude, writeMany, writeNoSessions, writeSessions } from "../../fixtures/sessions.mjs";

const homes = (root) => path.join(root, "homes");
const [NEWEST, LOG] = OWN;
const LONG = `${"A question that goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`;
/** The state is there once all of them can be searched. */
const all = (n) => (page) => page.getByText(`${n} of 10 shown`);

export const P25 = {
  url: "/sessions",
  write: ({ ws, root }) => ({ env: writeSessions(ws, homes(root)) }),
  states: {
    default: { expect: [NEWEST, LOG, "ATLAS ATLAS-142", "2 subagents", "Working now", "48 min"], never: AGENTS },
    unfolded: {
      act: async ({ page }) => page.getByRole("button", { name: /^2 subagents/ }).click(),
      expect: [...SUBAGENTS, "Done", "19 min"],
    },
    "by-me": "the same as default: the list begins with the owner's own",
    "by-agents": { url: "/sessions?by=agents", expect: [...AGENTS, "Job", "26 min"], never: OWN },
    all: { url: "/sessions?by=all", expect: [...AGENTS, "10 of 10 shown", NEWEST] },
    live: { url: "/sessions?status=active", expect: ["Working now", "1 of 10 shown"], never: LOG },
    "words-found": { url: "/sessions?q=timeout", expect: [(page) => page.locator(".dodd-session-excerpt mark"), "5 of 10 shown"], never: "NOVA rates refresh" },
    "stopped-early": {
      // A file stands where the search keeps its index.
      change: ({ block }) => block(".dodd/cache/sessions-index"),
      url: "/sessions?q=timeout", expect: ["Searched 0 of 7 sessions", "Nothing found, but not every session could be searched"],
    },
    open: { url: `/sessions?session=${RETRY}`, expect: [NEWEST, "48 min", "The worker hits a hard request timeout"] },
    "very-long": {
      change: ({ root }) => writeClaude(homes(root), claudeId(1), [NEWEST, ...Array.from({ length: 700 }, (_, i) => `Part ${i + 1} is done.`)], { ago: 60_000, minutes: 600, talk: true }),
      url: `/sessions?session=${RETRY}`, expect: [NEWEST, /messages? in the middle are not shown/],
    },
    "session-gone": { url: `/sessions?session=claude-code:${claudeId(999)}`, expect: ["Session not found", NEWEST] },
    "unknown-record": "the same as session-gone",
    "tool-unreadable": {
      change: ({ root }) => { const { codexHome } = files(homes(root)); fs.rmSync(codexHome, { recursive: true }); fs.writeFileSync(codexHome, ""); },
      expect: ["Some of this page can't be read: Codex", NEWEST], never: LOG,
    },
    "source-unreadable": "the same as tool-unreadable",
    loading: { hold: NEWEST, expect: "Loading sessions", never: NEWEST },
    empty: { write: ({ ws, root }) => ({ env: writeNoSessions(ws, homes(root)) }), expect: "No sessions yet", never: NEWEST },
    "no-match": { url: "/sessions?project=HELIX&status=active", expect: ["No sessions match these filters", "Clear filters"], never: NEWEST },
    unreadable: { cut: NEWEST, expect: ["Sessions can't be read", "Retry"], never: NEWEST },
    "old-data": {
      act: async ({ page, loseRefresh }) => { await loseRefresh(NEWEST); await page.getByRole("searchbox", { name: "Search sessions" }).fill("gateway"); },
      expect: ["Sessions can't be read now. These are the ones from before.", NEWEST],
    },
    long: { change: ({ root }) => writeClaude(homes(root), claudeId(9), [LONG, "Done."], { ago: 5 * 60_000 }), expect: "A question that goes on" },
    one: { write: ({ ws, root }) => { const env = writeNoSessions(ws, homes(root)); writeClaude(homes(root), claudeId(1), ["The only session there is", "Done."]); return { env }; }, expect: ["The only session there is", "1 of 1 shown"], never: NEWEST },
    many: { change: ({ root }) => writeMany(homes(root), 120), expect: ["Session 1 of many about the ledger", "Show more", "127 of 130 shown"] },
    "change-fails": "not on this page: nothing is changed here",
    offline: {
      act: async ({ page, ctx }) => { await ctx.setOffline(true); await page.getByRole("searchbox", { name: "Search sessions" }).fill("nova"); },
      expect: ["The dashboard does not answer. These are the sessions from before.", NEWEST],
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
