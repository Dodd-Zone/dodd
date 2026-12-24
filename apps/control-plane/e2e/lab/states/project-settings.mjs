// P20, the Settings tab of a project: the ATLAS of frame 0053.
import { writeProjects, yaml } from "../../fixtures/projects.mjs";

const FILE = "content/projects/atlas/project.yaml";
const FULL = `${yaml("ATLAS")}repos:\n  - {id: atlas-api, remote: example/atlas-api}\n  - {id: atlas-web, remote: example/atlas-web}\nui:\n  widgets:\n    - {id: lag, label: Settlement lag, source: {file: lag.json}}\n    - {id: incidents, label: Open incidents, source: {file: incidents.json}}\n`;
const machine = (web) => `version: 1\nprojects:\n  ATLAS:\n    repos:\n      atlas-api: {base: ${JSON.stringify(process.cwd())}}\n      atlas-web: {base: ${JSON.stringify(web)}}\n`;
const at = (key) => `/projects/${key}?tab=settings`;
const field = (page, name) => page.locator(".dodd-project-settings").getByLabel(name);
const press = (page, name) => page.locator(".dodd-project-settings").getByRole("button", { name, exact: true }).click();
/** With the key: the bar refuses a press in the moment it appears. */
const save = (page) => page.locator(".dodd-project-settings").getByRole("button", { name: "Save changes", exact: true }).press("Enter");
const describe = async (page) => { await field(page, "Description").fill("Payouts, refunds and bank connectors for all of Europe"); };
const status = async (page, name) => {
  await field(page, "Status").click();
  await page.getByRole("option", { name, exact: true }).click();
};
const settings = (more = "") => `projects:\n  - {key: SIDE, name: Side project, description: Only in the settings${more}}\n`;

export const P20 = {
  url: at("ATLAS"),
  write: ({ ws, put }) => { writeProjects(ws); put(FILE, FULL); put(".dodd/machine.yaml", machine(process.cwd())); },
  states: {
    default: { expect: ["Identity", "The key cannot change", "Settlement lag, Open incidents", "Folder and repositories"] },
    leaving: {
      act: async ({ page }) => { await describe(page); await page.getByRole("navigation", { name: /: tabs$/ }).getByRole("link", { name: "Tasks", exact: true }).click(); await page.waitForURL(/tab=tasks/); await page.getByRole("navigation", { name: /: tabs$/ }).getByRole("link", { name: "Settings", exact: true }).click(); },
      expect: "1 unsaved change: description",
      never: "Leave without saving?",
    },
    "save-fails": {
      act: async ({ page }) => {
        await page.route("**/api/projects/ATLAS/settings", (route) => route.fulfill({ status: 503, json: { error: "Another writer holds the project files. Retry." } }));
        await describe(page);
        await save(page);
      },
      expect: "Could not save: Another writer holds the project files. Retry",
    },
    "wrong-input": { act: async ({ page }) => { await field(page, /^Name/).fill("Webhook delivery"); await save(page); }, expect: ["Webhook delivery already names the project ORBIT", "Could not save: see the name"] },
    conflict: {
      once: true,
      act: async ({ page, put }) => { await describe(page); put(FILE, FULL.replace("Payouts, refunds and bank connectors", "Words of an agent")); await save(page); },
      expect: ["The description is now “Words of an agent”", "Keep mine"],
    },
    "folder-missing": { change: ({ put, ws }) => put(".dodd/machine.yaml", machine(`${ws}/gone`)), expect: "folder missing" },
    "logo-too-big": {
      act: async ({ page }) => {
        const chooser = page.waitForEvent("filechooser");
        await press(page, "Browse for a logo");
        await (await chooser).setFiles({ name: "huge.png", mimeType: "image/png", buffer: Buffer.alloc(300 * 1024) });
      },
      expect: "huge.png has 300 KB, and a logo may have 256",
    },
    archived: { act: ({ page }) => status(page, "Archived"), expect: ["The list of projects shows it only under Archived.", "1 unsaved change: status"] },
    "settings-only": { change: ({ put }) => put("content/tasks/settings.yaml", settings()), url: at("SIDE"), expect: ["This project is kept in the task settings.", "Remove project", "It goes out of the task settings."] },
    "old-form": { change: ({ put }) => { put("content/tasks/settings.yaml", settings()); put("content/projects/side/project.yaml", "project: SIDE\nname: Side\n"); }, url: at("SIDE"), expect: ["This project's file is in an older form: content/projects/side/project.yaml.", "ask an agent to bring the file up to date"] },
    loading: "not on this page: it is over too soon: this tab reads only the project's own files",
    empty: "not on this page: a project always has a name and a key",
    "no-match": "not on this page: nothing is searched here",
    "source-unreadable": { change: ({ put }) => put("content/projects/kite/project.yaml", "version: 1\nkey: KITE\nname: [\n"), expect: ["Some of this page can't be read", "It can't change now"] },
    unreadable: { change: ({ put }) => put(FILE, "version: 1\nkey: ATLAS\nname: [\n"), expect: "This project can't be read", never: "Identity" },
    "old-data": {
      once: true,
      change: ({ block }) => block(".dodd/machine.yaml"),
      act: async ({ page, put }) => { put(FILE, "version: 1\nkey: ATLAS\nname: [\n"); await page.getByRole("button", { name: "Retry" }).first().press("Enter"); },
      expect: ["Payments platform can't be read now. This is from before.", "Identity"],
    },
    "unknown-record": { url: at("NOWHERE"), expect: "No project called “NOWHERE”" },
    long: {
      change: ({ put }) => put(FILE, `${FULL.replace(/name: .*/, `name: ${"The project whose name goes on for as long as it may ".repeat(2).slice(0, 80)}`).replace(/purpose: .*/, `purpose: ${"Everything-in-one-word-without-a-place-to-break-".repeat(5)}`)}aliases: [${Array.from({ length: 12 }, (_, i) => `Another name of it ${i + 1}`).join(", ")}]\n`),
      expect: "Another name of it 12",
    },
    one: "the same as default",
    many: { change: ({ put }) => put(FILE, `${yaml("ATLAS")}repos:\n${Array.from({ length: 30 }, (_, i) => `  - {id: repository-${i + 1}, remote: example/repository-${i + 1}}\n`).join("")}`), expect: "repository-30" },
    "change-fails": "the same as save-fails",
    offline: { act: async ({ page, ctx }) => { await describe(page); await ctx.setOffline(true); await save(page); }, expect: "Dodd isn't answering. What you typed is still here." },
    "read-only": "waits for a read-only view in the app: there is none yet",
  },
};
