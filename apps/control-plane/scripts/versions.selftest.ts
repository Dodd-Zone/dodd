// Self-test: System > Versions and updates without a browser: the rows (lib/version-rows.ts), what stands above and under them
// (lib/version-history.ts) and the list as it is drawn (components/versions/VersionsList.tsx).
//   - one state a row, the most serious first, with every reason; a pack that does not run is Off, Held, Not compatible or Unavailable;
//   - "Not checked yet" and "Check failed" are never shown as the installed version or as up to date;
//   - an update that ran in the last ten minutes is running, an older one did not finish; a failure that a later run made good is history;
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
import { atWork, historyRows, installAlerts, inWords, noteInWords, waitingMigrations, workInWords, type WaitingMigration } from "../lib/version-history";
import { shownState, stillSo } from "../lib/pack-row";
import { releaseTagText, versionRows, waitingUpdates } from "../lib/version-rows";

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
    [{ uncommitted: 2 }, "attention", "Changed here", /2/],
    // `git status` gave no answer: never "Up to date".
    [{ uncommitted: null }, "unknown", "Not known", /local changes could not be checked/i],
    [{ lastCheck: null }, "unknown", "Not checked yet", null],
    [{ lastCheck: check([repo("dodd-core", "0.65.0", { fetchError: "offline" })]) }, "attention", "Check failed", /./],
    [{ lastCheck: check([repo("dodd-core", "0.65.0")], 60 * 24 * 10) }, "attention", "Check is old", /./],
    [{ lastUpdate: { state: "failed", at: ago(60), what: ["core 0.64.0 -> 0.65.0"], error: "npm stopped" } as InstallStatus["lastUpdate"] }, "failed", "Update failed", /./],
  ];
  for (const [over, kind, label, reason] of cases) {
    const row = core(over);
    assert.deepEqual(row.state, { kind, label }, label);
    if (reason) assert.match(row.reasons.join(" "), reason, label);
    else assert.deepEqual(row.reasons, [], label);
  }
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
  assert.deepEqual([core({ lastCheck: null }).newest, core({ lastCheck: null }).newestNote], [null, null], "the state says it already");
  const off = core({ lastCheck: null, atTag: null });
  assert.deepEqual([off.newest, off.newestNote], [null, "Not checked yet"], "said here when the state says something else");
  assert.equal(core({ lastCheck: check([repo("dodd-core", "0.64.0")]) }).newest, "0.64.0", "also when the newest tag is older than package.json");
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
  const rows = versionRows(s, states, [{ id: "worktrees", dir: "C:/x/b/tools", version: "0.4.0" }, { id: "notes", dir: "C:/x/packs/notes", version: "0.1.0" }], { worktrees: { pages: 1, jobs: 5, jobsOn: 3 }, notes: { pages: 0, jobs: 0, jobsOn: 0 } }, NOW);
  assert.deepEqual(rows.map((r) => [r.id, r.installed, r.newest, r.state.label]), [
    ["core", "0.65.0", "0.65.0", "Up to date"],
    ["github", "0.3.0", "0.4.0", "Up to date"],
    ["worktrees", "0.4.0", "0.4.0", "Up to date"],
    ["backups", "1.4.2", "1.5.0", "Off"],
    ["mail", "1.0.0", null, "Held"],
    ["maps", "1.0.0", null, "Not compatible"],
    ["music", "1.0.0", null, "Unavailable"],
    ["notes", "0.1.0", null, "Not checked"],
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual([by.worktrees!.facts, by.notes!.facts, by.github!.facts], ["1 page · 3 of 5 jobs on", null, null]);
  assert.deepEqual([by.backups!.reasons, by.mail!.reasons, by.maps!.reasons, by.music!.reasons], [[], ["It has no manifest"], ["It is made for core >=0.66.0, and this is 0.65.0"], ["It can't be loaded. Its panel says why."]]);
  assert.deepEqual([by.core!.switch, by.mail!.switch, by.maps!.switch], [null, null, { state: "incompatible", blocked: "it can't run" }]);
  assert.deepEqual(waitingUpdates(rows), ["backups 1.5.0"], "a pack that is off is updated with the others");

  const twins = versionRows(null, [pack("twin", "active", { dir: "C:/x/1" }), pack("twin", "active", { dir: "C:/x/2" }), pack("core", "active", { dir: "C:/x/3" })], [], {}, NOW);
  assert.deepEqual(twins.map((r) => r.id), ["core", "twin", "twin-2", "core-2"], "an address of its own for every row");
  assert.ok(twins.every((r) => r.state.label === "Could not be read"), "versions that can't be read are never up to date");
  assert.deepEqual([releaseTagText({ atTag: null }), releaseTagText(null)], ["not at a release tag", "not a release checkout"]);
});

