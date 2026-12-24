// P16, the Projects list: twelve projects of frame 0046.
import { manifest, writeLabels, writeProjects, yaml } from "../../fixtures/projects.mjs";
import fs from "node:fs";

const retry = (page) => page.getByRole("button", { name: "Retry" }).press("Enter");
const twin = ({ put }) => put("content/projects/twin/project.yaml", yaml("ATLAS"));
const dialog = (page) => page.getByRole("dialog", { name: "Add project" });
const add = async (page) => {
  await page.locator(".dodd-toolbar").getByRole("button", { name: "Add project" }).click();
  await dialog(page).getByRole("textbox", { name: /^Name/ }).fill("Sample ledger");
};
const config = ({ put }) => put("dodd.config.yaml", "moduleRoots: []\n");

export const P16 = {
  url: "/projects",
  write: ({ ws }) => writeProjects(ws),
  states: {
    default: { expect: ["10 of 12 shown", "Payments platform", "Billing exports"] },
    "unknown-labels": { change: ({ ws }) => writeLabels(ws, ["OLD", "OLD", "MISC", "a-label-that-somebody-typed-in-full-a-long-time-ago", "2026-01-01-notes"]), expect: "5 tasks use project labels that are not projects" },
    "broken-files": { change: ({ ws }) => fs.writeFileSync(manifest(ws, "KITE"), "version: 1\nkey: KITE\nname: [\n"), act: ({ page }) => page.getByText("Details").click(), expect: ["1 project can't be read: KITE", "content/projects/kite/project.yaml is not a valid project file"] },
    "without-project": { url: "/tasks?project=none", expect: "6 of 60 shown" },
    add: { act: async ({ page }) => { await add(page); }, expect: "Where its files are on the computer Dodd runs on" },
    "folder-missing": {
      act: async ({ page, ws }) => {
        await add(page);
        const folder = dialog(page).getByRole("combobox", { name: /^Folder/ });
        // On a phone the field opens a sheet with a field of its own.
        await folder.click();
        const typing = page.getByRole("combobox", { expanded: true }).last();
        await typing.fill(`${ws}/not-there`);
        await typing.press("Enter");
      },
      expect: "This path is not there any more",
    },
    "key-taken": { act: async ({ page }) => { await add(page); await dialog(page).getByRole("textbox", { name: /^Key/ }).fill("ATLAS"); }, expect: "Another project has this key." },
    // Not held at a name: the layout knows the names of all projects, and its part of the answer comes before the page.
    loading: { hold: "Payouts, refunds and bank connectors", expect: "Loading projects", never: "Payments platform" },
    empty: { write: config, expect: "No projects yet" },
    "no-match": { url: "/projects?q=nothing-like-it", expect: ["No projects match these filters", "Clear filters"] },
    "source-unreadable": { change: ({ block }) => block(".dodd/decisions"), expect: ["Some of this page can't be read: Decisions", "– waiting"] },
    "question-damaged": { change: ({ put }) => put(".dodd/decisions/Q-damaged1.json", "{"), expect: ["Some of this page can't be read: Question Q-damaged1", "+ waiting", "– waiting"] },
    unreadable: { change: twin, expect: ["Projects can't be read", "Retry"], never: "Payments platform" },
    "old-data": {
      once: true,
      change: ({ block }) => block(".dodd/decisions"),
      act: async ({ page, atNow, ...kit }) => { atNow(() => twin(kit)); await retry(page); },
      expect: ["Projects can't be read now. These are the ones from before.", "Payments platform"],
    },
    "unknown-record": { url: "/projects/NOWHERE", expect: ["No project called “NOWHERE”", "All projects"] },
    long: {
      change: ({ put }) => put("content/projects/a-long-one/project.yaml", `version: 1\nkey: LONGESTKEY\nname: ${"The project whose name goes on for as long as it may ".repeat(2).slice(0, 80)}\npurpose: ${"Everything-in-one-word-without-a-place-to-break-".repeat(5)}\nstatus: active\n`),
      url: "/projects?sort=name", expect: ["LONGESTKEY", "11 of 13 shown"], never: "Incomplete:",
    },
    one: { write: (kit) => { config(kit); kit.put("content/projects/atlas/project.yaml", yaml("ATLAS")); }, expect: "1 of 1" },
    many: {
      change: ({ put }) => { for (let i = 1; i <= 188; i++) put(`content/projects/p${i}/project.yaml`, `version: 1\nkey: P${i}\nname: Project ${i} of many\nstatus: active\n`); },
      expect: ["198 of 200", "Show 50 more"],
    },
    "change-fails": {
      act: async ({ page }) => {
        await page.route("**/api/tasks/projects", (route) => route.fulfill({ status: 500, json: { error: "The list of projects (content/tasks/settings.yaml) can't be written: the disk is full. Check that it can be written to, then try again." } }));
        await add(page);
        await dialog(page).getByRole("button", { name: "Add project" }).press("Enter");
      },
      expect: "The project was not added",
    },
    offline: "waits for a word on a lost connection in the page kit (RD-27)",
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
