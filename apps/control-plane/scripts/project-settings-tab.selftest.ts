// Self-test of the Settings form (app/projects/[key]/tabs/settings/form.ts): what a project gives the fields, what a save of them sends, and
// what a refusal says where. The route and its files are scripts/project-settings-form.selftest.ts.
// Run: node --import tsx scripts/project-settings-tab.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { draftOf, firstTabs, LOGO_MAX_KIB, refusalOf, removedUnsure, saveOf, shownAs, untouched } from "../app/projects/[key]/tabs/settings/form";
import { LOGO_MAX_BYTES } from "../lib/project-branding";
import type { ProjectSettingsForm } from "../lib/project-settings-form";

const form = {
  key: "ATLAS", kind: "file", revision: "r1", editable: [], folder: null, repositories: [], unread: [],
  values: { name: "Atlas", description: null, status: null, color: "#3d8bfd", aliases: ["Payments"], defaultTab: null }, logo: { href: null, path: "assets/logo.svg" },
} as ProjectSettingsForm;

test("what isn't set has the value that the dashboard gives it", () => {
  assert.deepEqual(draftOf(form), { name: "Atlas", alias: "", description: "", status: "active", logo: "assets/logo.svg", color: "#3D8BFD", defaultTab: "overview" });
});

test("a save sends only what changed", () => {
  assert.deepEqual(saveOf(form, { status: "archived" }), { ifRevision: "r1", patch: { status: "archived" } });
  assert.deepEqual(saveOf(form, { description: "", defaultTab: "overview" }).patch, { description: "", defaultTab: null });
  assert.deepEqual(saveOf(form, { alias: "Payouts" }).patch, { aliases: ["Payments", "Payouts"] }, "the names that are there stay");
  assert.deepEqual(saveOf(form, { alias: " " }).patch, {});
  assert.deepEqual(saveOf(form, { logo: "" }), { ifRevision: "r1", patch: {}, logo: null });
  assert.deepEqual(saveOf(form, { logo: "data:image/svg+xml;base64,PHN2Zz4=" }).logo, { type: "image/svg+xml", data: "PHN2Zz4=" });
});

test("an id that is one of Dodd's tabs by now still means the project's page", () => {
  const own = [{ id: "overview", name: "Overview" }, { id: "missions", name: "Missions" }];
  const custom = { tabs: [{ id: "weekly", name: "Weekly" }, { id: "missions-page", name: "Our plan" }], moved: new Map([["missions", "missions-page"]]) };
  assert.deepEqual(firstTabs(own, custom, "missions").map((t) => Object.values(t).join(": ")), ["overview: Overview", "weekly: Weekly", "missions: Our plan"]);
  assert.deepEqual(firstTabs(own, custom, "missions-page").at(-1), { id: "missions-page", name: "Our plan" });
  assert.deepEqual(firstTabs(own, { tabs: [], moved: new Map() }, null), own);
});

test("a value from elsewhere is said as its field says it", () => {
  const tabs = [{ id: "overview", name: "Overview" }];
  assert.deepEqual([shownAs("status", "archived", tabs), shownAs("defaultTab", "overview", tabs), shownAs("defaultTab", "gone", tabs), shownAs("defaultTab", "settings", tabs), shownAs("logo", "", tabs), shownAs("color", "#3D8BFD", tabs), shownAs("description", "", tabs)], ["Archived", "Overview", "gone (not there now)", "Settings (the project opens with Overview)", "No logo", "#3D8BFD", ""]);
});

test("a refusal stands at its field, and the Save bar names the field", () => {
  assert.deepEqual(refusalOf([{ field: "aliases", message: "Orbit already names the project ORBIT" }, { field: "logo", message: "it is larger than 256 KB" }], "x"),
    { fields: { alias: "Orbit already names the project ORBIT", logo: "It is larger than 256 KB" }, words: "see the other name, logo" });
  assert.deepEqual(refusalOf([{ field: "(project)", message: "the file is written between braces" }], "x"), { fields: {}, words: "the file is written between braces" });
  assert.deepEqual(refusalOf([], "Another writer holds the project files. Retry"), { fields: {}, words: "Another writer holds the project files. Retry" });
});

test("a change elsewhere is in the way only when it is of the same field", () => {
  const now = { ...form, values: { ...form.values, status: "paused" } };
  assert.ok(untouched(now, { description: "", logo: "assets/logo.svg" }));
  assert.ok(!untouched(now, { description: "", status: "active" }));
});

test("the page and the server agree how large a logo may be", () => assert.equal(LOGO_MAX_KIB * 1024, LOGO_MAX_BYTES));

// A review of #535: the tasks could not be listed after the save, and the page said "was removed" as if all of them had moved.
test("a removed project whose tasks nobody could look at says so, and where to look", () => {
  const side = { key: "SIDE", name: "Side project" };
  assert.equal(removedUnsure(side, 5, "Docs site"), "Side project was removed. It is not known whether all of its 5 tasks moved to Docs site: look in Tasks for what is still under Side project or SIDE.");
  assert.match(removedUnsure(side, 1), /whether its task moved to no project: look in Tasks/);
  assert.match(removedUnsure(side, 0), /whether every task under it moved to no project: look in Tasks/);
});
