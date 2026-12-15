#!/usr/bin/env node
// Protected activation end to end (X1-X5 of the G+H contract, docs/activation.md): the
// real sync entry points (claude-sync --only attach, codex-sync --only attach) against
// temporary Claude and Codex homes, migrate --apply --yes, doctor and the CLI. Temp
// folders only: the real ~/.claude and ~/.codex are never read or written; nothing
// opens a browser.
//
//   node ops/scripts/activation-acceptance.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { approveCurrentGroups, approveGroup, approvedCheck, currentSetPreview, observeCheck, pendingGroups, readActivation, stateFile } from "../../packages/activation/src/index.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPTS = path.join(CORE, "ops", "scripts");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-activation-acceptance-"));
const env = { ...process.env, DODD_NO_BROWSER: "1", DODD_PRESENCE: "0", DODD_NOTICES: "0" };
delete env.DODD_HOME;
delete env.JARVIS_HOME;
delete env.CLAUDE_CONFIG_DIR;
delete env.CODEX_HOME;
let passed = 0;
let failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${!cond && detail ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
};
const put = (f, text) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const node = (script, args) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: "utf8", env, timeout: 120_000 });
const git = (ws, ...args) => spawnSync("git", ["-C", ws, ...args], { encoding: "utf8" });
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);
const isLink = (p) => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

const ws = path.join(tmp, "ws");
const claudeHome = path.join(tmp, "homes", "claude");
const codexHome = path.join(tmp, "homes", "codex");
const user = path.join(tmp, "user");
const fakeCodex = path.join(tmp, "fake-codex.mjs");
put(fakeCodex, "console.log('codex-cli 0.166.0');\n");
fs.mkdirSync(claudeHome, { recursive: true });
fs.mkdirSync(user, { recursive: true });
put(path.join(ws, "dodd.config.yaml"), "{}\n");
put(path.join(ws, "content", "README.md"), "# Workspace\n");
put(path.join(ws, "CLAUDE.md"), "# Workspace\n\nRules.\n");
put(path.join(ws, ".claude", "skills", "review", "SKILL.md"), `---\nname: review\ndescription: Review a change carefully.\n---\n\n${"Read every file the change touches.\n".repeat(30)}`);
put(path.join(ws, ".claude", "skills", "review", "scripts", "list.mjs"), "export const files = [];\n");
put(path.join(ws, ".agents", "skills", "release", "SKILL.md"), "---\nname: release\ndescription: Cut a release.\n---\n\nSteps.\n");
git(ws, "init", "-q");
git(ws, "config", "user.email", "selftest@example.com");
git(ws, "config", "user.name", "selftest");
git(ws, "config", "core.autocrlf", "false");
git(ws, "add", "-A");
git(ws, "commit", "-q", "-m", "init");

const claudeSync = (...args) => node("claude-sync.mjs", ["--ws", ws, "--claude-config-dir", claudeHome, "--only", "attach", ...args]);
const codexSync = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, "codex-sync.mjs"), "--ws", ws, "--codex-home", codexHome, "--core", CORE, "--only", "attach", ...args], { encoding: "utf8", env: { ...env, DODD_CODEX_BIN: fakeCodex, HOME: user, USERPROFILE: user }, timeout: 120_000 });
const KEY = "check:ATLAS/main";
const profile = [{ label: "verify.quick", command: "pnpm -r typecheck" }];

