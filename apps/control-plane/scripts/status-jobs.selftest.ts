// Self-test for the state of a version (lib/version-tone.ts), what waits for a release, and the next run a job's panel names.
// Pure: fixtures only, no workspace, no git, no run-state. The Jobs list has scripts/jobs-list.selftest.ts.
// Run: pnpm --filter @dodd/control-plane selftest (or node --import tsx this file).
import assert from "node:assert/strict";
import { CHECK_STALE_MS, versionFactsOf, versionHealth, type VersionFacts } from "../lib/version-tone.ts";
import type { InstallStatus, ReleaseCheckRepo, UnreleasedOnBranch } from "../lib/data/install.ts";
import { unreleasedEmptyText, unreleasedRows } from "../lib/unreleased.ts";
import { nextDueLabel } from "../lib/pulse-format.ts";
import { POLL_IDLE_MS, POLL_RUNNING_MS, pollIntervalMs, shouldRefreshForRun } from "../lib/release-check-refresh.ts";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

// ---------------------------------------------------------------- tone
const NOW = Date.parse("2026-11-09T12:00:00Z");
const fresh = new Date(NOW - 3600_000).toISOString();
const prod: VersionFacts = {
  name: "core",
  staging: false,
  version: "0.24.0",
  newerRelease: null,
  atTag: "0.24.0",
  branch: "main",
  ahead: 0,
  uncommitted: 0,
  check: { checkedAt: fresh, fetchError: null, found: true },
  failedUpdate: null,
  failedCli: null,
};

