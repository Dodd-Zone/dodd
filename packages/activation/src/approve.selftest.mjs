// Approval self-test (A1-A8 of the G+H contract, plus the first approval and removals).
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  approveCurrentGroups, approveGroup, approveRestore, approvedSkills, currentSetPreview, ensureMaterialized, listReceipts, pendingGroups,
  readActivation, requestRestore,
} from "./index.mjs";
import { check, commitAll, done, eq, ok, richSkill, run, skill, stateBytes, throwsCode, workspace } from "./testkit.mjs";

const KEY = "skill:claude/alpha";
const expectedOf = (p) => Object.fromEntries(p.approve.map((a) => [a.group, a.digest]));
const baseline = (ws) => approveCurrentGroups(ws, { expected: expectedOf(currentSetPreview(ws)) });
const row = (ws, key = KEY, state) => pendingGroups(ws).groups.find((r) => r.group === key && (!state || r.state === state));
const approveRow = (ws, r, extra = {}) => approveGroup(ws, { group: r.group, expectedCurrentDigest: r.current?.digest ?? null, expectedApprovedDigest: r.approved?.effectiveDigest ?? null, ...extra });
const revision = (ws, key = KEY) => readActivation(ws).state.groups[key]?.revision ?? 0;

check("first approval: skills as committed at HEAD; uncommitted edits and new folders wait", () => {
  const ws = workspace({ git: true });
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  skill(ws, "agents", "gamma", richSkill(3));
  commitAll(ws);
  fs.appendFileSync(path.join(dir, "SKILL.md"), "\nAn uncommitted edit.\n");
  skill(ws, "claude", "beta", richSkill(2));
  const p = currentSetPreview(ws);
  eq(p.source, "head");
  eq(p.approve.map((a) => [a.group, a.uncommitted, a.count]), [["skill:agents/gamma", false, 3], ["skill:claude/alpha", true, 3]]);
  eq(p.waiting, [{ group: "skill:claude/beta", reason: "not-committed" }]);
  throwsCode(() => approveCurrentGroups(ws, { expected: { ...expectedOf(p), "skill:claude/beta": "0".repeat(64) } }), "stale");
  eq(stateBytes(ws), null, "a wrong set writes nothing");
  const r = approveCurrentGroups(ws, { expected: expectedOf(p) });
  eq(r.approved, ["skill:agents/gamma", "skill:claude/alpha"]);
  eq(pendingGroups(ws).groups.map((g) => [g.group, g.state]), [["skill:claude/alpha", "change"], ["skill:claude/beta", "new"]]);
  const delivered = approvedSkills(ws, { harness: "claude-code" }).skills;
  eq(delivered.map((s) => s.name), ["alpha"]);
  ok(!fs.readFileSync(path.join(delivered[0].dir, "SKILL.md"), "utf8").includes("uncommitted"), "HEAD bytes are delivered");
  throwsCode(() => baseline(ws), "exists");
  eq(listReceipts(ws).map((x) => [x.group, x.action, x.from, x.to?.revision]), [["skill:agents/gamma", "baseline", null, 1], ["skill:claude/alpha", "baseline", null, 1]]);
});

check("first approval without git takes the current files; an empty set writes an empty baseline", () => {
  const ws = workspace();
  eq(baseline(ws).approved, []);
  eq(readActivation(ws).status, "ok");
  const ws2 = workspace();
  skill(ws2, "claude", "alpha", richSkill(1));
  eq(currentSetPreview(ws2).source, "files");
  eq(baseline(ws2).approved, [KEY]);
});

check("A1 a crash at any step before the state rename keeps the old revision; the retry makes exactly one", () => {
  for (const step of ["locked", "captured", "object", "before-state"]) {
    const ws = workspace();
    const dir = skill(ws, "claude", "alpha", richSkill(1));
    baseline(ws);
    fs.writeFileSync(path.join(dir, "SKILL.md"), "changed\n");
    const before = stateBytes(ws);
    const r = row(ws);
    throwsCode(() => approveRow(ws, r, { fault: (s) => { if (s === step) throw Object.assign(new Error("crash"), { code: "crash" }); } }), "crash");
    eq(stateBytes(ws), before, `${step}: state untouched`);
    eq(approvedSkills(ws, { harness: "claude-code" }).skills[0].revision, 1, `${step}: old revision in effect`);
    approveRow(ws, r);
    eq(revision(ws), 2, `${step}: one new revision`);
    eq(approveRow(ws, r).alreadyApproved, true);
    eq(revision(ws), 2);
  }
});

