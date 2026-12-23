// Self-test for Dodd status's version tone (lib/version-tone.ts), its rows, and the next run a job's panel names.
// Pure: fixtures only, no workspace, no git, no run-state. The Jobs list has scripts/jobs-list.selftest.ts.
// Run: pnpm --filter @dodd/control-plane selftest (or node --import tsx this file).
import assert from "node:assert/strict";
import { CHECK_STALE_MS, versionFactsOf, versionHealth, type VersionFacts } from "../lib/version-tone.ts";
import type { InstallStatus, PackRelease, ReleaseCheckRepo, UnreleasedOnBranch } from "../lib/data/install.ts";
import { unreleasedEmptyText, unreleasedRows } from "../lib/unreleased.ts";
import { checkCaption, releaseTagText, versionRows } from "../lib/version-rows.ts";
import { nextDueLabel } from "../lib/pulse-format.ts";
import type { PackStateRow } from "../lib/pack-state.ts";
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
  assert.deepEqual(versionHealth({ ...folder, atTag: null }, NOW).reasons, ["not at a release tag: prod takes only releases"]);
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

check("unreleased: merged PRs on stage, core first and named as such, with the titles", () => {
  const rows = unreleasedRows(lastCheck([rb("dodd-core", { unreleased: branch() }), rb("dodd-acme", { latest: "0.8.0", unreleased: branch({ base: "0.8.0", count: 1, changes: [{ sha: "031604d", pr: 22, title: "teamcity-connect: an empty stale lock" }] }) })]));
  assert.deepEqual(rows.map((r) => r.title), ["Dodd core: 2 merged PRs on stage since v0.27.0", "dodd-acme: 1 merged PR on stage since v0.8.0"]);
  assert.equal(rows[0].meta, "#110 Widget and Dodd status: no false alarms · #108 Release from a detached tag");
  assert.equal(rows[0].tone, "accent");
  const fields = Object.fromEntries(rows[0].fields.map((f) => [f.label, f]));
  assert.deepEqual(fields.Changes.list, ["#110 Widget and Dodd status: no false alarms", "#108 Release from a detached tag"]);
  assert.equal(fields.Compare.value, "https://github.com/org/repo/compare/v0.27.0...stage");
  assert.equal(fields.Compare.copy, true);
});
check("unreleased: nothing waiting is green and says the branch is level", () => {
  const [row] = unreleasedRows(lastCheck([rb("dodd-core", { unreleased: branch({ count: 0, changes: [] }) })]));
  assert.equal(row.title, "Dodd core: nothing waiting on stage");
  assert.equal(row.meta, "stage has nothing v0.27.0 lacks");
  assert.equal(row.tone, "ok");
});
check("unreleased: a prepared release says what finishes it", () => {
  const [row] = unreleasedRows(lastCheck([rb("dodd-core", { unreleased: branch({ prepared: "0.28.0" }) })]));
  assert.equal(row.title, "Dodd core: release 0.28.0 prepared on stage");
  assert.equal(row.meta, "2 merged PRs since v0.27.0 · merge the release PR into main, then release.mjs 0.28.0 --finish");
  assert.equal(row.tone, "accent");
});
check("unreleased: direct commits and a capped list say changes, with the rest counted", () => {
  const [row] = unreleasedRows(lastCheck([rb("dodd-core", { unreleased: branch({ count: 3, changes: [{ sha: "abcdef1234", pr: null, title: "Docs straight on stage" }] }) })]));
  assert.equal(row.title, "Dodd core: 3 changes on stage since v0.27.0");
  assert.equal(row.meta, "abcdef1 Docs straight on stage · and 2 more");
});
check("unreleased: a branch that could not be read is grey, with the error", () => {
  const [row] = unreleasedRows(lastCheck([rb("dodd-acme", { unreleased: null, unreleasedError: "Could not read from remote repository." })]));
  assert.equal(row.title, "dodd-acme: release branch not read");
  assert.equal(row.meta, "Could not read from remote repository.");
  assert.equal(row.tone, undefined);
});
check("unreleased: no rows before the first check or from an older core's check, each with its own text", () => {
  assert.deepEqual(unreleasedRows(null), []);
  assert.deepEqual(unreleasedRows(lastCheck([rb("dodd-core")])), []);
  assert.match(unreleasedEmptyText(null), /not checked yet/);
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

// ---------------------------------------------------------------- V60-09 / V60-43: Status wording
const packState = (id: string, dir: string): PackStateRow => ({ id, version: "0.3.0", state: "active", reasons: [], modules: [], dir, override: null, switchable: true, switchBlocked: null });
const packRel = (name: string, dir: string, v: string): PackRelease => ({ name, dir, version: v, newerRelease: null, atTag: v, uncommitted: 0, revision: null });
const statusOf = (lastCheck: unknown) =>
  ({
    version: "0.60.0", newerRelease: null, atTag: "0.60.0", staging: false, layout: "versions", branch: null, ahead: null, uncommitted: 0, instance: null,
    packs: [packRel("public-v060", "C:/x/github/public-v060", "0.3.0"), packRel("public-v060", "C:/x/worktrees/public-v060", "0.4.0")],
    lastCheck, lastUpdate: null, lastCliUpgrade: null, lastUpdateSuperseded: false, lastCliUpgradeSuperseded: false,
  }) as unknown as InstallStatus;
const states = [packState("github", "C:/x/github/public-v060"), packState("worktree-monitoring", "C:/x/worktrees/public-v060")];

check("Status: two checkouts with one folder name are told apart by the pack id, the checkout kept as detail", () => {
  const rows = versionRows(statusOf(null), states).filter((r) => r.pack);
  assert.deepEqual(rows.map((r) => r.name), ["github", "worktree-monitoring"]);
  assert.deepEqual(rows.map((r) => r.checkout), ["public-v060", "public-v060"]);
});
check("Status: Newest release is 'Not checked yet' before any release check, never the installed version", () => {
  const rows = versionRows(statusOf(null), states);
  assert.ok(rows.every((r) => r.newestState === "unchecked" && r.newest === null));
});
check("Status: a failed fetch reads 'Check failed' for that repo only", () => {
  const failed = { checkedAt: fresh, errors: ["offline"], repos: [rb("dodd-core", { latest: "0.60.0" }), rb("public-v060", { fetchError: "offline" })] };
  const rows = versionRows(statusOf(failed), states);
  assert.deepEqual(rows.map((r) => r.newestState), ["known", "failed", "failed"]);
  assert.equal(rows[0].newest, "0.60.0");
});
check("Status: after a check, Newest release is the check's latest tag, not the installed version", () => {
  // The checkout reports 0.3.0 in package.json while the newest tag is older: the cell must say the tag.
  const ok = { checkedAt: fresh, errors: [], repos: [rb("dodd-core", { latest: "0.60.0" }), rb("public-v060", { latest: "0.2.0" })] };
  const status = statusOf(ok);
  const rows = versionRows(status, states);
  assert.equal(rows[1].installed, "0.3.0");
  assert.deepEqual(rows.slice(1).map((r) => [r.newestState, r.newest]), [["known", "0.2.0"], ["known", "0.2.0"]]);
});
check("Status: a release newer than the last check (Update waiting) is the Newest release, not the older check", () => {
  const ok = { checkedAt: fresh, errors: [], repos: [rb("dodd-core", { latest: "0.60.0" })] };
  const live = { ...statusOf(ok), newerRelease: "0.61.0" } as InstallStatus;
  const [core] = versionRows(live, states);
  assert.deepEqual([core.state.label, core.newestState, core.newest], ["Update waiting", "known", "0.61.0"]);
  const older = { ...statusOf({ ...ok, repos: [rb("dodd-core", { latest: "0.62.0" })] }), newerRelease: "0.61.0" } as InstallStatus;
  assert.equal(versionRows(older, states)[0].newest, "0.62.0");
});
check("Status: the caption names the last check, or why no release is known", () => {
  assert.match(checkCaption(null), /not checked yet/);
  assert.match(checkCaption({ checkedAt: fresh, errors: [], repos: [rb("dodd-core")] }), /as of the last release check/);
  assert.match(checkCaption({ checkedAt: fresh, errors: ["x"], repos: [rb("dodd-core", { fetchError: "x" })] }), /could not fetch any repo.*Check failed/);
  const mixed = checkCaption({ checkedAt: fresh, errors: ["x"], repos: [rb("dodd-core"), rb("p", { fetchError: "x" })] });
  assert.match(mixed, /Check failed/);
  assert.doesNotMatch(mixed, /could not fetch any repo/, "one failed repo is not 'every fetch failed'");
});
check("Status: the release-tag column says 'not at a release tag' for a checkout off its tag, and the tag when at one", () => {
  const off = (uncommitted: number) => {
    const status = statusOf(null) as unknown as { atTag: string | null; uncommitted: number; packs: PackRelease[] };
    status.atTag = null;
    status.uncommitted = uncommitted;
    status.packs = [{ ...packRel("public-v060", "C:/x/github/public-v060", "0.3.0"), atTag: null, uncommitted }];
    return versionRows(status as unknown as InstallStatus, states.slice(0, 1)).map((r) => r.onTag);
  };
  assert.deepEqual(off(0), ["not at a release tag", "not at a release tag"]);
  assert.deepEqual(off(2), ["not at a release tag, 2 local changes", "not at a release tag, 2 local changes"]);
  assert.deepEqual(off(1)[0], "not at a release tag, 1 local change");
  // At a tag (the base fixtures): the tag and whether the tree is clean.
  assert.deepEqual(versionRows(statusOf(null), states).map((r) => r.onTag), ["v0.60.0, no local changes", "v0.3.0, no local changes", "v0.4.0, no local changes"]);
});
check("Packs and About say the release-tag state in one phrase", () => {
  assert.equal(releaseTagText({ atTag: null }), "not at a release tag");
  assert.equal(releaseTagText(null), "not a release checkout");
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