check("ok: at its tag on main, clean, checked recently, nothing newer", () => {
  assert.deepEqual(versionHealth(prod, NOW), { tone: "ok", reasons: [] });
});
check("warn: a newer release is out", () => {
  const h = versionHealth({ ...prod, newerRelease: "0.25.0" }, NOW);
  assert.equal(h.tone, "warn");
  assert.match(h.reasons[0], /0\.25\.0 is out/);
});
check("warn: never checked", () => assert.equal(versionHealth({ ...prod, check: null }, NOW).tone, "warn"));
check("warn: the check could not fetch", () => {
  const h = versionHealth({ ...prod, check: { checkedAt: fresh, fetchError: "network down", found: true } }, NOW);
  assert.equal(h.tone, "warn");
  assert.match(h.reasons.join(" "), /network down/);
});
check("warn: the check is older than about two days", () => {
  const h = versionHealth({ ...prod, check: { checkedAt: new Date(NOW - CHECK_STALE_MS - 60_000).toISOString(), fetchError: null, found: true } }, NOW);
  assert.equal(h.tone, "warn");
  assert.match(h.reasons.join(" "), /days ago/);
});
check("ok: a check just inside the window", () => {
  assert.equal(versionHealth({ ...prod, check: { checkedAt: new Date(NOW - CHECK_STALE_MS + 60_000).toISOString(), fetchError: null, found: true } }, NOW).tone, "ok");
});
check("warn: off its release tag, off main, ahead, dirty", () => {
  for (const f of [{ atTag: null }, { branch: "feat/x" }, { ahead: 2 }, { uncommitted: 1 }]) assert.equal(versionHealth({ ...prod, ...f }, NOW).tone, "warn", JSON.stringify(f));
});
check("warn: a pack (no branch facts) off its tag", () => {
  const pack: VersionFacts = { ...prod, name: "acme-pack", branch: undefined, ahead: undefined, atTag: null };
  const h = versionHealth(pack, NOW);
  assert.equal(h.tone, "warn");
  assert.ok(!h.reasons.some((r) => /branch/.test(r)));
});
check("danger: the last update failed for this repo", () => {
  const h = versionHealth({ ...prod, failedUpdate: { state: "rolled-back", what: ["core 0.23.0 -> 0.24.0"], error: "install failed" } }, NOW);
  assert.equal(h.tone, "danger");
  assert.match(h.reasons[0], /rolled back: install failed/);
});
check("not danger: a failed update that only touched another repo", () => {
  assert.equal(versionHealth({ ...prod, failedUpdate: { state: "failed", what: ["acme-pack 0.1.0 -> 0.2.0"] } }, NOW).tone, "ok");
});
check("danger: a failed CLI upgrade naming this repo, ahead of any warning", () => {
  const h = versionHealth({ ...prod, newerRelease: "0.25.0", failedCli: { names: ["core"], error: "doctor failed" } }, NOW);
  assert.equal(h.tone, "danger");
  assert.equal(h.reasons.length, 2);
});
check("single checkout, detached: says (detached), not a blank branch", () => {
  const h = versionHealth({ ...prod, branch: null }, NOW);
  assert.equal(h.tone, "warn");
  assert.ok(h.reasons.includes("on branch (detached), not main"), h.reasons.join(" | "));
});
// The versions layout: the core runs from versions/dodd-core@<v>, detached at its tag,
// and fetches only tags, so main and origin/main are not its rules.
const folder: VersionFacts = { ...prod, layout: "versions", branch: null, ahead: null };
check("versions layout: a release folder detached at its tag is ok", () => {
  assert.deepEqual(versionHealth(folder, NOW), { tone: "ok", reasons: [] });
});
check("versions layout: on a branch, or detached off its tag, warns", () => {
  assert.deepEqual(versionHealth({ ...folder, branch: "main" }, NOW).reasons, ["a release folder on branch main, not detached at its tag"]);
  assert.deepEqual(versionHealth({ ...folder, atTag: null }, NOW).reasons, ["not at a release tag"]);
  assert.equal(versionHealth({ ...folder, uncommitted: 2 }, NOW).tone, "warn");
});
check("versions layout: a pack is found by its repo name in the release check and a CLI receipt", () => {
  const pack: PackRelease = { name: "dodd-acme", dir: "C:\\org\\versions\\dodd-acme@0.8.0", version: "0.8.0", newerRelease: null, atTag: "0.8.0", uncommitted: 0, revision: "abc" };
  const status = {
    staging: false,
    lastCheck: { checkedAt: fresh, errors: [], repos: [{ name: "dodd-core", fetchError: null }, { name: "dodd-acme", fetchError: null }] },
    lastUpdate: null,
    lastUpdateSuperseded: false,
    lastCliUpgrade: { state: "failed", error: "pnpm install failed", before: [{ name: "dodd-acme" }], after: [{ name: "dodd-acme" }] },
    lastCliUpgradeSuperseded: false,
  } as unknown as InstallStatus;
  const f = versionFactsOf(status, pack);
  assert.equal(f.check?.found, true);
  assert.equal(versionHealth(f, NOW).tone, "danger");
  assert.equal(versionHealth(versionFactsOf({ ...status, lastCliUpgrade: null } as InstallStatus, pack), NOW).tone, "ok");
});
check("staging: a dev clone off its tag, on a branch and dirty is still ok", () => {
  assert.equal(versionHealth({ ...prod, staging: true, atTag: null, branch: "feat/x", ahead: 3, uncommitted: 4 }, NOW).tone, "ok");
});
check("staging: still warns on a stale release check", () => {
  assert.equal(versionHealth({ ...prod, staging: true, check: null }, NOW).tone, "warn");
});

// ------------------------------------------- refresh after a release-check run
const rendered = "2026-11-09T10:22:00.000Z";
const finished = (id: number, startedAt: string, status = "success") => ({ id, status, startedAt, endedAt: new Date(Date.parse(startedAt) + 2000).toISOString() });
check("refresh: a run that started after the rendered check (ended before any poll)", () => {
  assert.equal(shouldRefreshForRun(rendered, finished(7, "2026-11-09T10:37:45.000Z"), new Set()), true);
});
check("refresh: not for the run that wrote the rendered check (it started before checkedAt)", () => {
  assert.equal(shouldRefreshForRun(rendered, finished(6, "2026-11-09T10:21:59.000Z"), new Set()), false);
});
check("refresh: not with no run, nor while one is running", () => {
  assert.equal(shouldRefreshForRun(rendered, null, new Set()), false);
  assert.equal(shouldRefreshForRun(rendered, { id: 8, status: "running", startedAt: "2026-11-09T10:40:00.000Z", endedAt: null }, new Set()), false);
});
check("refresh: once per run id (a failed run writes no newer check, so no loop)", () => {
  const done = new Set<number>([9]);
  assert.equal(shouldRefreshForRun(rendered, finished(9, "2026-11-09T10:50:00.000Z", "failed"), done), false);
  assert.equal(shouldRefreshForRun(rendered, finished(10, "2026-11-09T10:51:00.000Z", "failed"), done), true);
});
check("refresh: a page with no check yet refreshes for a finished run", () => {
  assert.equal(shouldRefreshForRun(null, finished(11, "2026-11-09T10:52:00.000Z"), new Set()), true);
});