check("A2 a crash after the rename: receipt and copies rebuild from the state; a second repair changes nothing", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "changed\n");
  throwsCode(() => approveRow(ws, row(ws), { fault: (s) => { if (s === "after-state") throw Object.assign(new Error("crash"), { code: "crash" }); } }), "crash");
  eq(revision(ws), 2, "the rename is the approval");
  const out = path.join(ws, ".dodd", "activation", "out", "skills", "claude", "alpha", "SKILL.md");
  ok(fs.readFileSync(out, "utf8") !== "changed\n", "the copy is still the old revision");
  eq(listReceipts(ws)[0].to.revision, 2, "the receipt exists: it is derived from the state");
  eq(ensureMaterialized(ws).changed, [KEY]);
  eq(fs.readFileSync(out, "utf8"), "changed\n");
  eq(ensureMaterialized(ws), { changed: [], problems: [] });
});

check("A3 one file of three changes after the page loaded: stale, zero writes, the group pending with a new digest", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  for (const f of ["SKILL.md", "scripts/run.mjs", "reference/notes.md"]) fs.appendFileSync(path.join(dir, f), "\nedit\n");
  const shown = row(ws);
  eq(shown.members.filter((m) => m.change === "changed").length, 3);
  fs.appendFileSync(path.join(dir, "scripts/run.mjs"), "// later\n");
  const before = stateBytes(ws);
  throwsCode(() => approveRow(ws, shown), "stale");
  eq(stateBytes(ws), before);
  const again = row(ws);
  ok(again.state === "change" && again.current.digest !== shown.current.digest);
});

check("A4 a file that changes while the group is captured is stale", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "v2\n");
  const r = row(ws);
  const before = stateBytes(ws);
  throwsCode(() => approveRow(ws, r, { afterRead: () => fs.writeFileSync(path.join(dir, "SKILL.md"), "v3 longer\n") }), "stale");
  eq(stateBytes(ws), before);
});

check("A5 the same approval twice: alreadyApproved, the first receipt, no write", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "v2\n");
  const r = row(ws);
  const first = approveRow(ws, r);
  const bytes = stateBytes(ws);
  const second = approveRow(ws, r);
  eq([second.alreadyApproved, second.receipt, second.revision], [true, first.receipt, first.revision]);
  eq(stateBytes(ws), bytes);
});

const childScript = (ws, call) => `
import { approveGroup } from ${JSON.stringify(new URL("./index.mjs", import.meta.url).href)};
try { const r = approveGroup(${JSON.stringify(ws)}, ${JSON.stringify(call)}); console.log(JSON.stringify(r)); }
catch (e) { console.log(JSON.stringify({ error: e.code })); }
`;
function together(ws, calls) {
  const dir = path.join(ws, "children");
  fs.mkdirSync(dir, { recursive: true });
  return Promise.all(calls.map((c, i) => {
    const file = path.join(dir, `c${i}.mjs`);
    fs.writeFileSync(file, childScript(ws, c));
    return new Promise((resolve) => {
      const p = spawn(process.execPath, [file], { stdio: ["ignore", "pipe", "inherit"] });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.on("close", () => resolve(JSON.parse(out.trim() || "{}")));
    });
  }));
}

const asyncChecks = [];
asyncChecks.push(async () => {
  // A6: two processes at once.
  const ws = workspace();
  const a = skill(ws, "claude", "alpha", richSkill(1));
  const b = skill(ws, "claude", "beta", richSkill(2));
  baseline(ws);
  fs.writeFileSync(path.join(a, "SKILL.md"), "a2\n");
  fs.writeFileSync(path.join(b, "SKILL.md"), "b2\n");
  const call = (r) => ({ group: r.group, expectedCurrentDigest: r.current.digest, expectedApprovedDigest: r.approved.effectiveDigest });
  const res = await together(ws, [call(row(ws, "skill:claude/alpha")), call(row(ws, "skill:claude/beta"))]);
  check("A6 two approvals of different groups at once both land", () => {
    eq(res.map((r) => r.alreadyApproved), [false, false]);
    eq([revision(ws, "skill:claude/alpha"), revision(ws, "skill:claude/beta")], [2, 2]);
  });
  fs.writeFileSync(path.join(a, "SKILL.md"), "a3\n");
  const same = call(row(ws, "skill:claude/alpha"));
  const twice = await together(ws, [same, same]);
  check("A6 the same group twice at once: one winner, the other writes nothing", () => {
    eq(twice.filter((r) => r.alreadyApproved === false).length, 1);
    eq(twice.filter((r) => r.alreadyApproved === true).length, 1);
    eq(revision(ws, "skill:claude/alpha"), 3);
  });
  fs.writeFileSync(path.join(a, "SKILL.md"), "a4\n");
  const shown = call(row(ws, "skill:claude/alpha"));
  fs.writeFileSync(path.join(a, "SKILL.md"), "a5\n");
  const racing = { ...call(row(ws, "skill:claude/alpha")) };
  const mixed = await together(ws, [shown, racing]);
  check("A6 two pages that saw different revisions: one lands, the other is stale", () => {
    eq(mixed.map((r) => r.error ?? "ok").sort(), ["ok", "stale"]);
    eq(revision(ws, "skill:claude/alpha"), 4);
  });
});