const lastUpdate = (state: string, minutes: number, over: object = {}) => ({ state, at: ago(minutes), startedAt: ago(minutes + 3), attempt: "a-1", log: "C:/x/a-1.log", what: ["core 0.64.0 -> 0.65.0"], error: null, blockers: [], ...over }) as unknown as InstallStatus["lastUpdate"];

test("the update history", () => {
  const first = (state: string, minutes = 5) => historyRows(install({ lastUpdate: lastUpdate(state, minutes) }), NOW)[0]!.state;
  assert.deepEqual(first("updated"), { kind: "done", label: "Done" });
  assert.deepEqual(first("rolled-back"), { kind: "failed", label: "Failed, rolled back" });
  assert.deepEqual(first("upgrading"), { kind: "running", label: "Running" });
  assert.deepEqual(first("upgrading", 11), { kind: "attention", label: "Did not finish" });
  assert.deepEqual(first("half-way"), { kind: "unknown", label: "half-way" }, "a state of a newer updater is shown, not dropped");
  assert.deepEqual(first("rollback-incomplete").kind, "failed");
  assert.equal(inWords("core 0.64.0 -> 0.65.0"), "core 0.64.0 to 0.65.0");
  const status = (over: Partial<InstallStatus>) => historyRows(install(over), NOW).at(-1)!.state.label;
  assert.deepEqual([status({}), status({ lastCheck: null }), status({ lastCheck: check([repo("a", "1.0.0", { fetchError: "x" })]) }), status({ lastCheck: check([repo("a", "1.0.0"), repo("b", "1.0.0", { fetchError: "x" })]) })], ["Done", "Not checked yet", "Failed", "Partly failed"]);
});

test("what is at work", () => {
  const what = ["core 0.64.0 -> 0.65.0", "tree-repo 1.0.0 -> 1.1.0"];
  const at = (state: string, minutes: number, over: object = {}) => atWork(lastUpdate(state, minutes, { what, ...over }), NOW);
  assert.deepEqual(at("starting", 9), { kind: "update", what });
  assert.deepEqual([at("starting", 11), at("updated", 1), atWork(null, NOW)], [null, null, null], "too old, over, and gone because another window cleared the message");
  assert.equal(at("stopping", 1, { what: [] })!.kind, "restart");
  assert.equal(at("preparing", 1, { what: undefined })!.kind, "either");
  assert.equal(workInWords(at("upgrading", 1)!, { "tree-repo": "Tree keeper" }), "An update is running: Dodd core 0.64.0 to 0.65.0, Tree keeper 1.0.0 to 1.1.0. The dashboard restarts, and this page loads again when it is back.");
  assert.match(workInWords({ kind: "restart", what: [] }), /^The dashboard is restarting\./);
  assert.match(workInWords({ kind: "either", what: [] }), /^An update or a restart has just started\./);
  assert.deepEqual(historyRows(install({ lastUpdate: lastUpdate("stopping", 1, { what: [] }) }), NOW)[0]!.state, { kind: "running", label: "Restarting" });
});

test("a file of the history that can't be read keeps its line", () => {
  const rows = historyRows(install({ lastCheck: null }), NOW, { update: "It is a folder.", cli: "No permission.", check: "It is damaged." });
  assert.deepEqual(rows.map((r) => [r.title, r.state.label, r.fields[0]!.value]), [
    ["Last one-click update", "Could not be read", "It is a folder."], ["Last command-line upgrade", "Could not be read", "No permission."], ["Last release check", "Could not be read", "It is damaged."],
  ]);
});

