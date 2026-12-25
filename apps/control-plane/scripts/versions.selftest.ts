// Self-test: System > Versions and updates without a browser: the rows (lib/version-rows.ts), what stands above and under them
// (lib/version-history.ts) and the list as it is drawn (components/versions/VersionsList.tsx).
//   - one state a row, the most serious first, with every reason; a pack that does not run is Off, Held, Not compatible or Unavailable;
//   - "Not checked yet" and "Check failed" are never shown as the installed version or as up to date;
//   - an update whose last step is younger than half an hour is running, an older one did not finish; a failure that a later run made good is history;
//   - one button updates, and it names all that it takes; the staging dashboard has none.
// The loader is in pack-state.selftest.ts, the actions and the browser in e2e/specs/36-versions-list.spec.mjs.
// Run: node --import tsx scripts/versions.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { InstallStatus, MigrationRow, PackRelease, ReleaseCheckRepo } from "../lib/data/install";
import type { PackStateRow } from "../lib/pack-state";
import type { VersionsPage } from "../lib/pages/versions";
import type { UpdateHistoryRow } from "../lib/update-history";
import { fileProblemInWords, invalidInWords, withoutContent } from "../lib/format/invalid-file";
import { atWork, attemptDetails, attemptInWords, installAlerts, inWords, lastCheckLine, noteInWords, waitingMigrations, workInWords, type WaitingMigration } from "../lib/version-history";
import { shownState, stillSo } from "../lib/pack-row";
import { readTogether } from "../lib/read-together";
import { clearedStatus, isUpdateStatus } from "../lib/update-steps";
import { afterCheck, jobsText, releaseTagText, placedRows, versionRows, waitingUpdates } from "../lib/version-rows";