check("A7 restore: a request approves nothing; the approval is a new revision; stale and unavailable", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const v1 = readActivation(ws).state.groups[KEY].digest;
  fs.writeFileSync(path.join(dir, "SKILL.md"), "v2\n");
  approveRow(ws, row(ws));
  const before = stateBytes(ws);
  requestRestore(ws, { group: KEY, toRevision: 1 });
  eq(stateBytes(ws), before, "a request writes no approval");
  const r = row(ws, KEY, "restore");
  eq([r.restore.toRevision, r.restore.targetDigest, r.restore.available], [1, v1, true]);
  ok(r.members.some((m) => m.path === "SKILL.md" && m.change === "changed"));
  throwsCode(() => approveRestore(ws, { group: KEY, toRevision: 1, expectedApprovedDigest: v1, expectedTargetDigest: v1 }), "stale");
  const res = approveRestore(ws, { group: KEY, toRevision: 1, expectedApprovedDigest: r.approved.digest, expectedTargetDigest: v1 });
  const g = readActivation(ws).state.groups[KEY];
  eq([res.revision, g.origin, g.digest], [3, "restore", v1]);
  eq(fs.readFileSync(path.join(dir, "SKILL.md"), "utf8"), "v2\n", "working files untouched");
  eq(row(ws).state, "change", "the working edit waits again");
  ok(!row(ws, KEY, "restore"), "the request is gone");
  eq(listReceipts(ws)[0].action, "restore");
  throwsCode(() => approveRestore(ws, { group: KEY, toRevision: 99, expectedApprovedDigest: g.digest, expectedTargetDigest: v1 }), "unavailable");
  // A target whose objects are gone cannot be restored.
  const v2 = g.previous[0];
  for (const m of v2.members) fs.rmSync(path.join(ws, ".dodd", "activation", "objects", m.sha256), { force: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "v4\n");
  throwsCode(() => approveRestore(ws, { group: KEY, toRevision: 2, expectedApprovedDigest: g.digest, expectedTargetDigest: v2.digest }), "unavailable");
});

check("A8 an ordinary approval while a restore request is open does not apply the restore", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "v2\n");
  approveRow(ws, row(ws));
  requestRestore(ws, { group: KEY, toRevision: 1 });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "v3\n");
  approveRow(ws, row(ws, KEY, "change"));
  const g = readActivation(ws).state.groups[KEY];
  eq([g.revision, g.origin], [3, "approve"]);
  eq(fs.readFileSync(path.join(approvedSkills(ws, { harness: "claude-code" }).skills[0].dir, "SKILL.md"), "utf8"), "v3\n");
  ok(row(ws, KEY, "restore"), "the request is still open");
});

check("removal: the approved copy stays until the removal is approved; history survives", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  fs.rmSync(dir, { recursive: true });
  const r = row(ws);
  eq(r.state, "removal");
  eq(approvedSkills(ws, { harness: "claude-code" }).skills.length, 1, "still delivered");
  const res = approveRow(ws, r);
  eq(res.revision, 2);
  eq(approvedSkills(ws, { harness: "claude-code" }).skills.length, 0);
  ok(!fs.existsSync(path.join(ws, ".dodd", "activation", "out", "skills", "claude", "alpha")), "copy removed");
  eq(approveRow(ws, r).alreadyApproved, true);
  eq(row(ws), undefined, "nothing pending");
  eq(listReceipts(ws)[0].to, null);
  skill(ws, "claude", "alpha", { "SKILL.md": "back\n" });
  eq(row(ws).state, "new");
});

check("an empty skill folder (no member, or only skipped files) is nothing: no row, no approval loop", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  skill(ws, "claude", "empty", { "node_modules/x.js": "x" });
  fs.mkdirSync(path.join(ws, ".claude", "skills", "bare"), { recursive: true });
  eq(currentSetPreview(ws).approve.map((a) => a.group), [KEY], "the first approval leaves them out");
  baseline(ws);
  eq(pendingGroups(ws).groups, [], "nothing pending");
  const before = stateBytes(ws);
  throwsCode(() => approveGroup(ws, { group: "skill:claude/empty", expectedCurrentDigest: null, expectedApprovedDigest: null }), "not-found");
  eq(stateBytes(ws), before, "no revision written");
  // An approved skill whose folder empties out is a removal, and the removal settles.
  for (const f of fs.readdirSync(path.join(ws, ".claude", "skills", "alpha"))) fs.rmSync(path.join(ws, ".claude", "skills", "alpha", f), { recursive: true });
  fs.mkdirSync(path.join(ws, ".claude", "skills", "alpha", "node_modules"));
  eq(row(ws).state, "removal");
  approveRow(ws, row(ws));
  eq([row(ws), approveRow(ws, { group: KEY, current: null, approved: { effectiveDigest: null } }).alreadyApproved], [undefined, true]);
});