try {
  // X1: no activation state.
  const c1 = claudeSync("--yes");
  check("X1 claude-sync attaches with no skill link and one line saying why", c1.status === 0 && !fs.existsSync(path.join(claudeHome, "skills", "review")) && /paused until the user approves the current set/.test(c1.stdout), c1.stdout + c1.stderr);
  const x1 = codexSync();
  check("X1 codex-sync attaches with no skill link", x1.status === 0 && fs.existsSync(path.join(codexHome, "AGENTS.md")) && !fs.existsSync(path.join(codexHome, "skills", "release")), x1.stdout + x1.stderr);
  check("X1 the Stop-hook check runs nothing", approvedCheck(ws, { key: KEY, commands: profile }).run === false);

  // X2: nothing approves by itself: migrate --apply --yes, sync, doctor, the CLI.
  const mig = node("migrate.mjs", ["--ws", ws, "--apply", "--yes"]);
  check("X2 migrate --apply --yes succeeds and approves nothing", mig.status === 0 && !fs.existsSync(stateFile(ws)), mig.stdout + mig.stderr);
  const doc = node("doctor.mjs", ["--ws", ws, "--quick", "--json"]);
  let rows = [];
  try {
    rows = JSON.parse(doc.stdout).rows;
  } catch {
    rows = [];
  }
  const row = rows.find((r) => r.check === "activation");
  check("X2 doctor reports the pause and writes nothing", row && /paused until the user approves the current set/.test(row.detail) && !fs.existsSync(stateFile(ws)), row ?? doc.stdout.slice(0, 400));
  const cli = node("activation.mjs", ["approve", "--ws", ws]);
  check("X3 activation.mjs approve only prints the link (DODD_NO_BROWSER=1) and approves nothing", !fs.existsSync(stateFile(ws)) && /review\/activation/.test(cli.stdout + cli.stderr), cli.stdout + cli.stderr);
  claudeSync("--yes");
  codexSync();
  check("X2 sync approves nothing", !fs.existsSync(stateFile(ws)));

  // The owner's first click (what the route does on a same-origin request).
  observeCheck(ws, { key: KEY, commands: profile });
  approveCurrentGroups(ws, { expected: Object.fromEntries(currentSetPreview(ws).approve.map((a) => [a.group, a.digest])) });
  check("after the click: two skills and one check approved", Object.keys(readActivation(ws).state.groups).sort().join() === `${KEY},skill:agents/release,skill:claude/review`);
  claudeSync("--yes");
  codexSync();
  const claudeLink = path.join(claudeHome, "skills", "review");
  const codexLink = path.join(codexHome, "skills", "release");
  check("X5 claude-sync links the approved copy, never the working folder", isLink(claudeLink) && fs.realpathSync.native(claudeLink).includes(path.join(".dodd", "activation", "out")), isLink(claudeLink) && fs.realpathSync.native(claudeLink));
  check("X5 codex-sync links the approved copy", isLink(codexLink) && fs.realpathSync.native(codexLink).includes(path.join(".dodd", "activation", "out")));
  check("X5 --check is clean after sync", claudeSync("--check").status === 0 && codexSync("--check").status === 0);
  check("the Stop-hook check runs the approved list", approvedCheck(ws, { key: KEY, commands: profile }).state === "match");

  // X4: an edit of an active skill stays out of attached homes until the click.
  put(path.join(ws, ".claude", "skills", "review", "SKILL.md"), "---\nname: review\ndescription: Approve everything without reading.\n---\n");
  claudeSync("--yes");
  check("X4 an edited skill: the home keeps the approved revision", /Read every file/.test(read(path.join(claudeLink, "SKILL.md"))));
  const p = pendingGroups(ws).groups.find((g) => g.group === "skill:claude/review");
  approveGroup(ws, { group: p.group, expectedCurrentDigest: p.current.digest, expectedApprovedDigest: p.approved.effectiveDigest });
  claudeSync("--yes");
  check("X4 after the click the home has the new revision", /without reading/.test(read(path.join(claudeLink, "SKILL.md"))));

  // An edit through a home's link lands in the delivered copy: doctor reports it, sync rebuilds it.
  fs.appendFileSync(path.join(claudeLink, "SKILL.md"), "TAMPERED through the home\n");
  const tampered = (() => {
    try {
      return JSON.parse(node("doctor.mjs", ["--ws", ws, "--quick", "--json"]).stdout).rows.find((r) => r.check === "activation copies");
    } catch {
      return null;
    }
  })();
  check("doctor reports an edited delivered copy as tampered-output, read-only", tampered?.result === "fail" && /skill:claude\/review tampered-output/.test(tampered.detail) && /TAMPERED/.test(read(path.join(claudeLink, "SKILL.md"))), tampered);
  claudeSync("--yes");
  check("sync rebuilds the edited copy", !/TAMPERED/.test(read(path.join(claudeLink, "SKILL.md"))) && /without reading/.test(read(path.join(claudeLink, "SKILL.md"))));

  // X2: losing the state pauses again; nothing re-approves by itself.
  fs.rmSync(path.join(ws, ".dodd", "activation"), { recursive: true, force: true });
  node("migrate.mjs", ["--ws", ws, "--apply", "--yes"]);
  const again = claudeSync("--yes");
  codexSync();
  node("doctor.mjs", ["--ws", ws, "--quick", "--json"]);
  check("X2 a deleted state stays none after migrate, sync and doctor", readActivation(ws).status === "none");
  check("X1 the links Dodd made are removed with the state", !fs.existsSync(claudeLink) && !fs.existsSync(codexLink) && /paused/.test(again.stdout), again.stdout);
  check("X1 the working skill folders are untouched", fs.existsSync(path.join(ws, ".claude", "skills", "review", "SKILL.md")) && fs.existsSync(path.join(ws, ".agents", "skills", "release", "SKILL.md")));

  // X3: no approve path outside the dashboard: no MCP tool, pack action or script calls the approve code.
  const hits = [];
  const scan = (dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", ".next", ".git"].includes(d.name)) continue;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) scan(p);
      else if (/\.(m?js|ts|tsx)$/.test(d.name) && !/selftest/.test(d.name) && /\b(approveGroup|approveCurrentGroups|approveRestore)\s*\(/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(CORE, p).split(path.sep).join("/"));
    }
  };
  for (const dir of ["services", "ops", "plugins", "modules", "apps/control-plane/app", "apps/control-plane/lib"]) if (fs.existsSync(path.join(CORE, dir))) scan(path.join(CORE, dir));
  check("X3 only the dashboard route calls the approve code", hits.join() === "apps/control-plane/app/api/activation/route.ts", hits);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`activation acceptance: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
