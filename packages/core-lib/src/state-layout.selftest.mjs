// Self-test for the .dodd/ layout map and the read-only inventory.
//   node packages/core-lib/src/state-layout.selftest.mjs [--update]
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  STATE_LAYOUT, PACK_STATE_POLICY, classifyStatePath, fileState, folderState, inventoryState, isValidPackId, packStatePath,
} from "./state-layout.mjs";
import { build, FIXTURE_FILES } from "./fixtures/state-layout-fixture.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const expectedFile = join(here, "fixtures", "state-inventory.expected.json");
let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };

// Table integrity: complete fields, unique paths, valid enums.
const seen = new Set();
for (const e of STATE_LAYOUT) {
  ok(!seen.has(e.path), `duplicate layout path ${e.path}`); seen.add(e.path);
  ok(["durable", "log", "rebuildable", "transient", "machine"].includes(e.lifetime), e.path);
  ok(["secret", "private", "local"].includes(e.sensitivity), e.path);
  ok(["required", "optional", "never"].includes(e.backup), e.path);
  ok(typeof e.restore === "boolean" && /^(core|workspace|pack:[a-z0-9-]+)$/.test(e.owner) && e.note, e.path);
  ok(!e.path.startsWith("/") && !e.path.includes(".."), e.path);
  if (e.backup === "never") ok(!e.restore, `${e.path}: a never-backup entry cannot be needed by a restore`);
  if (e.legacy) ok(e.target && e.target.startsWith("packs/"), e.path);
}

// Classification: most specific entry wins; pack, legacy and unknown are distinct.
const cls = (p) => classifyStatePath(p);
ok(cls("machine.yaml").entry.backup === "required");
ok(cls("machine.yaml.lock").entry.lifetime === "transient");
ok(cls("jobs/run-state.db").entry.path === "jobs/");
ok(cls("jobs/run-state.db-wal").entry.backup === "never");
ok(cls("jobs/run.lock").entry.lifetime === "transient");
ok(cls("knowledge-updates/0a1b.lock").entry.backup === "never" && cls("knowledge-updates/KU-1.receipt.json").entry.backup === "required"
  && cls("knowledge-updates/related/R-1.json").entry.backup === "required", "update locks are transient; proposals and receipts are required");
ok(cls("lessons/queue.json.lock").entry.backup === "never" && cls("run/supervisor.lock.json").entry.backup === "never"
  && cls("packs/slack/q.lock").entry.backup === "never" && cls("lessons/queue.json").entry.backup === "required", "lock files are never backed up, wherever they are");