check("a page that saw an older approved revision is stale after a restore moved it (expectedApprovedDigest)", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", { "SKILL.md": "A\n" });
  baseline(ws);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "B\n");
  approveRow(ws, row(ws));
  fs.writeFileSync(path.join(dir, "SKILL.md"), "C\n");
  const shown = row(ws); // approved B, current C
  const g = readActivation(ws).state.groups[KEY];
  requestRestore(ws, { group: KEY, toRevision: 1 });
  approveRestore(ws, { group: KEY, toRevision: 1, expectedApprovedDigest: g.digest, expectedTargetDigest: g.previous[0].digest }); // approved is now A
  const before = stateBytes(ws);
  throwsCode(() => approveRow(ws, shown), "stale");
  eq(stateBytes(ws), before, "the restore is not overwritten");
});

check("approveRestore with the right approved digest but another target digest is stale", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", { "SKILL.md": "A\n" });
  baseline(ws);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "B\n");
  approveRow(ws, row(ws));
  const g = readActivation(ws).state.groups[KEY];
  const before = stateBytes(ws);
  throwsCode(() => approveRestore(ws, { group: KEY, toRevision: 1, expectedApprovedDigest: g.digest, expectedTargetDigest: g.digest }), "stale");
  eq(stateBytes(ws), before);
});

check("with core.autocrlf=true a clean checkout is approved as it is (git status, not raw HEAD bytes, decides clean)", () => {
  const ws = workspace({ git: true });
  skill(ws, "claude", "alpha", { "SKILL.md": "line one\nline two\n", "scripts/run.mjs": "export const x = 1;\n" });
  commitAll(ws);
  run(ws, ["config", "core.autocrlf", "true"]);
  fs.rmSync(path.join(ws, ".claude"), { recursive: true });
  run(ws, ["checkout", "--", "."]);
  ok(fs.readFileSync(path.join(ws, ".claude", "skills", "alpha", "SKILL.md"), "utf8").includes("\r\n"), "the checkout wrote CRLF");
  const p = currentSetPreview(ws);
  eq(p.approve.map((a) => [a.group, a.uncommitted]), [[KEY, false]]);
  baseline(ws);
  eq(pendingGroups(ws).groups, [], "nothing waits after the first approval");
});

check("a restore request names an approved group and a kept earlier revision, or it is refused unrecorded", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", { "SKILL.md": "A\n" });
  baseline(ws);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "B\n");
  approveRow(ws, row(ws));
  throwsCode(() => requestRestore(ws, { group: "skill:claude/../../x", toRevision: 1 }), "not-found");
  throwsCode(() => requestRestore(ws, { group: KEY, toRevision: 2 }), "unavailable"); // the current one
  throwsCode(() => requestRestore(ws, { group: KEY, toRevision: 7 }), "unavailable");
  ok(!fs.existsSync(path.join(ws, ".dodd", "activation", "requests.json")), "nothing recorded");
  eq(requestRestore(ws, { group: KEY, toRevision: 1 }).toRevision, 1);
});

check("an edit hidden from git status (assume-unchanged, skip-worktree) is not approved as committed", () => {
  for (const flag of ["--assume-unchanged", "--skip-worktree"]) {
    const ws = workspace({ git: true });
    const dir = skill(ws, "claude", "alpha", { "SKILL.md": "committed text\n", "scripts/run.mjs": "export const x = 1;\n" });
    commitAll(ws);
    const head = currentSetPreview(ws).approve[0].digest;
    fs.writeFileSync(path.join(dir, "SKILL.md"), "an agent's edit\n");
    run(ws, ["update-index", flag, ".claude/skills/alpha/SKILL.md"]);
    eq(run(ws, ["status", "--porcelain"]).trim(), "", `${flag}: git status shows nothing`);
    const p = currentSetPreview(ws);
    eq(p.approve.map((a) => [a.group, a.digest, a.uncommitted]), [[KEY, head, true]], `${flag}: the HEAD revision, marked uncommitted`);
    baseline(ws);
    eq(fs.readFileSync(path.join(approvedSkills(ws, { harness: "claude-code" }).skills[0].dir, "SKILL.md"), "utf8"), "committed text\n", `${flag}: the delivered copy is HEAD's`);
    eq(row(ws).state, "change", `${flag}: the edit waits for its own approval`);
  }
});

for (const c of asyncChecks) await c();
done("activation approve");
