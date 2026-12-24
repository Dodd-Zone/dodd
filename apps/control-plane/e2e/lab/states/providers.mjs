// P29, Providers: the homes of three tools on a made-up computer, frame 0070.
import { machineFile, writeHomes } from "../../fixtures/homes.mjs";
import fs from "node:fs";

const settings = ({ ws }, text) => fs.writeFileSync(machineFile(ws), text);

export const P29 = {
  url: "/system?tab=providers",
  write: ({ root }) => writeHomes(root),
  states: {
    default: { expect: ["~/.claude", "1,284 sessions", "Can't be read", "Not used here", "Folder missing", "Not a session folder"] },
    readable: { change: (kit) => settings(kit, "version: 1\n"), expect: ["Readable", "~/.claude"], never: "Folder missing" },
    "folder-missing": "the same as default: one home of the usual page is missing",
    "not-a-session-folder": "the same as default: one home of the usual page is that",
    "save-fails": "waits for the panel of a home (RD-66)",
    skipped: { change: (kit) => settings(kit, kit.made.machine(["relative/ATLAS", 7])), expect: "entries for further homes were skipped" },
    loading: { hold: "~/.claude", expect: "Loading homes", never: "~/.claude" },
    empty: "not on this page: the three tools always stand here",
    "no-match": "not on this page: there is no filter",
    "source-unreadable": { change: (kit) => settings(kit, "agentHomes: [\n"), expect: "The settings of this computer can't be read. Further homes are missing from this list" },
    unreadable: { cut: "~/.claude", expect: ["Homes can't be read", "Retry"], never: "~/.claude" },
    "old-data": {
      change: (kit) => settings(kit, "agentHomes: [\n"),
      act: async ({ page, loseRefresh }) => { await loseRefresh("~/.claude"); await page.getByRole("button", { name: "Retry" }).press("Enter"); },
      expect: ["Homes can't be read now. These are the ones from before.", "~/.claude"],
    },
    "unknown-record": "waits for the panel of a home (RD-66)",
    long: { change: (kit) => { const home = `${kit.made.user}/${"a-folder-in-a-folder/".repeat(9)}claude`; fs.mkdirSync(`${home}/projects`, { recursive: true }); settings(kit, kit.made.machine([home])); }, expect: "a-folder-in-a-folder" },
    one: "not on this page: the three tools always stand here",
    many: "not on this page: ten further homes are the limit",
    "change-fails": "waits for the panel of a home (RD-66)",
    offline: "waits for the panel of a home (RD-66)",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