const NOW = Date.parse("2026-12-15T10:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const repo = (name: string, latest: string, over: Partial<ReleaseCheckRepo> = {}): ReleaseCheckRepo => ({ kind: name === "dodd-core" ? "core" : "pack", name, current: latest, latest, newer: [], atTag: latest, fetchError: null, ...over });
const release = (name: string, version: string, over: Partial<PackRelease> = {}): PackRelease => ({ name, dir: `C:/x/packs/${name}`, version, newerRelease: null, atTag: version, uncommitted: 0, revision: null, ...over });
const pack = (id: string, state: PackStateRow["state"] = "active", over: Partial<PackStateRow> = {}): PackStateRow => ({ id, version: "1.0.0", state, reasons: [], modules: [], dir: `C:/x/packs/${id}`, override: null, switchable: true, switchBlocked: null, ...over });
const check = (repos: ReleaseCheckRepo[], minutes = 120) => ({ checkedAt: ago(minutes), errors: [], repos });
const install = (over: Partial<InstallStatus> = {}): InstallStatus => ({
  version: "0.65.0", instance: null, layout: "versions", branch: null, behind: null, ahead: null, newerRelease: null, uncommitted: 0, migrations: [], migrationsError: null, packProblems: [], packNotes: [], packsChecked: 0,
  packs: [], atTag: "0.65.0", lastCheck: check([repo("dodd-core", "0.65.0")]), lastUpdate: null, lastCliUpgrade: null, lastUpdateSuperseded: false, lastCliUpgradeSuperseded: false, staging: false, ...over,
});
const core = (over: Partial<InstallStatus>) => versionRows(install(over), [], [], {}, NOW)[0]!;

test("the state of the core", () => {
  const cases: [Partial<InstallStatus>, string, string, RegExp | null][] = [
    [{}, "done", "Up to date", null],
    [{ newerRelease: "0.66.0" }, "waiting", "Update ready", null],
    [{ atTag: null }, "attention", "Not a release", /release/i],
    [{ atTag: null, headUnread: true }, "unknown", "Not known", /tag could not be read/],
    [{ tagsUnread: true }, "unknown", "Not known", /could not list its releases/],
    [{ uncommitted: 2 }, "attention", "Changed here", /2/],
    // `git status` gave no answer: never "Up to date".
    [{ uncommitted: null }, "unknown", "Not known", /local changes could not be checked/i],
    [{ lastCheck: check([repo("dodd-core", "0.65.0", { fetchError: "offline" })]) }, "unknown", "Not known", /could not fetch: offline/],
    [{ lastCheck: check([repo("other", "0.65.0")]) }, "unknown", "Not known", /did not cover it/],
    [{ lastCheck: check([repo("dodd-core", "0.65.0")], 60 * 24 * 10) }, "attention", "Check is old", /./],
    [{ lastUpdate: { state: "failed", at: ago(60), what: ["core 0.64.0 -> 0.65.0"], error: "npm stopped" } as InstallStatus["lastUpdate"] }, "failed", "Update failed", /./],
  ];
  for (const [over, kind, label, reason] of cases) {
    const row = core(over);
    assert.deepEqual(row.state, { kind, label }, label);
    const repos = over.lastCheck?.repos;
    assert.equal(row.unchecked, repos?.some((r) => r.fetchError) ? "unreached" : repos?.some((r) => r.name !== "dodd-core") ? "old" : undefined, label);
    if (reason) assert.match(row.reasons.join(" "), reason, label);
    else assert.deepEqual(row.reasons, [], label);
  }
  // Before the first check nothing was compared: only the word, and why stands once, under the title of the page.
  assert.deepEqual([core({ lastCheck: null }).state, core({ lastCheck: null }).reasons, core({ lastCheck: null }).unchecked], [{ kind: "unknown", label: "Not known" }, [], "never"]);
  assert.deepEqual(core({ lastCheck: null, atTag: null }).reasons, ["Not at a release tag"], "nor beside another reason");
});

test("a restart that failed marks no row, and an update only those that it named", () => {
  const states = [pack("backups"), pack("notes")];
  const labels = (last: object) => {
    const s = install({ packs: [release("backups", "1.4.2"), release("notes", "1.0.0")], lastCheck: check([repo("dodd-core", "0.65.0"), repo("backups", "1.4.2"), repo("notes", "1.0.0")]), lastUpdate: { at: ago(60), error: "it did not start", ...last } as InstallStatus["lastUpdate"] });
    return versionRows(s, states, [], {}, NOW).map((r) => r.state.label);
  };
  assert.deepEqual(labels({ state: "failed", what: [] }), ["Up to date", "Up to date", "Up to date"], "a restart");
  assert.deepEqual(labels({ state: "failed" }), ["Up to date", "Up to date", "Up to date"], "it failed before it had a plan, so nothing was changed");
  assert.deepEqual(labels({ state: "failed", what: ["backups 1.4.1 -> 1.4.2"] }), ["Up to date", "Update failed", "Up to date"]);
  assert.deepEqual(labels({ state: "rollback-incomplete", what: ["core 0.64.0 -> 0.65.0", "notes 0.9.0 -> 1.0.0"] }), ["Update failed", "Up to date", "Update failed"]);
  assert.deepEqual(labels({ state: "failed", upgradeState: "updated", what: ["backups 1.4.1 -> 1.4.2"] }), ["Up to date", "Up to date", "Up to date"], "the versions are in place; only the restart after it failed");
});

test("a development copy says so in one sentence", () => {
  const row = core({ layout: "single", atTag: null, branch: "feat/x", ahead: 3, uncommitted: 2, lastCheck: null });
  assert.deepEqual([row.state.label, row.reasons], ["Not a release", ["A development copy, not a release"]]);
  const behind = core({ layout: "single", atTag: null, branch: "feat/x", newerRelease: "0.66.0" });
  assert.deepEqual([behind.state.label, behind.reasons], ["Update ready", ["A development copy, not a release"]]);
  assert.deepEqual(core({ layout: "single", atTag: null, branch: "feat/x", lastCheck: check([repo("dodd-core", "0.65.0", { fetchError: "offline" })]) }).reasons.length, 2, "what the check found stays");
});

test("a last check that can't be read is not \"not checked yet\"", () => {
  const rows = versionRows(install({ lastCheck: null, atTag: null, packs: [release("backups", "1.4.2")] }), [pack("backups")], [], {}, NOW, { checkUnread: true });
  assert.ok(!JSON.stringify(rows).toLowerCase().includes("not checked yet"), JSON.stringify(rows));
  assert.deepEqual([rows[0]!.newestNote, rows[1]!.state.label], ["Not known", "Not known"]);
});

test("a pack has the name that it gives itself, and its id in the address", () => {
  const [, row] = versionRows(install({ packs: [release("tree-repo", "1.0.0", { dir: "C:/x/Trees" })] }), [pack("worktrees", "active", { dir: "C:/x/trees" })], [], {}, NOW, { names: { "c:/x/trees": "Tree keeper" } });
  assert.deepEqual([row!.id, row!.name, row!.repo], ["worktrees", "Tree keeper", "tree-repo"]);
});

test("the answer of a switch holds only until the page was read after it", () => {
  const at = NOW;
  const off = { to: "disabled", at } as const;
  const [before, after] = [new Date(at - 1).toISOString(), new Date(at + 1).toISOString()];
  assert.equal(shownState("active", before, off), "disabled", "the page was read before the switch");
  assert.equal(shownState("active", after, off), "active", "another window turned it on again since");
  assert.equal(shownState("disabled", after, off), "disabled");
  assert.equal(shownState("active", before, null), "active");
  assert.deepEqual([stillSo("active", before, off), stillSo("disabled", after, off), stillSo("active", after, off)], [true, true, false], "what was said goes with it");
  assert.equal(stillSo("incompatible", after, { to: "active", at }), true, "on, and it can't run");
});

test("the newest release is what a check found, never the installed version", () => {
  for (const never of [core({ lastCheck: null }), core({ lastCheck: null, atTag: null })]) assert.deepEqual([never.newest, never.newestNote], [null, "Not checked yet"]);
  assert.equal(core({ atTag: null, lastCheck: check([repo("dodd-core", "0.64.0")]) }).newest, "0.64.0", "a copy that is at no release is not the newest one");
  assert.deepEqual([core({ tagsUnread: true }).newest, core({ tagsUnread: true }).newer], [null, false], "without the tags an older check is no answer");
  assert.equal(versionRows(install({ packs: [release("backups", "1.4.2", { tagsUnread: true })], lastCheck: check([repo("backups", "1.4.2")]) }), [pack("backups")], [], {}, NOW)[1]!.state.label, "Not known", "a pack, too");
  assert.equal(core({ newerRelease: "0.66.0" }).newest, "0.66.0", "a newer release that the tags of the checkout show wins over an older check");
  assert.equal(core({ newerRelease: "0.66.0", lastCheck: check([repo("dodd-core", "0.67.0")]) }).newest, "0.67.0");
  assert.equal(core({ newerRelease: "0.10.0", lastCheck: check([repo("dodd-core", "0.9.0")]) }).newest, "0.10.0", "by number, not by letter");
});

test("the rows of the packs", () => {
  const s = install({
    packs: [release("tools", "0.3.0", { dir: "C:/x/a/tools" }), release("tools", "0.4.0", { dir: "C:/x/b/tools" }), release("backups", "1.4.2", { newerRelease: "1.5.0" })],
    lastCheck: check([repo("dodd-core", "0.65.0"), repo("tools", "0.4.0"), repo("backups", "1.5.0")]),
  });
  const states = [
    pack("github", "active", { dir: "C:/X/a/tools" }), // the same folder in another letter case is the same folder
    pack("worktrees", "active", { dir: "C:/x/b/tools" }),
    pack("backups", "disabled", { reasons: [{ code: "disabled", message: "turned off" }] as PackStateRow["reasons"] }),
    pack("mail", "legacy", { reasons: [{ code: "legacy", message: "it has no manifest" }] as PackStateRow["reasons"], switchable: false }),
    pack("maps", "incompatible", { reasons: [{ code: "host", message: "core 0.65.0 is outside the tested range >=0.66.0" }] as PackStateRow["reasons"], switchBlocked: "it can't run" }),
    pack("music", "broken", { reasons: [{ code: "x", message: "dodd.pack.yaml: 'id' is missing" }] as unknown as PackStateRow["reasons"] }),
  ];
  const rows = versionRows(s, states, [{ id: "worktrees", dir: "C:/x/b/tools", version: "0.4.0" }, { id: "notes", dir: "C:/x/packs/notes", version: "0.1.0" }], { "C:/x/b/tools": { pages: 1, jobs: 5, jobsOn: 3, jobsUnread: 0 }, "C:/x/packs/notes": { pages: 0, jobs: 0, jobsOn: 0, jobsUnread: 0 } }, NOW);
  assert.deepEqual(rows.map((r) => [r.id, r.installed, r.newest, r.state.label]), [
    ["core", "0.65.0", "0.65.0", "Up to date"],
    ["github", "0.3.0", "0.4.0", "Not known"], // the check names 0.4.0 and its tags do not have it
    ["worktrees", "0.4.0", "0.4.0", "Up to date"],
    ["backups", "1.4.2", "1.5.0", "Off"],
    ["mail", "1.0.0", null, "Held"],
    ["maps", "1.0.0", null, "Not compatible"],
    ["music", "1.0.0", null, "Unavailable"],
    ["notes", "0.1.0", null, "Not checked"],
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual([by.worktrees!.facts, by.notes!.facts, by.github!.facts], ["1 page · 3 of 5 jobs on", null, null]);
  assert.deepEqual([by.backups!.reasons, by.mail!.reasons, by.maps!.reasons, by.music!.reasons], [[], ["It has no manifest"], ["It is made for core 0.66.0 or newer, and this is 0.65.0"], ["It can't be loaded. Its panel says why."]]);
  assert.deepEqual([by.core!.switch, by.mail!.switch, by.maps!.switch], [null, null, { state: "incompatible", blocked: "it can't run" }]);
  assert.deepEqual(waitingUpdates(rows), ["backups 1.5.0"], "a pack that is off is updated with the others");

  const twins = versionRows(null, [pack("twin", "active", { dir: "C:/x/1" }), pack("twin", "active", { dir: "C:/x/2" }), pack("core", "active", { dir: "C:/x/3" })], [], {}, NOW);
  assert.deepEqual(twins.map((r) => r.id), ["core", "twin", "twin-2", "core-2"], "an address of its own for every row");
  assert.ok(twins.every((r) => r.state.label === "Could not be read"), "versions that can't be read are never up to date");
  assert.deepEqual([releaseTagText({ atTag: null }), releaseTagText({ atTag: null, headUnread: true }), releaseTagText(null)], ["not at a release tag", "release tag not known", "not a release"]);
  assert.deepEqual([[5, 3, 0], [2, 1, 1], [0, 0, 2], [0, 0, 0]].map(([jobs, jobsOn, jobsUnread]) => jobsText({ jobs: jobs!, jobsOn: jobsOn!, jobsUnread: jobsUnread! })), ["3 of 5 on", "1 of 2 on, 1 can't be read", "2 jobs can't be read", ""]);
  // A repository that holds a pack in a folder below it holds nothing of its own; one whose git can't be read is not "not a release".
  const nested = install({ packs: [release("tools", "1.0.0", { dir: "C:/x/tools" })], lastCheck: check([repo("tools", "1.0.0")]) });
  const [, outer, inner] = versionRows(nested, [], [{ id: "inner", dir: "C:/x/tools/packs/inner", version: "1.0.0" }], {}, NOW, { contentsRead: true, gitUnread: new Set(["c:/x/tools/packs/inner"]) });
  assert.deepEqual([outer!.reasons, inner!.state.label, inner!.reasons], [[], "Not known", ["Git can't read its folder"]]);
});

const lastUpdate = (state: string, minutes: number, over: object = {}) => ({ state, at: ago(minutes), startedAt: ago(minutes + 3), attempt: "a-1", log: "C:/x/a-1.log", what: ["core 0.64.0 -> 0.65.0"], error: null, blockers: [], ...over }) as unknown as InstallStatus["lastUpdate"];

const attempt = (n: number, over: Partial<UpdateHistoryRow> = {}): UpdateHistoryRow => ({ id: `dashboard:a-${n}`, at: ago(n), by: "dashboard", kind: "update", outcome: "updated", what: [{ name: "core", from: "0.64.0", to: "0.65.0" }], reason: null, ...over });

test("a line of the update history", () => {
  const said = (over: Partial<UpdateHistoryRow>) => { const l = attemptInWords(attempt(1, over), { "tree-repo": "Tree keeper" }); return [l.title, l.note, l.state!.label]; };
  assert.deepEqual(said({}), ["Dodd core 0.64.0 to 0.65.0", "From the dashboard", "Done"]);
  assert.deepEqual(said({ by: "terminal", outcome: "failed", reason: "The new release did not start.", what: [{ name: "tree-repo", from: null, to: "1.1.0" }, { name: "other", from: null, to: null }] }), ["Tree keeper 1.1.0, other", "From the terminal · The new release did not start.", "Failed"], "by the name that the list has");
  assert.deepEqual([said({ kind: "restart", what: [], outcome: "restarted" })[0], said({ kind: "either", what: [], outcome: "failed" })[0], said({ what: [] })[0]], ["Restart of the dashboard", "Update or restart", "Update, no version recorded"]);
  // A pack that the list does not have is not called by its repository's name.
  assert.equal(said({ what: [{ name: "dodd-pack-night-watch", from: "1.0.0", to: "1.1.0" }] })[0], "Night watch 1.0.0 to 1.1.0");
  assert.deepEqual((["rolled-back", "rollback-incomplete", "blocked", "running", "stopped"] as const).map((outcome) => said({ outcome })[2]), ["Failed, rolled back", "Failed, partly rolled back", "Blocked", "Running", "Did not finish"]);
  assert.equal(inWords("core 0.64.0 -> 0.65.0"), "core 0.64.0 to 0.65.0");
});

test("the release check in the history", () => {
  const said = (repos: ReleaseCheckRepo[], minutes?: number) => lastCheckLine(check(repos, minutes), NOW).state!.label;
  const bad = repo("b", "1.0.0", { fetchError: "x" });
  assert.deepEqual([said([repo("a", "1.0.0")]), said([bad]), said([repo("a", "1.0.0"), bad]), said([repo("a", "1.0.0")], 60 * 24 * 10)], ["Done", "Failed", "Partly failed", "Old"]);
  assert.deepEqual([lastCheckLine(null, NOW).title, lastCheckLine(null, NOW).state], ["No release check yet", null], "there is nothing to give a mark to");
  assert.deepEqual([lastCheckLine(null, NOW, true).title, lastCheckLine(null, NOW, true).state!.label], ["Last release check", "Could not be read"]);
});

test("what the last runs left is under their own rows", () => {
  const last = lastUpdate("failed", 5, { error: "npm stopped", upgradeState: "rolled-back" });
  const cli = { state: "updated", at: ago(4), startedAt: ago(6), parentAttempt: "a-1", error: null, log: "C:/x/upgrades/u-1.log", before: [{ name: "core", version: "0.64.0", revision: null, dir: "C:/x/core" }], after: [{ name: "core", version: "0.65.0", revision: "abcdef0123456", dir: "C:/x/core" }] } as unknown as InstallStatus["lastCliUpgrade"];
  const rowOf = { dashboard: (s: { attempt?: string }) => `dashboard:${s.attempt}`, terminal: (log: string) => `terminal:${log}` };
  const of = (s: Partial<InstallStatus>) => attemptDetails(install(s), rowOf);
  const both = of({ lastUpdate: last, lastCliUpgrade: cli });
  const fields = Object.fromEntries(both["dashboard:a-1"]!.map((f) => [f.label, f.value ?? f.list?.join() ?? f.at]));
  assert.deepEqual([fields.Error, fields.Log, fields.After, fields["Upgrade log"], fields["Command-line upgrade"]], ["npm stopped", "C:/x/a-1.log", "core 0.65.0, commit abcdef012 (C:/x/core)", "C:/x/upgrades/u-1.log", "Failed, rolled back"], "its own upgrade is a part of it");
  assert.deepEqual([Object.keys(both), Object.keys(of({})), Object.keys(of({ lastUpdate: last }))], [["dashboard:a-1", "terminal:C:/x/upgrades/u-1.log"], [], ["dashboard:a-1"]]);
});

test("what is at work", () => {
  const what = ["core 0.64.0 -> 0.65.0", "tree-repo 1.0.0 -> 1.1.0"];
  const at = (state: string, minutes: number, over: object = {}) => atWork(lastUpdate(state, minutes, { what, ...over }), NOW);
  assert.deepEqual([at("starting", 9), at("starting", 29)], [{ kind: "update", what }, { kind: "update", what }], "as long as the history calls it running");
  assert.deepEqual([at("starting", 31), at("starting", -6), at("updated", 1), atWork(null, NOW)], [null, null, null, null], "too old, ahead of the clock, over, and gone because another window cleared the message");
  assert.equal(at("stopping", 1, { what: [] })!.kind, "restart");
  assert.equal(at("preparing", 1, { what: undefined })!.kind, "either");
  assert.equal(workInWords(at("upgrading", 1)!, { "tree-repo": "Tree keeper" }), "An update is running: Dodd core 0.64.0 to 0.65.0, Tree keeper 1.0.0 to 1.1.0. The dashboard restarts, and this page loads again when it is back.");
  assert.match(workInWords({ kind: "restart", what: [] }), /^The dashboard is restarting\./);
  assert.match(workInWords({ kind: "either", what: [] }), /^An update or a restart has just started\./);
});

test("reads that come together share the next one, and never one that began before", async () => {
  const gates: (() => void)[] = [];
  let begun = 0;
  const read = readTogether(async () => { const mine = ++begun; await new Promise<void>((go) => gates.push(go)); return mine; });
  const turn = () => new Promise((r) => setImmediate(r));
  const [first, second, third] = [read(), read(), read()];
  await turn();
  assert.equal(begun, 1, "one at work, and one that waits for it");
  gates[0]!();
  assert.equal(await first, 1);
  await turn();
  const late = read();
  gates[1]!();
  assert.deepEqual([await second, await third], [2, 2]);
  await turn();
  gates[2]!();
  assert.deepEqual([await late, begun], [3, 3], "who came while the second was on its way gets the third");
  let fails = true;
  const torn = readTogether(async () => { if (!fails) return "read"; fails = false; throw new Error("not this time"); });
  assert.deepEqual((await Promise.allSettled([torn(), torn()])).map((r) => r.status), ["rejected", "fulfilled"], "a read that failed is not the answer of the next");
});

test("why a file is not valid, in a sentence", () => {
  const list = (...lines: string[]) => invalidInWords(`Invalid workspace config C:\\x\\dodd.config.yaml:\n${lines.map((l) => `  - ${l}`).join("\n")}`);
  assert.equal(list("moduleRoots: Invalid input: expected array, received number"), '"moduleRoots" has to be a list, and it is a number.');
  assert.equal(list("name: Invalid input: expected string, received undefined", 'mode: Invalid option: expected one of "a"|"b"'), '"name" is missing; "mode" has to be one of a, b.');
  assert.match(list("a: x", "b: x", "c: x", "d: x")!, /; and 1 more\.$/);
  assert.equal(list('(root): Unrecognized key: "a"'), '"a" is no setting that this core knows.');
  assert.equal(list('(root): Unrecognized keys: "a", "b"'), '"a", "b" are no settings that this core knows.');
  assert.equal(invalidInWords("Cannot read C:\\x: bad indentation at line 4, column 7"), "It is not valid YAML at line 4, column 7.", "the place, and never the line");
  assert.equal(invalidInWords("needs core >=9"), null, "that is about something else");
  // The parser has messages without a place, and one ends with the value of a setting.
  assert.equal(fileProblemInWords("Unresolved alias (the anchor must be set before the alias): made-up-value"), "It is not valid YAML.");
  assert.equal(invalidInWords("manifest is not valid YAML: Unresolved alias: made-up-value"), "It is not valid YAML.");
  assert.equal(fileProblemInWords("Cannot read: bad indentation at line 4, column 7"), "It is not valid YAML at line 4, column 7.");
  // A message of the parser that begins like the schema's, with the line of the file below it.
  const escape = 'Invalid escape sequence \\q at line 3, column 11:\n\n  token: "\\qmade-up-value"\n          ^^\n';
  for (const said of [escape, escape.replace(" at line 3, column 11", ""), escape.replace(" at line 3, column 11", "").replace("  token", "  - token")]) {
    for (const words of [invalidInWords(said) ?? "", fileProblemInWords(said) ?? "", withoutContent(said)]) assert.doesNotMatch(words, /made-up-value/, said);
  }
  assert.equal(fileProblemInWords(escape), "It is not valid YAML at line 3, column 11.");
  // A job in the wrong place has a heading of its own, and only sentences of its own under it.
  assert.equal(fileProblemInWords("Invalid job definition at C:/x/config.yaml:\n  - exec script does not exist: C:/x/run.mjs"), "The script that exec.args names is not there.");
  for (const heading of ["Invalid job config at C:/x/config.yaml", "Invalid module manifest at C:/x/dodd.module.yaml"]) assert.equal(fileProblemInWords(`${heading}:\n  - name: Invalid input: expected string, received undefined`), '"name" is missing.', heading);
  // Any other reader: its own sentence stays, what the parser adds goes.
  assert.equal(withoutContent("The manifest is not valid YAML: Unresolved alias (the anchor must be set before the alias): made-up-value"), "The manifest is not valid YAML.");
  assert.equal(withoutContent("pack manifest is invalid (dodd.pack.yaml is not valid YAML: Unresolved alias: made-up-value)"), "pack manifest is invalid (dodd.pack.yaml is not valid YAML).", "a bracket that was opened is closed");
  assert.equal(withoutContent("The manifest is not valid YAML: Missing closing quote at line 2, column 5"), "The manifest is not valid YAML at line 2, column 5.");
  for (const text of ['{"a": made-up-value}', '{"a":"b" made-up-value}', "made-up-value", "{", '{"a":"made-up-value']) {
    try {
      JSON.parse(text);
      assert.fail(text);
    } catch (err) {
      assert.equal(withoutContent((err as Error).message), "It is not valid JSON.", (err as Error).message);
    }
  }
  for (const other of ["Command failed: git status", "EACCES: permission denied, open 'C:/x'", "It is not valid YAML at line 4, column 7.", "It is not valid JSON."]) assert.equal(withoutContent(other), other);
  for (const own of ["module 'tools' needs core >=9.0.0, this core is 0.65.0: skipped", "job 'digest' is also defined at C:/x; the first one wins", "module folder 'a' does not match its manifest name 'b'", "EACCES: permission denied, open 'C:/x'"]) assert.equal(fileProblemInWords(own), null, own);
});

test("the notes on packs, in sentences", () => {
  assert.deepEqual(noteInWords({ pack: "gone", message: "'gone' is not installed here, but packOverrides.gone (turned off) is still in .dodd/machine.yaml: delete that key", stale: true }), { text: "It is not installed on this computer, which still remembers that it was turned off.", detail: "To forget that, delete packOverrides.gone from .dodd/machine.yaml." });
  assert.match(noteInWords({ pack: "away", message: "'away' (dodd.packs.lock.json) is not installed here: no folder holds its modules (a)" }).text, /not installed/);
});

test("the alerts", () => {
  const keys = (over: Partial<InstallStatus>) => installAlerts(install(over)).map((a) => a.key);
  assert.deepEqual(keys({}), []);
  assert.deepEqual(keys({ lastUpdate: lastUpdate("rolled-back", 60) }), ["failed"]);
  assert.deepEqual(keys({ lastUpdate: lastUpdate("rolled-back", 60), lastUpdateSuperseded: true }), [], "made good since");
  assert.deepEqual(keys({ lastUpdate: lastUpdate("rolled-back", 60), staging: true }), [], "the staging copy carries the real one's file");
  const [blocked] = installAlerts(install({ lastUpdate: lastUpdate("blocked", 60, { blockers: ["claude (12)"] }) }));
  assert.match(blocked!.text, /nothing was stopped or changed/);
  assert.deepEqual([blocked!.sources!.map((x) => x.name), blocked!.clear, blocked!.retry], [["claude (12)"], true, undefined]);
  assert.match(installAlerts(install({ lastUpdate: lastUpdate("failed", 60, { what: [], error: "The port is taken" }) }))[0]!.text, /^The last restart failed: The port is taken/, "a restart is not called an update");
  const [half] = installAlerts(install({ lastUpdate: lastUpdate("rollback-incomplete", 60, { error: "2 files changed since" }) }));
  assert.match(half!.text, /files that changed since the update began were left alone.*run the command for it in the folder of the core\.$/);
  assert.doesNotMatch(half!.text, /upgrade\.mjs|--/, "the commands are blocks of their own, to copy");
  assert.equal(half!.retry, undefined);
  assert.deepEqual(half!.sources, [{ name: "Update", reason: "2 files changed since" }]);
  assert.deepEqual(half!.commands, [{ name: "After you restored them", code: "node ops/scripts/upgrade.mjs --recover --ws <workspace> --yes" }, { name: "To keep them as they are", code: "node ops/scripts/upgrade.mjs --recover --ws <workspace> --yes --keep-changes" }]);
  const text = (state: string, error: string | null, over: object = {}) => installAlerts(install({ lastUpdate: lastUpdate(state, 60, { error, ...over }) }))[0]!;
  assert.equal(text("rolled-back", "The build failed.").text, "The last update failed: The build failed. The version from before is back. The log is under Update history.");
  // How far it got decides what helps, as ops/scripts/update.mjs writes it.
  const tool = "the new release did not start: exit 1";
  const next = (error: string | null, over: object) => { const a = text("failed", error, over); return [a.text.replace(/ The log is under Update history\.$/, ""), a.retry]; };
  assert.deepEqual(next("No space left on the disk", { phase: "prepare" }), ["The last update failed: No space left on the disk. Nothing was stopped or changed. Correct this, then update again.", undefined]);
  assert.deepEqual(next("Upgrade preflight found blockers:\n- the tree is not clean", { what: undefined }), ["The last update or restart failed. Nothing was stopped or changed. Correct what the details say, then try again.", undefined], "no plan yet");
  assert.deepEqual(next("The port is taken", { what: [], upgradeState: "restarted" }), ["The last restart failed: The port is taken. Retry the restart.", "restart"]);
  assert.deepEqual(next(tool, { upgradeState: "rolled-back" }), ["The last update failed. Read the details, then retry the restart.", "restart"], "the dashboard did not start again");
  assert.deepEqual(next(`${tool}. Run node "C:/x/upgrade.mjs" --recover --yes`, { upgradeState: "rolled-back" }), ["The last update failed. It has to be finished first: the command is under Details.", undefined]);
  assert.deepEqual(next("The dashboard was not stopped", {}), ["The last update failed: The dashboard was not stopped. Correct this, then update again.", undefined], "how far it got is not known, so nothing is claimed");
  assert.deepEqual(next(null, {}), ["The last update failed. Find out why, then update again.", undefined]);
  assert.deepEqual(text("failed", tool, { upgradeState: "updated" }).sources, [{ name: "Update", reason: tool }], "a tool's own words are in the fold");
  assert.doesNotMatch(text("failed", "The updater did not start", { what: undefined, log: undefined }).text, /The log is/, "it never got as far as a log");
  const upgrade = (error: string | null) => installAlerts(install({ lastCliUpgrade: { state: "failed", error } as unknown as InstallStatus["lastCliUpgrade"] }))[0]!;
  assert.deepEqual([upgrade(tool).text, upgrade(tool).sources![0]!.reason], ["The last command-line upgrade failed. The log is under Update history.", tool]);
  assert.deepEqual(keys({ lastCheck: check([repo("tools", "1.0.0", { fetchError: "offline" })]), packProblems: [{ module: "m", message: "needs core 0.66" }] }), ["check", "packs"]);
  assert.deepEqual(installAlerts(install({ packProblems: [{ module: "maps", message: "needs core 0.66" }] }), ["maps"]), [], "the row of the pack says it");
  const problems = (...messages: string[]) => installAlerts(install({ packProblems: messages.map((message, n) => ({ module: `m${n}`, message })) }))[0]!;
  const raw = "module 'charts' needs core >=9.0.0, this core is 0.65.0: update the core";
  assert.deepEqual([problems(raw).text, problems(raw).sources![0]!.reason], ["charts is not loaded: it needs core >=9.0.0, and this is 0.65.0.", raw], "a sentence, and the words of the check under Details");
  assert.equal(problems("a", "b", "c").text, "3 parts of packs are not loaded.");
});

test("the migrations that wait, with the command of each", () => {
  const row = (id: string, state: MigrationRow["state"]): MigrationRow => ({ id, title: id, state, detail: "" });
  const rows = waitingMigrations([row("a", "done"), row("b", "pending"), row("c", "consent"), row("d", "manual"), row("e", "error")]);
  assert.deepEqual(rows.map((m) => [m.id, m.state.label, m.command]), [
    ["b", "Waiting", "node ops/scripts/migrate.mjs --apply"], ["c", "Needs your yes", "node ops/scripts/migrate.mjs --apply c"], ["d", "Needs a decision", null], ["e", "Could not check", null],
  ]);
});

test("the list as it is drawn", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { VersionsList } = await import("../components/versions/VersionsList");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  type History = NonNullable<VersionsPage["install"]>["history"];
  const draw = (s: InstallStatus | null, states: PackStateRow[], query = "tab=versions", migrations: WaitingMigration[] = [], history: Partial<History> = {}) => {
    const view = {
      rows: versionRows(s, states, [], {}, NOW), packsRead: true, checkedAt: s?.lastCheck?.checkedAt ?? null, checkUnread: false, partial: [], counts: {}, asOf: new Date(NOW).toISOString(),
      install: s && { staging: s.staging, running: null, alerts: installAlerts(s), migrations, migrated: 3, unreleased: s.lastCheck && { rows: [], none: "Nothing" }, history: { check: lastCheckLine(s.lastCheck, NOW), rows: [], total: 0, details: {}, ...history }, packNotes: [] },
    } satisfies VersionsPage & object;
    return renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: "/system" }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, h(VersionsList, { view })))));
  };
  const two = install({ newerRelease: "0.66.0", packs: [release("backups", "1.4.2", { newerRelease: "1.5.0" }), release("notes", "1.0.0")], lastCheck: check([repo("dodd-core", "0.66.0"), repo("backups", "1.5.0"), repo("notes", "1.0.0")]) });
  const html = draw(two, [pack("backups"), pack("notes")]);
  assert.match(html, /Dodd core 0\.66\.0 and backups 1\.5\.0 are ready/);
  assert.equal(html.match(/aria-label="Update now: Dodd core 0\.66\.0, backups 1\.5\.0"/g)?.length, 1, "with all that it takes");
  const own = (drawn: string) => [...drawn.matchAll(/aria-label="Update only ([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(own(html), ["backups"], "a pack with a newer release has a button of its own; one that is up to date has none, and neither has the core");
  assert.equal(html.match(/aria-label="Update /g)?.length, 2, "that one and Update now");
  const loose = draw(two, [pack("backups"), pack("drafts"), pack("maps", "incompatible")]);
  assert.deepEqual(own(loose), ["backups"], "none for a folder that is not from a release, nor for a pack that doesn't fit this core and has nothing newer");
  const behind = draw({ ...two, packs: [release("maps", "1.0.0", { newerRelease: "2.0.0" })] }, [pack("maps", "incompatible")]);
  assert.deepEqual(own(behind), ["maps"], "a pack that can't run here may be what a newer release repairs: the plan says whether it fits");

  // The id that the button asks for is the one of the folder, not the address of the row.
  const newer = { newerRelease: "1.1.0" };
  const named = install({ packs: [release("My_Pack", "1.0.0", newer)] });
  const dir = "c:/x/packs/my_pack";
  assert.deepEqual(placedRows(named, [], [], {}, NOW, { ids: { [dir]: "my-pack" } }).map((r) => [r.row.id, r.row.only]), [["core", null], ["My_Pack", "my-pack"]]);
  assert.equal(versionRows(named, [], [], {}, NOW)[1]!.only, null, "an id that the route would refuse has no button");
  const twins = install({ packs: [release("maps", "1.0.0", newer), release("maps-copy", "1.0.0", newer)] });
  assert.deepEqual(placedRows(twins, [], [], {}, NOW, { ids: { "c:/x/packs/maps": "maps", "c:/x/packs/maps-copy": "maps" } }).map((r) => r.row.only), [null, null, null], "two folders with one id: an update can't tell them apart");
  assert.ok(html.includes('title="Installed"') && html.includes('title="Newest release"'), "each number says what it is");
  assert.equal((html.match(/role="switch"/g) ?? []).length, 2, "a switch for each pack, none for the core");
  assert.ok(html.includes('href="/system?tab=versions&amp;pack=backups"'), "a row is a link that keeps the tab");
  assert.match(html, /None\. This workspace has every change that this core expects \(3 done\)/);

  const waits = draw(two, [], "tab=versions", waitingMigrations([{ id: "0021-example", title: "Example", state: "consent", detail: "Moves the settings of one job." }]));
  assert.match(waits, /0021-example.*Needs your yes.*Moves the settings of one job\..*Command for 0021-example.*migrate\.mjs --apply 0021-example/s);
  assert.doesNotMatch(waits, /None\. This workspace has every change/);

  const staging = draw({ ...two, staging: true }, [pack("backups")]);
  assert.match(staging, /This is the staging dashboard/);
  assert.doesNotMatch(staging, /Update now|>Restart<|aria-label="Update /, "nothing on staging has a button, a pack with a newer release included");
  const unread = draw(null, [pack("backups", "disabled")]);
  assert.doesNotMatch(unread, /Update history|Up to date|Update now/);
  assert.doesNotMatch(unread, /Single-key shortcuts/, "the shortcuts have a dialog of their own");
  const [, panel = ""] = draw(two, [pack("backups")], "tab=versions&pack=backups").split('data-part="panel"');
  assert.match(panel.replace(/<[^>]+>/g, " "), /Version 1\.4\.2[\s\S]*Loading backups/, "what the row knows stands in the panel while the rest is read");

  // Nothing narrows this list, so there is no "3 of 3".
  assert.ok(!html.includes('data-part="count"') && !/\d+ of \d+ shown/.test(html));

  // A note in place of the newest release has a mark of its own: on a card it goes on from the word before it, in lower case.
  assert.match(draw({ ...two, packs: [release("maps", "1.0.0")] }, [pack("maps", "incompatible")]), /Newest release <\/span><span class="dodd-version-note">Not checked yet</);

  const never = draw(install({ lastCheck: null }), []);
  assert.equal(never.match(/newest release not known/g)?.length, 1);
  assert.doesNotMatch(never, /title="Newest release"|Not checked yet|Waiting for a release|Up to date/, "said once, under the title of the page");
  assert.match(never, /No release check yet/);

  const history = (rows: History["rows"], total: number, details: History["details"] = {}) => /<h2[^>]*>Update history<\/h2>([\s\S]*?)<\/section>/.exec(draw(two, [], "tab=versions", [], { rows, total, details }))![1]!;
  const many = (n: number) => Array.from({ length: n }, (_, i) => attempt(i + 1));
  const rowsIn = (part: string) => part.match(/<li class="dodd-row/g)?.length ?? 0;
  assert.match(history([], 0), /No update has run here yet\./);
  assert.match(history(null, 0), /Which updates ran here is not known\./, "never \"none\"");
  const [one, twenty, more, most] = [history(many(1), 1), history(many(20), 20), history(many(20), 21), history(many(100), 120)];
  assert.deepEqual([one, twenty, more, most].map(rowsIn), [2, 21, 21, 101], "the check, then the attempts");
  assert.doesNotMatch(one + twenty, /Show|state folder|No update/);
  assert.match(more, /Show 1 more/);
  assert.match(most, /20 older ones are in the state folder, under updates\/history and upgrades\./);
  assert.doesNotMatch(most, /Show \d/);
  const raw = "spawn C:/x/pnpm.exe ENOENT";
  const folded = history([attempt(1, { outcome: "failed", reason: "The update failed. Its record has the details." })], 1, { "dashboard:a-1": [{ label: "Error", value: raw }] });
  assert.match(folded, /<summary[^>]*>[\s\S]*Details of this attempt from the dashboard[\s\S]*<\/summary>[\s\S]*spawn C:\/x/, "the updater's own words are under a fold");
  assert.ok(!folded.split("<details")[0]!.includes(raw));
});

test("the page takes a plan for one pack only when it is that pack's, and speaks of migrations only for everything", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { notThatPack, updateQuestion } = await import("../components/versions/use-update");
  assert.deepEqual([notThatPack({ only: "backups" }, "backups"), notThatPack({}, "backups"), notThatPack({ only: "notes" }, "backups"), notThatPack({}, undefined)], [false, true, true, false]);
  assert.doesNotMatch(updateQuestion("backups from 1.0.0 to 1.1.0", true), /migration/i);
  assert.match(updateQuestion("the core from 1.0.0 to 1.1.0", false), /A migration that needs your yes waits/);
});

test("right after an update an older check does not name the newest release", () => {
  const s = install({ packs: [release("backups", "1.5.0")], lastCheck: check([repo("dodd-core", "0.64.0"), repo("backups", "1.4.2")]) });
  const rows = versionRows(s, [pack("backups")], [], {}, NOW);
  assert.deepEqual(rows.map((r) => [r.installed, r.newest, r.state.label, r.unchecked]), [["0.65.0", "0.65.0", "Not known", "old"], ["1.5.0", "1.5.0", "Not known", "old"]]);
  assert.match(rows[0]!.reasons.join(), /nothing as new as this: its newest was/);
});

test("a tag that is not on main is said to be one", () => {
  const off = core({ atTag: null, offMain: "0.65.0" });
  assert.deepEqual([off.state.label, off.reasons], ["Not a release", ["v0.65.0 is not on main, so it is no release"]]);
  const unfetched = core({ atTag: null, headUnread: true, noMain: true });
  assert.deepEqual([unfetched.state.label, unfetched.reasons], ["Not known", ["Origin's main was never fetched here, so its release tag can't be checked"]]);
});

test("a new release check is asked for after an update, and only then", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { checkAgain } = await import("../components/versions/use-update");
  let asked = 0;
  const ask = async () => { asked++; };
  for (const state of ["restarted", "rolled-back", "failed", undefined]) await checkAgain(state ? ({ state, at: ago(1) } as never) : null, ask, 10);
  assert.equal(asked, 0);
  await checkAgain({ state: "updated", at: ago(1) } as never, ask, 10);
  await checkAgain({ state: "updated", at: ago(1) } as never, () => Promise.reject(new Error("no")), 10);
  assert.equal(asked, 1);
});

test("a run of the release check shows on the rows", () => {
  const rows = versionRows(install({ packs: [release("backups", "1.4.2", { newerRelease: "1.5.0" })], lastCheck: check([repo("dodd-core", "0.65.0"), repo("backups", "1.5.0")]) }), [pack("backups")], [], {}, NOW);
  const checkedAt = ago(120);
  const beside = (status: string, minutes: number, running = false) => rows.map((r) => afterCheck(r, { run: { status, startedAt: ago(minutes) }, running, checkedAt }));
  const seen = (all: typeof rows) => all.map((r) => [r.state.label, Boolean(r.checking)]);
  assert.deepEqual(seen(beside("running", 0, true)), [["Up to date", true], ["Update ready", true]], "the last known state stays");
  assert.deepEqual(seen(beside("failed", 1)), [["Not known", false], ["Update ready", false]], "a newer release that was found stays known");
  assert.equal(beside("failed", 1)[0]!.reasons[0], "The last run of the release check failed");
  assert.equal(beside("running", 60)[0]!.reasons[0], "A release check started and never finished");
  assert.deepEqual(seen(beside("failed", 121)), [["Up to date", false], ["Update ready", false]], "it wrote its check before it failed");
  assert.deepEqual(seen(beside("success", 1)), seen(rows));
  assert.deepEqual(seen(beside("skipped", 1)), seen(rows));
});

test("a main that was never fetched offers a check", () => {
  const rows = versionRows(install({ atTag: null, headUnread: true, noMain: true }), [], [], {}, NOW);
  assert.deepEqual([rows[0]!.state.label, rows[0]!.unchecked], ["Not known", "old"]);
});

test("one Check now, and a repository that was not reached hides no other reason", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { VersionAlerts } = await import("../components/versions/VersionAlerts");
  const s = install({ packs: [release("backups", "1.4.2"), release("notes", "1.0.0")], lastCheck: check([repo("dodd-core", "0.65.0", { fetchError: "offline" }), repo("backups", "1.4.2")]) });
  const rows = versionRows(s, [pack("backups"), pack("notes")], [], {}, NOW);
  const draw = (alerts: ReturnType<typeof installAlerts>, run: object | null) => renderToStaticMarkup(h(VersionAlerts, {
    install: { staging: false, alerts } as never, rows, waiting: [],
    update: { work: null, step: "idle" } as never, check: { run, running: false, stuck: false, note: null, paused: false, start: async () => {} } as never,
  }));
  const buttons = (html: string) => html.split("Check now").length - 1;
  const unreached = draw(installAlerts(s), null);
  assert.ok(unreached.includes("does not tell whether notes is up to date"), unreached);
  assert.ok(buttons(unreached) === 1, unreached);
  const failed = draw([], { id: 1, status: "failed", startedAt: ago(1), error: null });
  assert.ok(failed.includes("The last run of the release check failed."), failed);
  assert.ok(buttons(failed) === 1, failed);
});

test("the open row follows the run of the release check as the list does", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { CheckContext, VERSION } = await import("../components/versions/version-kind");
  const row = versionRows(install({ lastCheck: check([repo("dodd-core", "0.65.0")]) }), [], [], {}, NOW)[0]!;
  const head = (run: { status: string; startedAt: string } | null, running = false) => renderToStaticMarkup(h(CheckContext.Provider, { value: { run, running, checkedAt: ago(120), start: () => {} } }, VERSION.known!(row).status));
  assert.ok(head(null).includes("Up to date"));
  assert.ok(head({ status: "failed", startedAt: ago(1) }).includes("Not known"), head({ status: "failed", startedAt: ago(1) }));
  assert.ok(head({ status: "running", startedAt: ago(0) }, true).includes("Checking"));
  const once = afterCheck(row, { run: { status: "failed", startedAt: ago(1) }, running: false, checkedAt: ago(120) });
  assert.ok(afterCheck(once, { run: { status: "failed", startedAt: ago(1) }, running: false, checkedAt: ago(120) }) === once, "the server and the page both apply it: the reason stands once");
});