// Every lock file a store names in core source is covered by the lock rule under
// every backed-up folder, so a new store's lock cannot slip into a backup.
const repo = join(here, "..", "..", "..");
const lockNames = new Set();
const scan = (dir) => {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === "fixtures") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { scan(p); continue; }
    if (!/\.(mjs|ts|js)$/.test(name) || /selftest|\.test\./.test(name)) continue;
    for (const m of readFileSync(p, "utf8").matchAll(/["'`]([^"'`\n]*)["'`]/g)) {
      const last = (m[1].split("/").pop().match(/[\w.-]+$/) ?? [""])[0];
      if (/lock[\w-]*\.(lock|json|pid|txt)$|\.lock$/i.test(last)) lockNames.add(last);
    }
  }
};
for (const d of ["packages", "services", "ops", "plugins", join("apps", "control-plane", "lib"), join("apps", "control-plane", "app")]) scan(join(repo, d));
ok(lockNames.has("jobs.lock") && lockNames.has("commit-content.lock") && lockNames.has(".lock") && lockNames.has(".takeover.lock"), `lock names found in source: ${[...lockNames]}`);
const backedUp = STATE_LAYOUT.filter((e) => e.path.endsWith("/") && e.backup !== "never").map((e) => e.path);
for (const lock of lockNames) for (const dir of [...backedUp, "packs/demo/", ""]) {
  ok(cls(`${dir}x${lock}`).entry?.backup === "never", `${dir}x${lock} would be backed up: extend LOCK_NAME in state-layout.mjs`);
}
ok(cls("jobs/inbox-digest/state.json").entry.path === "jobs/");
ok(cls("lessons/index.json").entry.lifetime === "rebuildable");
ok(cls("feedback/F-000000000000/report.json").entry?.path === "feedback/" && cls("feedback/F-000000000000/report.json").entry.sensitivity === "private"
  && cls("feedback/F-000000000000/image.png").entry.backup === "required", "feedback reports are private records, carried by the backup");
ok(cls("lessons/other.json").entry.path === "lessons/");
ok(cls("activation/objects/" + "a".repeat(64)).entry.backup === "required" && cls("activation/out/skills/claude/x/SKILL.md").entry.backup === "never"
  && cls("activation/staging/x").entry.backup === "never" && cls("activation/state.json.lock").entry.backup === "never", "activation: the store is backed up, copies and the lock are not");
ok(cls("cache/anything/deep/x").entry.lifetime === "rebuildable");
ok(cls("sessions/dismissed/abc").entry.backup === "required" && cls("sessions/abc/checkpoint.md").entry.backup === "optional");
ok(cls("cache/exchange/read.json").status === "known" && cls("cache/exchange/read.json").entry.path === "cache/" && cls("cache/exchange/read.json").entry.backup === "never" && !cls("cache/exchange/read.json").entry.restore,
  "the retired exchange read markers are an ordinary cache file: no legacy entry, not carried, harmless in an old workspace");
ok(cls("cache/ci/x.json").status === "known" && cls("remote/config.json").entry.backup === "required");
ok(cls("remote/tunnel-token").entry.sensitivity === "secret" && cls("remote/tunnel-token").entry.restore,
  "the tunnel credential is included in private rollback policy");
ok(cls("packs/slack/q/p.json").status === "pack" && cls("packs/slack").packId === "slack");
ok(cls("packs/Bad_ID").status === "invalid-pack" && cls("packs/x.txt").status === "invalid-pack");
ok(cls("packs").status === "known");
ok(cls("nope").status === "unknown" && cls("jobs/../x").status === "unknown" && cls("").status === "unknown");
ok(cls("/jobs/run-state.db").status === "unknown" && cls("C:\\jobs\\run-state.db").status === "unknown"
  && cls("\\jobs\\run-state.db").status === "unknown", "absolute paths do not inherit state policy");
ok(cls("wt-ledger.jsonl").status === "known" && cls("wt-ledger.jsonl/extra").status === "unknown", "file entries do not cover children");
for (const p of ["verify/", "wt/", "wt-ledger.jsonl", "worktrees.jsonl"]) ok(STATE_LAYOUT.find((e) => e.path === p)?.owner === "pack:worktree-monitoring", `${p} belongs to the Worktrees pack`);
ok(cls("jobs\\scheduler.log").entry.path === "jobs/scheduler.log" || cls("jobs\\scheduler.log").entry.path === "jobs/", "backslash paths normalize");

// Pack policy.
ok(isValidPackId("slack") && isValidPackId("a-b-1") && !isValidPackId("Slack") && !isValidPackId("../x") && !isValidPackId("a/b") && !isValidPackId(""));
ok(packStatePath("/w/.dodd/", "slack") === "/w/.dodd/packs/slack");
assert.throws(() => packStatePath("/w/.dodd", "../x"));
ok(PACK_STATE_POLICY.backup === "required" && PACK_STATE_POLICY.disable === "keep" && PACK_STATE_POLICY.restore === true);

// Inventory against the synthetic fixture: deterministic, matches the golden file.
const tmp = mkdtempSync(join(tmpdir(), "dodd-state-layout-"));
try {
  const dir = join(tmp, ".dodd");
  build(dir);
  const snapshot = () => {
    const out = [];
    const walk = (d) => { for (const nme of readdirSync(d).sort()) { const p = join(d, nme); const s = statSync(p); if (s.isDirectory()) walk(p); else out.push(`${p}:${s.size}:${s.mtimeMs}`); } };
    walk(dir); return out.join("\n");
  };
  const before = snapshot();
  const inv = inventoryState(dir);
  ok(snapshot() === before, "inventory is read-only: no file added, removed, resized or touched");
  ok(JSON.stringify(inventoryState(dir)) === JSON.stringify(inv), "inventory is deterministic");
  ok(!JSON.stringify(inv).includes(tmp.replace(/\\/g, "\\\\")) && !JSON.stringify(inv).includes(tmp), "inventory carries no absolute path");
  ok(JSON.stringify(inv).indexOf("mtime") < 0, "inventory carries no timestamps");

  const by = Object.fromEntries(inv.entries.map((e) => [e.path, e]));
  ok(by["mystery-dir"].status === "unknown" && by["mystery-dir"].files === undefined && by["mystery-dir"].bytes === undefined, "unknown folders are listed without examining their contents");
  ok(by["packs/Bad_ID"].files === undefined && by["packs/stray"].status === "invalid-pack", "only valid pack directories are inventoried");
  ok(inv.unknown.join() === ["mystery-dir", "packs/Bad_ID", "packs/stray", "packs/stray.txt", "stray-note.txt"].join(), `unknown list: ${inv.unknown}`);
  ok(by["inbound"].status === "legacy" && by["inbound"].owner === "core" && by["inbound"].target === "packs/inbound/");
  ok(by["packs/slack"].status === "pack" && by["packs/slack"].files === 2 && by["packs/slack"].backup === "required");
  ok(by["remote"].backup === "required" && by["remote"].restore === true && !by["cache"].legacy);
  ok(by["cache"].backup === "never" && by["machine.yaml"].restore === true);
  ok(inv.summary.packs.join() === "slack" && inv.summary.legacy === 1 && inv.summary.invalidPack === 3 && inv.summary.unknown === 2);
  ok(!inv.legacyRoot && inv.root === ".dodd");

  const text = JSON.stringify(inv, null, 2) + "\n";
  if (process.argv.includes("--update")) writeFileSync(expectedFile, text);
  assert.deepEqual(JSON.parse(text), JSON.parse(readFileSync(expectedFile, "utf8")), "inventory differs from fixtures/state-inventory.expected.json (rerun with --update after reviewing)");
  n += 1;

  // Legacy root name and a missing folder.
  const legacy = inventoryState(join(tmp, "x", ".jarvis"));
  ok(legacy.present === false && legacy.legacyRoot === true && legacy.entries.length === 0);
  ok(Object.keys(FIXTURE_FILES).length > 0);
  ok(legacy.state === "absent" && legacy.absent.length === 0, "a missing state folder is absent and lists nothing it lacks");

  // Absent is not empty: a folder that exists with nothing in it, a file with no bytes, and a
  // location that was never written read differently.
  const gap = join(tmp, "gap", ".dodd");
  mkdirSync(join(gap, "decisions"), { recursive: true });
  mkdirSync(join(gap, "knowledge-updates"), { recursive: true });
  mkdirSync(join(gap, "approvals", "inner"), { recursive: true });
  mkdirSync(join(gap, "tasks"), { recursive: true });
  writeFileSync(join(gap, "tasks", "next-id"), "1");
  writeFileSync(join(gap, "migrations.json"), "");
  writeFileSync(join(gap, "knowledge-updates", "a.lock"), "x");
  const g = inventoryState(gap);
  const gby = Object.fromEntries(g.entries.map((e) => [e.path, e]));
  ok(g.state === "present", "a state folder with entries is present");
  ok(gby["decisions"].state === "empty" && gby["approvals"].state === "empty", "an existing folder with no files is empty, even with an empty subfolder");
  ok(gby["tasks"].state === "present" && gby["migrations.json"].state === "empty", "a folder with a file is present; a zero-byte file is empty");
  ok(JSON.stringify(g.absent) === JSON.stringify(["jobs", "lessons"]), "only the locations every install writes are listed as absent; an empty one, and a planned or optional one, are not");
  ok(!g.absent.includes("remote/tunnel-token") && g.absent.every((name) => !name.includes("/")), "absent lists top-level names only");
  const quiet = join(tmp, "quiet", ".dodd");
  mkdirSync(join(quiet, "decisions"), { recursive: true });
  mkdirSync(join(quiet, "approvals", "inner"), { recursive: true });
  ok(inventoryState(quiet).state === "empty", "a state folder holding only empty entries is empty, not present");
  const none = join(tmp, "none", ".dodd");
  mkdirSync(none, { recursive: true });
  const bare = inventoryState(none);
  ok(bare.present && bare.state === "empty" && bare.entries.length === 0 && bare.absent.includes("decisions"), "an existing state folder with nothing in it is empty, and lacks every expected location");
  ok(folderState(join(gap, "decisions")) === "empty" && folderState(join(gap, "nothing-here")) === "absent" && folderState(join(gap, "tasks")) === "present", "folderState reads all three");
  ok(folderState(join(gap, "knowledge-updates"), (name) => name.endsWith(".json")) === "empty", "a queue with only its lock file is empty");
  ok(fileState(join(gap, "migrations.json")) === "empty" && fileState(join(gap, "tasks", "next-id")) === "present" && fileState(join(gap, "nothing")) === "absent", "files count by bytes");
  ok(folderState(join(gap, "migrations.json")) === "invalid" && fileState(join(gap, "decisions")) === "invalid", "a file where a folder belongs, and a folder where a file belongs, are invalid, not empty");
  writeFileSync(join(gap, "jobs"), "a file where the folder belongs");
  const wrong = inventoryState(gap);
  ok(wrong.entries.find((e) => e.path === "jobs").state === "invalid" && !wrong.absent.includes("jobs"), "the inventory marks it invalid and does not call it never written");

  // A folder with more files than the inventory counts is never reported empty, and does not starve the next one.
  const big = join(tmp, "big", ".dodd");
  mkdirSync(join(big, "sessions", "many"), { recursive: true });
  for (let i = 0; i < 5100; i++) writeFileSync(join(big, "sessions", "many", `f${i}`), "");
  mkdirSync(join(big, "tasks"), { recursive: true });
  writeFileSync(join(big, "tasks", "next-id"), "1");
  const bigInv = inventoryState(big);
  const bigBy = Object.fromEntries(bigInv.entries.map((e) => [e.path, e]));
  ok(bigBy.sessions.truncated === true && bigBy.sessions.state === "present", "a truncated count is present, never empty");
  ok(bigBy.tasks.state === "present" && bigBy.tasks.files === 1 && bigInv.truncated === true, "a later folder is still measured, and the report says it was truncated");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`state-layout selftest: ${n} checks passed`);
