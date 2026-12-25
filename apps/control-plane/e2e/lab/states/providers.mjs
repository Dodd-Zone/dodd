// P29, Providers: the homes of three tools on a made-up computer, and the panel of one of them, frame 0070.
import { machineFile, writeHomes } from "../../fixtures/homes.mjs";
import fs from "node:fs";

const settings = ({ ws }, text) => fs.writeFileSync(machineFile(ws), text);
const HOME = "~/profiles/t3/claude";
const panel = (page) => page.locator(".dodd-panel");
/** Opens the home of the usual page that stands second, then renames it: the Save bar is there. */
const rename = async (page) => {
  await page.locator(".dodd-page .home-row").filter({ hasText: HOME }).locator("a").press("Enter");
  await panel(page).getByRole("textbox", { name: "Name" }).fill("T3 profile");
};
const save = (page) => panel(page).getByRole("button", { name: "Save" }).press("Enter");

export const P29 = {
  url: "/system?tab=providers",
  write: ({ root }) => writeHomes(root),
  states: {
    default: { expect: ["~/.claude", "1,284 sessions", "Can't be read", "Not used here", "Folder missing", "Not a session folder"] },
    readable: { change: (kit) => settings(kit, "version: 1\n"), expect: ["Readable", "~/.claude"], never: "Folder missing" },
    "folder-missing": "the same as default: one home of the usual page is missing",
    "not-a-session-folder": "the same as default: one home of the usual page is that",
    "save-fails": {
      act: async ({ page }) => {
        await page.route("**/api/providers/homes", (route) => route.fulfill({ status: 422, json: { error: "Another home of this tool is called “T3 profile”." } }));
        await rename(page);
        await save(page);
      },
      expect: "Another home of this tool is called",
    },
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
    "unknown-record": { url: "/system?tab=providers&home=claude-000000000000", expect: "That home isn't in this list" },
    long: { change: (kit) => { const home = `${kit.made.user}/${"a-folder-in-a-folder/".repeat(9)}claude`; fs.mkdirSync(`${home}/projects`, { recursive: true }); settings(kit, kit.made.machine([home])); }, expect: "a-folder-in-a-folder" },
    one: "not on this page: the three tools always stand here",
    many: "not on this page: ten further homes are the limit",
    "change-fails": {
      act: async ({ page }) => {
        await page.route("**/api/providers/homes", (route) => route.fulfill({ status: 500, json: { error: "The change did not go through." } }));
        await page.locator(".dodd-page .home-row").filter({ hasText: HOME }).locator("a").press("Enter");
        await panel(page).getByRole("button", { name: "Remove home" }).press("Enter");
        await panel(page).getByRole("button", { name: "Remove home" }).last().press("Enter");
      },
      expect: "The home was not removed: The change did not go through.",
    },
    offline: {
      act: async ({ page, ctx }) => {
        await rename(page);
        await ctx.setOffline(true);
        await save(page);
      },
      expect: "Dodd isn't answering",
    },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