check("poll: 2 s while running or posting, 10 s idle and visible, none while hidden", () => {
  assert.equal(pollIntervalMs({ running: true, posting: false, visible: true }), POLL_RUNNING_MS);
  assert.equal(pollIntervalMs({ running: false, posting: true, visible: true }), POLL_RUNNING_MS);
  assert.equal(pollIntervalMs({ running: false, posting: false, visible: true }), POLL_IDLE_MS);
  assert.equal(pollIntervalMs({ running: true, posting: false, visible: false }), null);
  assert.equal(pollIntervalMs({ running: false, posting: false, visible: false }), null);
  assert.deepEqual([POLL_RUNNING_MS, POLL_IDLE_MS], [2000, 10_000]);
});

// ------------------------------------------- waiting for a release (stage)
const checkedAt = "2026-11-11T18:30:00.000Z";
const rb = (name: string, over: Partial<ReleaseCheckRepo> = {}): ReleaseCheckRepo => ({
  kind: name === "dodd-core" ? "core" : "pack",
  name,
  current: "0.27.0",
  latest: "0.27.0",
  newer: [],
  atTag: "0.27.0",
  fetchError: null,
  ...over,
});
const branch = (over: Partial<UnreleasedOnBranch> = {}): UnreleasedOnBranch => ({
  branch: "stage",
  base: "0.27.0",
  tip: "26f5fee0000000000000000000000000000000aa",
  count: 2,
  changes: [
    { sha: "26f5fee", pr: 110, title: "Widget and Dodd status: no false alarms" },
    { sha: "27c02e5", pr: 108, title: "Release from a detached tag" },
  ],
  prepared: null,
  url: "https://github.com/org/repo/compare/v0.27.0...stage",
  ...over,
});
const lastCheck = (repos: ReleaseCheckRepo[]) => ({ checkedAt, errors: [], repos });