test("a release that the check names and the tags here don't have leaves no \"Up to date\"", () => {
  const row = core({ lastCheck: check([repo("dodd-core", "0.66.0")]) });
  assert.deepEqual([row.state.label, row.unchecked, row.newest], ["Not known", "old", "0.66.0"]);
  assert.ok(row.reasons[0] === "The last release check found 0.66.0, which is not among the tags here", row.reasons[0]);
});

test("clearing Codex's notice keeps the record of the update, and another message goes whole", () => {
  const updated = { state: "updated", at: ago(1), attempt: "a1", codex: ["MCP server: url is unset"] };
  assert.deepEqual(clearedStatus(updated), { state: "updated", at: updated.at, attempt: "a1" });
  assert.deepEqual([clearedStatus({ ...updated, codex: [] }), clearedStatus({ state: "failed", at: ago(1) }), clearedStatus({ ...updated, state: "failed" })], [null, null, null]);
});

test("a status whose Codex rows are not a list is not read", () => {
  const status = (codex: unknown) => isUpdateStatus({ state: "updated", at: ago(1), codex });
  assert.deepEqual([status(undefined), status(["a row"]), status("a row"), status([1])], [true, true, false, false]);
});

test("after an update the page says which of Codex's settings no longer fit", () => {
  const after = (over: object) => installAlerts(install({ lastUpdate: { state: "updated", at: ago(1), what: [], ...over } as InstallStatus["lastUpdate"] })).filter((a) => a.key === "codex");
  assert.deepEqual(after({ codex: ["MCP server: url is unset"] }).map((a) => a.sources), [[{ name: "Codex", reason: "MCP server: url is unset" }]]);
  assert.deepEqual(after({}), []);
});
