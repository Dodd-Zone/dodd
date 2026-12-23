// P26, the Feed: one event of each kind and 120 older ones, frame 0057.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { NOW } from "../open.mjs";

const app = path.resolve(import.meta.dirname, "..", "..", "..");
const NEWEST = "Duplicate refund on retry";
const config = ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n");
const log = ({ put }, events) => put(".dodd/activity/2026-12.jsonl", events.map((event) => `${JSON.stringify({ kind: "task.edited", ref: "T-0001", detail: "notes", actor: "claude", via: "mcp", ...event })}\n`).join(""));
const receipt = ({ put }) => put(".dodd/updates/history/a.json", "{");

export const P26 = {
  url: "/activity",
  // The fixture is a program of its own. It gets the same made-up computer as the dashboard, so its clock stands at NOW too.
  write: ({ root, ws }) => {
    const claude = path.join(root, "homes", "claude");
    const { status, stderr } = spawnSync(process.execPath, ["--require", path.join(import.meta.dirname, "..", "computer.cjs"), "--import", "tsx", path.join(app, "e2e", "fixtures", "feed.ts"), ws, claude, "0"], { cwd: app, encoding: "utf8", windowsHide: true, env: { ...process.env, DODD_LAB_NOW: new Date(NOW).toISOString() } });
    if (status) throw new Error(`the events could not be written: ${stderr}`);
    return { env: { CLAUDE_CONFIG_DIR: claude } };
  },
  states: {
    default: { expect: [NEWEST, "Refund flow cleanup", "ledger-check", "Yesterday"] },
    "quiet-range": { write: (kit) => { config(kit); log(kit, [{ at: "2026-12-01T10:00:00.000Z", title: "The last thing that happened" }]); }, url: "/activity?since=7d", expect: ["Nothing happened in this range", "The last 7 days"] },
    "every-kind": "the same as default: it has one event of each kind",
    "record-gone": "the same as default: the task of one row is in the trash, so the row opens nothing",
    loading: { hold: NEWEST, expect: "Loading events", never: NEWEST },
    empty: { write: config, expect: "No events yet" },
    "no-match": { url: "/activity?q=nothing-like-it", expect: ["No events match these filters", "Clear filters"] },
    "source-unreadable": { change: receipt, expect: ["Some of this page can't be read", NEWEST] },
    unreadable: { cut: NEWEST, expect: ["Events can't be read", "Retry"], never: NEWEST },
    "old-data": {
      change: receipt,
      act: async ({ page, loseRefresh }) => { await loseRefresh(NEWEST); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Events can't be read now. These are the ones from before.", NEWEST],
    },
    "unknown-record": "not on this page: it opens nothing itself",
    long: { change: (kit) => log(kit, [{ at: "2026-12-22T13:00:00.000Z", title: `ATLAS-139 ${"A title that goes on for as long as anybody could type it ".repeat(3)}${"without-a-place-to-break-".repeat(6)}` }]), expect: "A title that goes on" },
    one: { write: (kit) => { config(kit); log(kit, [{ at: "2026-12-22T13:00:00.000Z", title: "The only thing that happened" }]); }, expect: "The only thing that happened", never: NEWEST },
    many: { url: "/activity?limit=100", expect: ["Event 1 of many", "Show more"], change: (kit) => log(kit, Array.from({ length: 700 }, (_, i) => ({ at: new Date(NOW - (i + 1) * 1800_000).toISOString(), title: `Event ${i + 1} of many` }))) },
    "change-fails": "not on this page: nothing is changed here",
    offline: {
      act: async ({ page, ctx }) => { await ctx.setOffline(true); await page.getByRole("searchbox", { name: "Search the feed" }).fill("nova"); },
      expect: ["The dashboard does not answer. These are the events from before.", NEWEST],
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
