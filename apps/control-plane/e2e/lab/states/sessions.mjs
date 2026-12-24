// P25, Sessions: the ones of frame 0056, seven of the owner's own, a job's run and two that agents started.
import fs from "node:fs";
import path from "node:path";
import { AGENTS, claudeId, codexId, files, OWN, RETRY, SUBAGENT, SUBAGENTS, writeClaude, writeMany, writeNoSessions, writeSessions } from "../../fixtures/sessions.mjs";

const homes = (root) => path.join(root, "homes");
const [NEWEST, LOG] = OWN;
const LONG = `${"A question that goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}`;
/** The state is there once all of them can be searched. */
const all = (n) => (page) => page.getByText(`${n} of 10 shown`);

/** Where the list stands beside the open session, it is read to its end: the search has looked at every session. */
const listRead = (words) => async ({ page }) => { if (page.viewportSize().width > 1240) await page.locator(".dodd-page .dodd-row").getByText(words).first().waitFor(); };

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
      url: "/sessions?q=timeout", expect: ["Searched 0 of 7 sessions. The search index can't be written.", "Retry", "Nothing found, but not every session could be searched"],
    },
    // The transcript, the details beside it, and on a phone their fold.
    open: { url: `/sessions?session=${RETRY}`, act: listRead("48 min"), expect: [NEWEST, "The worker hits a hard request timeout", "Session details", `Subagent: ${SUBAGENTS[0]}`] },
    "open-details": { url: `/sessions?session=${RETRY}`, act: async ({ page }) => { await listRead("48 min")({ page }); await page.locator(".dodd-transcript").waitFor(); const fold = page.locator(".dodd-session-fold summary").first(); if (await fold.count()) await fold.press("Enter"); }, expect: ["Where it ran", "Claude Code · atlas-api", "Payouts reliability", "Payments 2027", "Open in the Library"] },
    "open-tools": { url: `/sessions?session=${RETRY}`, act: async ({ page }) => { await listRead("48 min")({ page }); await page.getByRole("button", { name: /1 failed/ }).press("Enter"); }, expect: ["1 of 18 tests failed", "Refused"] },
    "open-subagent": { url: `/sessions?session=${SUBAGENT}`, act: listRead("48 min"), expect: [SUBAGENTS[0], "Main agent", "Done"] },
    "words-in-transcript": { url: `/sessions?q=timeout&session=${RETRY}`, act: listRead("gateway timeout"), expect: [/timeout · 1 of 4/, (page) => page.locator(".dodd-transcript mark")] },
    "open-partly": { change: ({ put }) => put("content/roadmaps/payments-2027/streams/retries.yaml", "phases: [\n"), url: `/sessions?session=${RETRY}`, act: listRead("48 min"), expect: ["Some of this session can't be read", "The worker hits a hard request timeout"] },
    "open-unreadable": { url: `/sessions?session=codex:${codexId(1)}`, change: ({ root }) => { const { codexHome } = files(homes(root)); fs.rmSync(codexHome, { recursive: true }); fs.writeFileSync(codexHome, ""); }, expect: ["This session can't be read", "Retry"] },
    "very-long": {
      change: ({ root }) => writeClaude(homes(root), claudeId(1), [NEWEST, ...Array.from({ length: 700 }, (_, i) => `Part ${i + 1} is done.`)], { ago: 60_000, minutes: 600, talk: true }),
      url: `/sessions?session=${RETRY}`, expect: [NEWEST, /messages? (is|are) not shown/],
    },
    "session-gone": { url: `/sessions?session=claude-code:${claudeId(999)}`, expect: ["Not found", "This session has no transcript on this computer"] },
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
      expect: ["Dodd isn't answering. If it doesn't come back in a minute, start Dodd again. These are the sessions from before.", NEWEST],
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