check("unreleased: what waits in plain words, core first and named as such, with the titles of the changes", () => {
  const rows = unreleasedRows(lastCheck([rb("dodd-core", { unreleased: branch() }), rb("dodd-acme", { latest: "0.8.0", unreleased: branch({ base: "0.8.0", count: 1, changes: [{ sha: "031604d", pr: 22, title: "teamcity-connect: an empty stale lock" }] }) })]));
  assert.deepEqual(rows.map((r) => r.title), ["Dodd core: 2 changes wait for a release", "dodd-acme: 1 change waits for a release"]);
  assert.deepEqual(rows[0].state, { kind: "waiting", label: "Waiting" });
  const fields = Object.fromEntries(rows[0].fields.map((f) => [f.label, f]));
  assert.deepEqual(fields.Changes.list, ["#110 Widget and Dodd status: no false alarms", "#108 Release from a detached tag"]);
  assert.deepEqual([fields.Branch.value, fields.Since.value], ["stage", "v0.27.0"], "the branch and the release are in the fold");
  assert.equal(fields.Compare.value, "https://github.com/org/repo/compare/v0.27.0...stage");
  assert.equal(fields.Compare.copy, true);
});
check("unreleased: nothing waiting is done, and says so", () => {
  const [row] = unreleasedRows(lastCheck([rb("dodd-core", { unreleased: branch({ count: 0, changes: [] }) })]));
  assert.equal(row.title, "Dodd core: nothing waits for a release");
  assert.deepEqual(row.state, { kind: "done", label: "Released" });
});
check("unreleased: a prepared release says what finishes it", () => {
  const [row] = unreleasedRows(lastCheck([rb("dodd-core", { unreleased: branch({ prepared: "0.28.0" }) })]));
  assert.equal(row.title, "Dodd core: release 0.28.0 is prepared");
  assert.equal(row.fields.find((f) => f.label === "Prepared")!.value, "0.28.0: merge the release PR into main, then release.mjs 0.28.0 --finish");
  assert.deepEqual(row.state, { kind: "waiting", label: "Prepared" });
});
check("unreleased: a direct commit has its short id, and the rest of a capped list is counted", () => {
  const [row] = unreleasedRows(lastCheck([rb("dodd-core", { unreleased: branch({ count: 3, changes: [{ sha: "abcdef1234", pr: null, title: "Docs straight on stage" }] }) })]));
  assert.equal(row.title, "Dodd core: 3 changes wait for a release");
  assert.deepEqual(row.fields.find((f) => f.label === "Changes")!.list, ["abcdef1 Docs straight on stage", "and 2 more"]);
});
check("unreleased: a branch that could not be read is not known, with the error", () => {
  const [row] = unreleasedRows(lastCheck([rb("dodd-acme", { unreleased: null, unreleasedError: "Could not read from remote repository." })]));
  assert.equal(row.title, "dodd-acme: what waits is not known");
  assert.equal(row.fields[0].value, "Could not read from remote repository.");
  assert.deepEqual(row.state, { kind: "unknown", label: "Not known" });
});
check("unreleased: no rows before the first check or from an older core's check, each with its own text", () => {
  assert.deepEqual(unreleasedRows(null), []);
  assert.deepEqual(unreleasedRows(lastCheck([rb("dodd-core")])), []);
  assert.match(unreleasedEmptyText(null), /^Not checked yet/);
  assert.match(unreleasedEmptyText(lastCheck([rb("dodd-core")])), /older core/);
});
check("unreleased: stage work leaves the version dots alone (informational only)", () => {
  const base = {
    version: "0.27.0",
    newerRelease: null,
    atTag: "0.27.0",
    branch: null,
    layout: "versions",
    ahead: null,
    uncommitted: 0,
    staging: false,
    packs: [],
    lastUpdate: null,
    lastCliUpgrade: null,
    lastUpdateSuperseded: false,
    lastCliUpgradeSuperseded: false,
  };
  const at = new Date(NOW - 3600_000).toISOString();
  const without = { ...base, lastCheck: { checkedAt: at, errors: [], repos: [rb("dodd-core")] } } as unknown as InstallStatus;
  const withStage = { ...base, lastCheck: { checkedAt: at, errors: [], repos: [rb("dodd-core", { unreleased: branch({ prepared: "0.28.0" }) })] } } as unknown as InstallStatus;
  assert.deepEqual(versionHealth(versionFactsOf(withStage, "core"), NOW), versionHealth(versionFactsOf(without, "core"), NOW));
  assert.equal(versionHealth(versionFactsOf(withStage, "core"), NOW).tone, "ok");
});

// ---------------------------------------------------------------- V60-10: next run with the scheduler off
check("Jobs: a switched-on job has no next run while the scheduler is off or paused", () => {
  const soon = new Date(Date.now() + 3600_000).toISOString();
  const st = { enabled: true, managedBy: "jobs", nextDueAt: soon };
  assert.match(nextDueLabel(st), /^in /);
  assert.equal(nextDueLabel(st, { off: true }), "not scheduled");
  assert.equal(nextDueLabel(st, { paused: true }), "paused");
  assert.equal(nextDueLabel({ ...st, enabled: false }, { off: true }), "off");
  assert.equal(nextDueLabel({ ...st, managedBy: "cron" }, { off: true }), "runs on cron's scheduler");
  assert.equal(nextDueLabel({ ...st, late: true, nextDueAt: new Date(Date.now() - 86400_000).toISOString() }, { off: true }), "not scheduled");
});

console.log(`status-jobs selftest: ${passed} checks ok`);