test("the notes on packs, in sentences", () => {
  assert.deepEqual(noteInWords({ pack: "gone", message: "'gone' is not installed here, but packOverrides.gone (turned off) is still in .dodd/machine.yaml: delete that key", stale: true }), ["It is not installed on this PC, which still remembers that it was turned off. To forget that, delete packOverrides.gone from .dodd/machine.yaml."]);
  assert.match(noteInWords({ pack: "away", message: "'away' (dodd.packs.lock.json) is not installed here: no folder holds its modules (a)" })[0]!, /not installed/);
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
  assert.match(half!.text, /files that changed since the update began were left alone.*the command for each is under Details\.$/);
  assert.doesNotMatch(half!.text, /upgrade\.mjs|--/, "the commands are in the fold");
  assert.equal(half!.retry, undefined);
  assert.deepEqual(half!.sources![0], { name: "Update", reason: "2 files changed since" });
  assert.match(half!.sources![1]!.reason!, /upgrade\.mjs --recover --ws <workspace> --yes in/);
  assert.match(half!.sources![2]!.reason!, /upgrade\.mjs --recover --ws <workspace> --yes --keep-changes in/);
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
  const draw = (s: InstallStatus | null, states: PackStateRow[], query = "tab=versions", migrations: WaitingMigration[] = []) => {
    const view = {
      rows: versionRows(s, states, [], {}, NOW), packsRead: true, checkedAt: null, checkUnread: false, partial: [], counts: {}, asOf: new Date(NOW).toISOString(),
      install: s && { staging: s.staging, running: null, alerts: installAlerts(s), migrations, migrated: 3, unreleased: [], noneUnreleased: "Nothing", history: historyRows(s, NOW), packNotes: [] },
    } satisfies VersionsPage & object;
    return renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: "/system" }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) as never }, h(VersionsList, { view })))));
  };
  const two = install({ newerRelease: "0.66.0", packs: [release("backups", "1.4.2", { newerRelease: "1.5.0" }), release("notes", "1.0.0")], lastCheck: check([repo("dodd-core", "0.66.0"), repo("backups", "1.5.0"), repo("notes", "1.0.0")]) });
  const html = draw(two, [pack("backups"), pack("notes")]);
  assert.match(html, /Dodd core 0\.66\.0 and backups 1\.5\.0 are ready/);
  assert.equal(html.match(/aria-label="Update now: Dodd core 0\.66\.0, backups 1\.5\.0"/g)?.length, 1, "with all that it takes");
  assert.equal(html.match(/aria-label="Update /g)?.length, 1, "no row has a button of its own: no pack can be updated alone");
  assert.ok(html.includes('title="Installed"') && html.includes('title="Newest release"'), "each number says what it is");
  assert.equal(html.match(/role="switch"/g)?.length, 3, "a switch for each pack and one for the shortcuts, none for the core");
  assert.ok(html.includes('href="/system?tab=versions&amp;pack=backups"'), "a row is a link that keeps the tab");
  assert.match(html, /None\. This workspace has every change that this core expects \(3 done\)/);

  const waits = draw(two, [], "tab=versions", waitingMigrations([{ id: "0021-example", title: "Example", state: "consent", detail: "Moves the settings of one job." }]));
  assert.match(waits, /0021-example.*Needs your yes.*Moves the settings of one job\..*migrate\.mjs --apply 0021-example.*Copy: the command for 0021-example/s);
  assert.doesNotMatch(waits, /None\. This workspace has every change/);

  const staging = draw({ ...two, staging: true }, [pack("backups")]);
  assert.match(staging, /This is the staging dashboard/);
  assert.doesNotMatch(staging, /Update now|>Restart</);
  const unread = draw(null, [pack("backups", "disabled")]);
  assert.doesNotMatch(unread, /Update history|Up to date|Update now/);
  assert.match(unread, /Single-key shortcuts/, "what does not hang on the versions stays");
  const [, panel = ""] = draw(two, [pack("backups")], "tab=versions&pack=backups").split('data-part="panel"');
  assert.match(panel.replace(/<[^>]+>/g, " "), /Version 1\.4\.2[\s\S]*Loading backups/, "what the row knows stands in the panel while the rest is read");
});
