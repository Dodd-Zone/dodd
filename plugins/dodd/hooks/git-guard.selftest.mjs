// Selftest for the git guard: node plugins/dodd/hooks/git-guard.selftest.mjs
// Part 1 runs the hook as Claude Code does (JSON on stdin) against a throwaway layout
// on the real file system. Part 2 runs Windows-style commands through decide() with an
// injected file system, so they also run on a Linux CI runner.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { decide, findGitInvocations, isMutating, outwardDecision, outwardTexts, pathFlavor, protectedBranches, protectedCheckouts, pushReleaseTags, pushTargets, repoOfUrl, tokenize } from "./git-guard-lib.mjs";
import { combinePreToolUse } from "./lessons-hook.mjs";
import { runAgyHook } from "./agy-hook.mjs";
import { runCodexHook } from "./codex-hook.mjs";
import { createBaseline } from "../../../packages/lessons/src/activation.mjs";
import { KEY_SAMPLES } from "../../../packages/core-lib/src/fixtures/key-samples.mjs";
import { selftestEnv } from "../../../packages/core-lib/src/test-env.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "git-guard.mjs");
const COMBINED_HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "lessons-hook.mjs");

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail})` : ""}`);
}

// ---------------------------------------------------------------------------
// Part 1: the hook process on a real layout
// ---------------------------------------------------------------------------

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-git-guard-")));
// Neither the caller's DODD_* switches nor the user's git config (aliases, url rewrites) may change a result.
fs.writeFileSync(path.join(tmp, "gitconfig"), "");
Object.assign(process.env, { GIT_CONFIG_GLOBAL: path.join(tmp, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
const mk = (...p) => {
  const d = path.join(tmp, ...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const ws = mk("org", "dodd");
mk("org", "dodd", "content");
fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
mk("org", "dodd", ".git");
const core = mk("org", "dodd-core");
mk("org", "dodd-core", ".git");
mk("org", "dodd-core", "apps");
const pack = mk("org", "packages", "dodd-acme");
mk("org", "packages", "dodd-acme", ".git");
const depsight = mk("repos", "DepSight");
mk("repos", "DepSight", ".git");
mk("repos", "DepSight", "src");
const nested = mk("repos", "DepSight", ".claude", "worktrees", "x");
fs.writeFileSync(path.join(nested, ".git"), "gitdir: ../../../.git/worktrees/x\n");
const wt = mk("wt", "DepSight", "fix-a");
fs.writeFileSync(path.join(wt, ".git"), "gitdir: x\n");
const spaced = mk("repos", "My Repo");
mk("repos", "My Repo", ".git");
const missing = path.join(tmp, "repos", "does-not-exist");
const newBase = mk("repos", "unified-project");
mk("repos", "unified-project", ".git");
const projectDir = mk("org", "dodd", "content", "projects", "unified-project");
fs.writeFileSync(path.join(projectDir, "project.yaml"), `project: TEST\nrepos:\n  - name: unified\n    base: ${JSON.stringify(newBase)}\n    protected: []\n`);

const profilesDir = mk("org", "dodd", "profiles");
fs.writeFileSync(
  path.join(profilesDir, "DEPSIGHT.yaml"),
  `repos:\n  - name: depsight\n    base: ${JSON.stringify(depsight)}\n    protected: []\n`,
);
fs.writeFileSync(
  path.join(profilesDir, "DODD.yaml"),
  `repos:\n  - name: workspace\n    base: ${JSON.stringify(ws)}\n    landing: ff-main\n  - name: workspace-again\n    base: ${JSON.stringify(ws)}\n`,
);
fs.writeFileSync(path.join(profilesDir, "BROKEN.yaml"), "repos: [ {\n");

function run(command, { cwd = ws, tool = "Bash", env = {}, raw } = {}) {
  const input = raw ?? JSON.stringify({ session_id: "s", hook_event_name: "PreToolUse", cwd, tool_name: tool, tool_input: { command } });
  const r = spawnSync(process.execPath, [HOOK], {
    input,
    encoding: "utf8",
    env: selftestEnv(process.env, { DODD_HOME: ws, ...env }),
    timeout: 15000,
  });
  let out = null;
  try {
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    out = { unparsed: r.stdout };
  }
  return { status: r.status, out, stdout: r.stdout, stderr: r.stderr };
}
const denied = (r) => r.out?.hookSpecificOutput?.permissionDecision === "deny";
check("new project configuration protects its base checkout", denied(run("git commit -m x", { cwd: newBase })));
const allowed = (r) => r.status === 0 && r.stdout === "";

// The real incident: a failed cd left the shell in DepSight's main checkout.
let r = run(`cd ${JSON.stringify(missing)}; git switch feat/audit`, { cwd: depsight });
check("incident: failed cd; git switch in a base clone is denied", denied(r), r.stdout);
check("deny envelope is the PreToolUse shape", r.out?.hookSpecificOutput?.hookEventName === "PreToolUse" && /worktree add/.test(r.out?.hookSpecificOutput?.permissionDecisionReason ?? "") && /wt create/.test(r.out?.hookSpecificOutput?.permissionDecisionReason ?? ""), r.stdout);
check("incident: persisted cwd in the base clone, bare git merge is denied", denied(run("git merge origin/feat/x", { cwd: depsight })));
check("incident: failed cd, newline, git merge is denied", denied(run(`cd ${JSON.stringify(missing)}\ngit merge feat/x`, { cwd: depsight })));
check("failed cd && git switch is allowed (the chain stops)", allowed(run(`cd ${JSON.stringify(missing)} && git switch feat/audit`, { cwd: depsight })));
check("failed cd || git commit runs in the old dir and is denied", denied(run(`cd ${JSON.stringify(missing)} || git commit -m x`, { cwd: depsight })));
check("subfolder of a base clone is denied", denied(run("git commit -m x", { cwd: path.join(depsight, "src") })));

// Base vs protected: a base clone may go back to main, detach to try a ref, and fast-forward.
for (const c of ["switch main", "switch master", "switch -q main", "checkout main", "checkout master", "switch --detach origin/feat/x", "switch -d abc123", "pull --ff-only", "pull --ff-only origin main"]) {
  check(`base clone allows: git ${c}`, allowed(run(`git ${c}`, { cwd: depsight })));
}
for (const c of ["switch feat/x", "switch -c feat/x", "checkout feat/x", "checkout main -- a.txt", "checkout -b feat/x", "pull", "pull --rebase", "pull --ff-only --rebase", "commit -m x", "push origin main", "tag v1"]) {
  check(`base clone denies: git ${c}`, denied(run(`git ${c}`, { cwd: depsight })));
}
const baseMsg = run("git commit -m 'Release 1.0.0'", { cwd: depsight }).out?.hookSpecificOutput?.permissionDecisionReason ?? "";
check("base clone deny message names the release script", /release\.mjs/.test(baseMsg) && /pull --ff-only/.test(baseMsg), baseMsg);
const protMsg = run(`git -C ${JSON.stringify(core)} commit -m x`).out?.hookSpecificOutput?.permissionDecisionReason ?? "";
check("protected deny message does not offer the base allowances", protMsg !== "" && !/pull --ff-only/.test(protMsg), protMsg);
check("protected path that is also a base: protected wins", denied(run("git switch main", { cwd: depsight, env: { DODD_PROTECTED_PATHS: depsight } })));

// The workspace commits to main by rule, even when a profile lists it as a base.
check("workspace: git commit allowed", allowed(run("git commit -m x", { cwd: ws })));
check("workspace: git push allowed", allowed(run("git add content && git commit -m x && git push", { cwd: ws })));

// Prod core and pack, built in.
check("prod core via git -C relative is denied", denied(run("git -C ../dodd-core commit -m x", { cwd: ws })));
check("prod core via cd && git pull is denied", denied(run(`cd ${JSON.stringify(core)} && git pull`, { cwd: ws })));
check("prod core subfolder via cd is denied", denied(run(`cd ${JSON.stringify(path.join(core, "apps"))} && git checkout -- file.ts`)));
check("prod pack via git -C is denied", denied(run(`git -C ${JSON.stringify(pack)} push origin main`)));
check("dodd is not a prefix of dodd-core: workspace still allowed after", allowed(run(`git -C ${JSON.stringify(ws)} commit -m x`, { cwd: core })));

// Read-only git is allowed everywhere.
for (const c of ["status", "tag", "tag --list", "log --oneline -5", "diff HEAD~1", "show HEAD", "fetch origin", "worktree add ../x -b feat/x origin/main", "worktree list", "worktree prune", "branch", "branch -a", "branch --show-current", "branch --list feat/*", "rev-parse HEAD", "remote -v", "config --get user.name", "blame README.md", "grep foo"]) {
  check(`read-only: git ${c} in prod core is allowed`, allowed(run(`git -C ${JSON.stringify(core)} ${c}`)));
}
// The deny list.
for (const c of ["switch main", "checkout main", "checkout -- a.txt", "merge x", "rebase origin/main", "reset --hard", "reset HEAD~1", "commit -m x", "push", "pull --ff-only", "cherry-pick abc", "revert abc", "stash", "stash list", "clean -fd", "branch -D x", "branch -d x", "branch -m a b", "branch newname", "tag v1.0.0", "tag -d v1.0.0", "am x.patch", "apply x.patch", "restore a.txt"]) {
  check(`deny: git ${c} in prod core`, denied(run(`git -C ${JSON.stringify(core)} ${c}`)));
}

// What writes the files, the index, HEAD or a ref in another way, in a protected checkout and in a base clone; its reading forms are free.
for (const c of ["add .", "add -A", "stage a.txt", "add -- -n", "add -- -h", "symbolic-ref -qd refs/heads/x", "symbolic-ref --del refs/heads/x", "symbolic-ref HEAD>x refs/heads/y", 'symbolic-ref -m "to x ->" HEAD refs/heads/x', "submodule 2>x update", "notes prune", "rm a.txt", "rm -r --cached apps", "mv a.txt b.txt", "update-ref refs/heads/x HEAD", "update-ref -d refs/heads/x", "checkout-index -a -f", "submodule update --init", "submodule --quiet update", "submodule add ../x x", "submodule deinit -f x", "read-tree -um HEAD~1", "update-index --assume-unchanged a.txt", "symbolic-ref HEAD refs/heads/x", "symbolic-ref -m why HEAD refs/heads/x", "symbolic-ref -d HEAD", "symbolic-ref HEAD refs/heads/x 2>/dev/null", "bisect start", "notes add -m x", "notes --ref list add -m x", "notes add -m -h", "bisect run grep -h x a.txt", "replace HEAD HEAD~1", "sparse-checkout set apps", "merge-file a.txt b.txt c.txt", "filter-branch -f HEAD", "fast-import", "quiltimport", "mergetool", "merge-index git-merge-one-file -a", "refs migrate --ref-format=reftable", "replay --onto main x..y"]) {
  const r = decide({ tool_name: "Bash", cwd: core, tool_input: { command: `git ${c}` } }, { home: ws });
  check(`deny: git ${c} in prod core and in a base clone`, r?.decision === "deny" && r.reason.startsWith(`Dodd git guard: \`git ${c.split(" ")[0]}\` would run in a protected checkout`) && decide({ tool_name: "Bash", cwd: depsight, tool_input: { command: `git ${c}` } }, { home: ws })?.decision === "deny", r?.reason);
  check(`the workspace and a worktree may: git ${c}`, [ws, wt].every((dir) => decide({ tool_name: "Bash", cwd: dir, tool_input: { command: `git ${c}` } }, { home: ws }) === null));
}
for (const c of ["add --dry-run .", "add -nv .", "add . -n>x", "submodule status>out.txt", "submodule status>$null", "bisect log>run.log", "symbolic-ref HEAD> head.txt", "notes prune -n", "merge-file -qp a b c", "rm --dry-run -r apps", "rm -rn apps", "mv -n a.txt b.txt", "submodule", "submodule status --recursive", "submodule --quiet status", "submodule summary", "ls-files", "read-tree -n HEAD", "update-index -q --refresh", "symbolic-ref --short HEAD", "symbolic-ref -q HEAD", "symbolic-ref --short HEAD 2>/dev/null", "symbolic-ref HEAD > head.txt 2>&1", "submodule 2>&1", "notes 2> /dev/null", "replace 2>&1", "update-index -q --refresh 2>&1", "bisect log", "notes", "notes --ref x show HEAD", "replace", "replace -l", "replace --format=long", "sparse-checkout list", "merge-file -p a.txt b.txt c.txt", "refs verify", "replay --ref-action=print --onto main x..y", "rm -h", "add --help", "submodule update --help", "update-ref -h", "checkout-index -h", "mergetool -h", "mergetool --tool-help", "update-index --show-index-version"]) {
  check(`read-only: git ${c} is allowed`, [core, depsight].every((dir) => decide({ tool_name: "Bash", cwd: dir, tool_input: { command: `git ${c}` } }, { home: ws }) === null));
}
for (const c of ["add .", "rm a.txt", "mv a.txt b.txt", "update-ref refs/heads/x HEAD", "checkout-index -a -f", "submodule update --init"]) {
  check(`hook: git ${c} in prod core is denied, with the message of the others`, run(`git -C ${JSON.stringify(core)} ${c}`).out?.hookSpecificOutput?.permissionDecisionReason === protMsg.replace("`git commit`", `\`git ${c.split(" ")[0]}\``));
}
check("read-only: git submodule status in a PowerShell block is allowed", decide({ tool_name: "PowerShell", cwd: core, tool_input: { command: "1 | % {git submodule status}" } }, { home: ws }) === null);
check("hook: git submodule status and git rm --dry-run in prod core are allowed", allowed(run(`git -C ${JSON.stringify(core)} submodule status && git -C ${JSON.stringify(core)} rm --dry-run a.txt`)));

// Nested and external worktrees are their own checkouts.
check("linked worktree nested under a base clone is allowed", allowed(run("git commit -m x && git push -u origin HEAD", { cwd: nested })));
check("external worktree via absolute git -C is allowed", allowed(run(`git -C ${JSON.stringify(wt)} commit -m x`, { cwd: depsight })));

// Shell shapes.
check("bash -c with cd && git commit is denied", denied(run(`bash -c "cd ${core.replace(/\\/g, "/")} && git commit -m x"`)));
check("pushd; git rebase; popd is denied", denied(run(`pushd ${JSON.stringify(core)}; git rebase main; popd`)));
check("popd returns to the workspace", allowed(run(`pushd ${JSON.stringify(core)}; git status; popd; git commit -m x`)));
check("subshell (cd core && git commit) is denied", denied(run(`(cd ${JSON.stringify(core)} && git commit -m x); git status`)));
check("subshell does not leak its cd", allowed(run(`(cd ${JSON.stringify(core)} && git status); git commit -m x`)));
check("PowerShell Set-Location -Path; git reset is denied", denied(run(`Set-Location -Path ${JSON.stringify(core)}; git reset --hard`, { tool: "PowerShell" })));
check("PowerShell & git.exe -C push is denied", denied(run(`& "git.exe" -C ${JSON.stringify(core)} push`, { tool: "PowerShell" })));
check("env prefix and -c option are skipped", denied(run(`GIT_TRACE=1 git -c core.pager=cat -C ${JSON.stringify(core)} commit -m x`)));
check("--work-tree points at prod core: denied", denied(run(`git --work-tree=${JSON.stringify(core)} --git-dir=${JSON.stringify(path.join(core, ".git"))} commit -m x`)));
check("quoted git message mentioning commit is not a second git", allowed(run(`echo "git commit -m x"`, { cwd: core })));

// Other protected sources.
check("DODD_PROTECTED_PATHS protects a quoted path with spaces", denied(run(`cd "${spaced}" && git commit -m x`, { env: { DODD_PROTECTED_PATHS: `${tmp}/nothing;${spaced}` } })));
check("without DODD_PROTECTED_PATHS that path is allowed", allowed(run(`cd "${spaced}" && git commit -m x`)));
check("DODD_GIT_GUARD=0 turns the guard off", allowed(run("git merge x", { cwd: depsight, env: { DODD_GIT_GUARD: "0" } })));

// Fail open and stay quiet.
check("non-git command: no output", allowed(run("ls -la", { cwd: core })));
check("Grep tool: no output", allowed(run("git commit", { cwd: core, tool: "Grep" })));
check("garbage stdin: exit 0, no output", allowed(run("", { raw: "{not json git" })));
// Commit messages with their own quotes must not make the guard give up.
const C = JSON.stringify(core);
check("unclosed quote in a message: still denied", denied(run(`git -C ${C} commit -m "unbalanced`)));
check("escaped inner quotes in -m: denied", denied(run(`git -C ${C} commit -m "fix \\"x\\" now"`)));
check("heredoc message with a double quote in the body: denied", denied(run(`git -C ${C} commit -m "$(cat <<'EOF'\nSay "hi" here\nEOF\n)"`)));
check("-F - heredoc with an apostrophe in the body: denied", denied(run(`git -C ${C} commit -F - <<EOF\nDon't stop\nEOF`)));
check("heredoc body lines are not commands", allowed(run(`cat > notes.txt <<'EOF'\ngit -C ${core} push\nEOF\ngit status`)));
check("PowerShell here-string then git commit: denied", denied(run(`$m = @'\nIt's "quoted"\n'@\ngit -C ${C} commit -m $m`, { tool: "PowerShell" })));
check("heredoc then a second git in the same command is still read", denied(run(`cat <<EOF > a.txt\nx\nEOF\ngit -C ${C} push`)));

// Profiles folder missing: built-ins still apply, DepSight no longer does.
fs.renameSync(profilesDir, `${profilesDir}.off`);
check("no profiles folder: base clone allowed", allowed(run("git merge x", { cwd: depsight })));
check("no profiles folder: prod core still denied", denied(run("git commit -m x", { cwd: core })));
fs.renameSync(`${profilesDir}.off`, profilesDir);

// No workspace at all: only DODD_PROTECTED_PATHS.
const noWs = run("git commit -m x", { cwd: core, env: { DODD_HOME: path.join(tmp, "nowhere") } });
check("no workspace: prod core not known, allowed", allowed(noWs), noWs.stdout + noWs.stderr);

// ---------------------------------------------------------------------------
// Part 2: Windows paths, through decide() with an injected file system
// ---------------------------------------------------------------------------

const W = { home: "C:\\work\\dodd" };
const dirs = new Set(["c:\\work\\dodd", "c:\\work\\dodd-core", "c:\\work\\dodd-core\\apps", "c:\\work\\packages\\dodd-acme", "c:\\work\\depsight", "c:\\work\\tools"]);
const exists = (p) => dirs.has(pathFlavor(true).key(p));
const wdecide = (command, cwd = W.home, env = {}, tool = "Bash") =>
  decide({ tool_name: tool, cwd, tool_input: { command } }, { home: W.home, env: { DODD_PROTECTED_PATHS: "", ...env }, win: true, exists, realpath: () => { throw new Error("no"); }, readDir: (d) => (/[\\/]packages$/i.test(d) ? ["dodd-acme"] : []), homeDir: "C:\\home\\u" });

check("win: git-bash /c/ path cd && commit is denied", wdecide("cd /c/work/dodd-core && git commit -m x")?.decision === "deny");
check("win: backslash git -C push is denied", wdecide('git -C "C:\\work\\packages\\dodd-acme" push')?.decision === "deny");
check("win: case-insensitive match", wdecide("git -C c:/WORK/Dodd-Core merge x")?.decision === "deny");
check("win: Set-Location; git switch is denied", wdecide("Set-Location C:\\work\\dodd-core; git switch x", W.home, {}, "PowerShell")?.decision === "deny");
check("win: Set-Location -LiteralPath forward slashes", wdecide("Set-Location -LiteralPath 'C:/work/dodd-core/apps'; git stash", W.home, {}, "PowerShell")?.decision === "deny");
{
  const all = (name, want, commands) => {
    const wrong = commands.filter((c) => (wdecide(c, "C:\\work\\dodd-core")?.decision === "deny") !== want);
    check(name, wrong.length === 0, wrong.join(" || "));
  };
  const scripts = ["powershell -NoProfile -ExecutionPolicy Bypass -File", "powershell /f", "pwsh -NoProfile", "pwsh -wd . -File", "powershell $OPTS -File", "powershell `opts` -File", "pwsh -NoProfile $env:TOOLS/y.ps1 -File"];
  const texts = ["wait; git push", "git reset|git clean", "usage (git merge stage)", "a && git stash"];
  all("win: the arguments of a PowerShell script are no git commands", false, scripts.flatMap((p) => texts.map((t) => `${p} ./x.ps1 -Note "${t}"`)));
  const known = ["", "/NoProfile", "/nologo /noprofile", "-if Text", "-ep Bypass", "-w Hidden", "\u2013nop"];
  const options = [...known.flatMap((o) => [`${o} -c`, `${o} -command`, `${o} /c`, o]), ...["-ea x", "-wd .", "-other", "$OPTS", "2>/dev/null"].flatMap((o) => [`${o} -c`, `${o} -command`])];
  all("win: git behind PowerShell's options is judged, with -Command and without", true, options.map((o) => `powershell ${o} "git -C C:/work/dodd-core push"`));
  all("win: PowerShell without -File runs its words", true, ['powershell ./x.ps1 -Note "wait; git push"', "powershell -ep Bypass git push"]);
}
check("win: workspace commit allowed", wdecide("git -C C:/work/dodd commit -m x") === null);
check("win: relative ..\\dodd-core from the workspace is denied", wdecide("cd ..\\dodd-core; git push")?.decision === "deny");
check("win: incident with DODD_PROTECTED_PATHS", wdecide("cd C:/work/nope/x; git merge main", "C:\\work\\depsight", { DODD_PROTECTED_PATHS: "C:/work/depsight" })?.decision === "deny");
check("win: $env: variable expands in Set-Location", wdecide("Set-Location $env:CORE; git commit -m x", W.home, { CORE: "C:\\work\\dodd-core" }, "PowerShell")?.decision === "deny");
check("win: unknown variable makes the dir unknown, allowed", wdecide("cd $NOPE && git commit -m x") === null);
check("win: /mnt/c path", wdecide("git -C /mnt/c/work/dodd-core reset --hard")?.decision === "deny");
for (const c of ["! git -C C:/work/dodd-core reset --hard", "timeout 60s git -C C:/work/dodd-core reset --hard", "xargs -n 1 git -C C:/work/dodd-core branch -D", "xargs -I {} git -C C:/work/dodd-core branch -D {}", "cmd /c git -C C:/work/dodd-core reset --hard", 'cmd //c "cd /d C:\\work\\dodd-core && git reset --hard"', "bash -lc 'git -C C:/work/dodd-core reset --hard'", "cd /d C:/work/dodd-core && git merge x", "cd C:/work/dodd-core/ap* && git merge x"]) {
  check(`win: another spelling is denied: ${c}`, wdecide(c)?.decision === "deny");
}
for (const c of ["cd C:/work/tools/none*; git reset --hard", "cd C:/work/tools/none* || git reset --hard", "cd C:/work/tools/none* && ls; git reset --hard", "cd /d C:/work/tools; git reset --hard", "timeout 5 cd C:/work/tools; git reset --hard", "bash -norc -c 'git reset --hard'"]) {
  check(`win: git stays where it was: ${c}`, wdecide(c, "C:\\work\\dodd-core")?.decision === "deny");
}
check("win: curly quotes count in PowerShell", wdecide("cd \u201cC:\\work\\dodd-core\u201d; git merge x", W.home, {}, "PowerShell")?.decision === "deny");
for (const c of ["timeout 60 git -C C:/work/dodd-core status", "cmd /c git -C C:/work/dodd-core log", "cd C:/work/to* && git commit -m x", 'cd C:/work/dodd-core; cd "$(ls -d */ | head -1)"; git commit -m x', "cd /d C:/work/tools && git commit -m x", "bash -e script.sh 'git -C C:/work/dodd-core reset'"]) {
  check(`win: still allowed: ${c}`, wdecide(c) === null);
}
{
  const readDir = (d) => (/^C:[\\/]work[\\/]?$/i.test(d) ? ["dodd", "dodd-core", "tools"] : /worktrees[\\/]?$/.test(d) ? ["fix-a"] : []);
  const at = (command) => decide({ tool_name: "Bash", cwd: W.home, tool_input: { command } }, { home: W.home, env: { DODD_PROTECTED_PATHS: "" }, win: true, exists: (p) => exists(p) || /worktrees([\\/]fix-a([\\/]\.git)?)?[\\/]?$/.test(p), realpath: () => { throw new Error("no"); }, readDir, homeDir: "C:\\home\\u" })?.decision;
  check("win: a wildcard that stands for a protected checkout", at("cd ../dodd-c* && git merge x") === "deny" && at("cd C:/work/dodd-c*/apps && git merge x") === "deny");
  check("win: a wildcard that stands for a worktree inside one", at("cd C:/work/dodd-core/.claude/worktrees/fix* && git merge x") === undefined);
  const long = Array.from({ length: 300 }, (_, i) => `${"a".repeat(100)}${i}`);
  const started = Date.now();
  const names = decide({ tool_name: "Bash", cwd: W.home, tool_input: { command: "cd C:/work/*a*a*a*b; git -C C:/work/dodd-core merge x" } }, { home: W.home, env: { DODD_PROTECTED_PATHS: "" }, win: true, exists, realpath: () => { throw new Error("no"); }, readDir: () => long, homeDir: "C:\\home\\u" });
  check("win: a wildcard over many long names is answered at once", names?.decision === "deny" && Date.now() - started < 1000);
}
check("win: other folder allowed", wdecide("cd C:/work/tools && git commit -m x") === null);

// Unit checks on the pieces.
check("tokenize keeps Windows backslashes", tokenize("cd C:\\a\\b && git status").map((t) => t.w ?? t.op).join("|") === "cd|C:\\a\\b|&&|git|status");
check("tokenize keeps 2>&1 as a word", tokenize("git status 2>&1").length === 3);
check("findGitInvocations: -C stacks", findGitInvocations("git -C /a -C b status", { cwd: "/x", win: false, exists: () => true })[0].dir === "/a/b");
check("isMutating: branch listing vs create", !isMutating("branch", ["-vv"]) && isMutating("branch", ["new"]) && isMutating("branch", ["--set-upstream-to=origin/x"]));
check("win: a protected checkout can list tags", wdecide("git -C C:/work/dodd-core tag --list v*") === null);
check("win: a protected checkout still refuses tag creation", wdecide("git -C C:/work/dodd-core tag candidate")?.decision === "deny");
check("isMutating: bare tag command lists", !isMutating("tag", []));
check("isMutating: explicit tag list modes and display options", [
  ["-l"], ["--list", "-n5", "--sort=-version:refname"], ["--contains", "HEAD"],
  ["--points-at=HEAD"], ["--list", "--", "-f"],
].every((args) => !isMutating("tag", args)));
check("isMutating: reject tag writes and ambiguous options", [
  ["candidate"], ["-d", "candidate"], ["-f", "candidate"], ["-a", "candidate"], ["-s", "candidate"],
  ["--list", "--delete", "candidate"], ["--", "--list"], ["--format", "--list", "candidate"],
].every((args) => isMutating("tag", args)));
const prot = protectedCheckouts({ home: "/org/dodd", env: { DODD_PROTECTED_PATHS: "/a; /b ;" }, win: false, readDir: (d) => (d === "/org/packages" ? ["dodd-acme", "second-pack"] : ["X.yaml", "notes.txt"]), readFile: () => "", parseYaml: () => ({ repos: [{ base: "/org/dodd" }, { base: "/r/one", protected: "/r/prod" }, { base: "/r/ws", landing: "ff-main" }] }) });
const protPaths = prot.map((e) => e.path);
check("protectedCheckouts: built-ins (each pack in packages/), profiles, env; workspace and ff-main dropped", ["/org/dodd-core", "/org/packages/dodd-acme", "/org/packages/second-pack", "/org/versions", "/r/prod", "/r/one", "/a", "/b"].every((p) => protPaths.includes(p)) && !protPaths.includes("/org/dodd") && !protPaths.includes("/r/ws"), protPaths.join(","));
const protMissing = protectedCheckouts({ home: "/org/dodd", env: { DODD_PROTECTED_PATHS: "" }, win: false, readDir: (d) => { if (d === "/org/packages") throw new Error("ENOENT"); return []; }, readFile: () => "", parseYaml: () => ({ repos: [] }) }).map((e) => e.path);
check("protectedCheckouts: no packages folder: the core and versions are still built in, nothing throws", protMissing.includes("/org/dodd-core") && protMissing.includes("/org/versions") && !protMissing.some((x) => x.startsWith("/org/packages")), protMissing.join(","));

// ---------------------------------------------------------------------------
// Part 3: pushes to a protected branch (main of dodd-zone/dodd), from any checkout
// ---------------------------------------------------------------------------

const CORE_URL = "git@github-personal:dodd-zone/dodd.git";
/** A fake git: answers by argument string; `branch` is the current branch, `push` the @{push} answer. */
const fakeGit = ({ branch = "feat/x", push = `origin/${branch}`, urls = { origin: CORE_URL } } = {}) => (_dir, args) => {
  const k = args.join(" ");
  if (k === "symbolic-ref --quiet --short HEAD") return branch;
  if (k === "rev-parse --abbrev-ref --symbolic-full-name @{push}") return push;
  const m = /^remote get-url --push (\S+)$/.exec(k);
  if (m) return urls[m[1]] ?? null;
  return null;
};
const pdecide = (command, gq = fakeGit(), extra = {}) =>
  decide({ tool_name: "Bash", cwd: "/wt/dodd-core/feat-x", tool_input: { command } }, { home: null, env: { DODD_PROTECTED_PATHS: "" }, win: false, exists: () => true, gitQuery: gq, ...extra });
const pDenied = (c, gq, extra) => pdecide(c, gq, extra)?.decision === "deny";

check("push: `git push origin main` from a worktree is denied", pDenied("git push origin main"));
check("push: the reason names release.mjs --prepare / --finish", /--prepare/.test(pdecide("git push origin main")?.reason ?? "") && /--finish/.test(pdecide("git push origin main")?.reason ?? ""));
check("push: HEAD:main is denied", pDenied("git push origin HEAD:main"));
check("push: x:refs/heads/main is denied", pDenied("git push origin feat/x:refs/heads/main"));
check("push: +src:main (force) is denied", pDenied("git push --force origin +feat/x:main"));
check("push: deleting main (:main, --delete main) is denied", pDenied("git push origin :main") && pDenied("git push --delete origin main"));
check("push: --all and --mirror are denied", pDenied("git push --all origin") && pDenied("git push --mirror origin"));
check("push: a non-release tag is allowed", pdecide("git push origin test-tag") === null && pdecide("git push origin refs/tags/v0.22.0-rc1") === null && pdecide("git push origin v1.2") === null);
check("push (S-15): a v<X.Y.Z> tag to dodd-zone/dodd is denied in every spelling",
  ["git push origin v0.22.0", "git push origin refs/tags/v0.22.0", "git push origin HEAD:refs/tags/v0.22.0", "git push origin +feat/x:refs/tags/v0.22.0", "git push origin tag v0.22.0", "git push --tags origin", "git push origin --follow-tags", "git push --mirror origin", "git push origin main v0.22.0"].every((c) => pDenied(c)));
check("push (S-15): the reason names release.mjs --finish", /--finish/.test(pdecide("git push origin v0.22.0")?.reason ?? "") && /v0\.22\.0/.test(pdecide("git push origin v0.22.0")?.reason ?? ""));
// The release repo (docs/shipping.md, "Publishing to a release repo") is another repository: its tags and main are the publish script's to push, and the script runs git itself.
const RELEASE_REPO_GQ = fakeGit({ branch: "main", urls: { origin: "git@github-personal:acme/dodd-release.git" } });
check("push (release repo): a release tag and main of acme/dodd-release are not guarded", pdecide("git push origin v0.31.0", RELEASE_REPO_GQ) === null && pdecide("git push --atomic origin main v0.31.0", RELEASE_REPO_GQ) === null && pdecide("git push --tags origin", RELEASE_REPO_GQ) === null);
check("push (release repo): the guard still protects dodd-zone/dodd itself", pDenied("git push origin v0.31.0") && pDenied("git push origin main"));
check("publish: running publish-release.mjs is not a git push and is not blocked", pdecide("node ops/scripts/publish-release.mjs 0.31.0 --dry-run") === null && pdecide("node ops/scripts/publish-release.mjs 0.31.0") === null);
check("push (S-15): a bare `git push` with no tag is not a tag push", pdecide("git push", fakeGit({ branch: "feat/x" })) === null);
check("push (S-15): deleting a tag is not a tag push", pdecide("git push origin --delete v0.22.0") === null);
check("push (S-15): another repo's tags are allowed (workspace, packs)", pdecide("git push origin v0.22.0", fakeGit({ urls: { origin: "https://github.com/someone/pack.git" } })) === null && pdecide("git push --tags origin", fakeGit({ urls: { origin: "https://github.com/someone/pack.git" } })) === null);
check("push (S-15): a URL remote and an alias that point at dodd-zone/dodd are denied", pDenied("git push https://github.com/dodd-zone/dodd.git v0.22.0", fakeGit({ urls: {} })) && pDenied("git push upstream v0.22.0", fakeGit({ urls: { upstream: "https://github.com/dodd-zone/dodd.git" } })));
check("push (S-15): an unknown remote is allowed (fail open)", pdecide("git push nowhere v0.22.0", fakeGit({ urls: {} })) === null);
check("pushReleaseTags: forms", JSON.stringify(pushReleaseTags(["-o", "x", "origin", "v1.0.0", "refs/tags/v1.0.1", "a:refs/tags/v1.0.2", "feat/x", "tag", "v1.0.3"])) === JSON.stringify({ remote: "origin", tags: ["v1.0.0", "v1.0.1", "v1.0.2", "v1.0.3"], all: false }) && pushReleaseTags(["origin", "--tags"]).all === true);
check("push: a feature branch is allowed (with -u too)", pdecide("git push -u origin feat/x") === null && pdecide("git push origin HEAD") === null);
check("push: stage is allowed (release.mjs pushes it; feature PRs merge there)", pdecide("git push origin HEAD:stage") === null);
check("push: bare `git push` on main is denied", pDenied("git push", fakeGit({ branch: "main" })));
check("push: bare `git push` on a feature branch is allowed", pdecide("git push", fakeGit({ branch: "feat/x" })) === null);
check("push: `git push origin HEAD` on main is denied", pDenied("git push origin HEAD", fakeGit({ branch: "main" })));
check("push: another remote name that points at dodd-zone/dodd is denied", pDenied("git push github-personal main", fakeGit({ urls: { "github-personal": "https://github.com/dodd-zone/dodd.git" } })));
check("push: a URL remote is resolved without git", pDenied("git push https://github.com/Dodd-Zone/dodd.git main", fakeGit({ urls: {} })));
check("push: the workspace (another repo) pushes main freely", pdecide("git push origin main", fakeGit({ branch: "main", urls: { origin: "https://github.com/someone/dodd.git" } })) === null);
check("push: an unknown remote is allowed (fail open)", pdecide("git push nowhere main", fakeGit({ urls: {} })) === null);
check("push: cd then push is followed", pDenied("cd /wt/dodd-core/other && git push origin main"));
check("push: DODD_PROTECTED_BRANCHES adds a repo's branch",
  pdecide("git push origin main", fakeGit({ urls: { origin: "git@github.com:o/pack.git" } }), { env: { DODD_PROTECTED_BRANCHES: "o/pack:main" } })?.decision === "deny");
check("push: a profile's protectedBranches adds one (with its remote)",
  pdecide("git push origin release", fakeGit({ urls: { origin: "git@github.com:o/pack.git" } }), { home: "/org/dodd", readDir: () => ["P.yaml"], readFile: () => "", parseYaml: () => ({ repos: [{ name: "pack", remote: "O/Pack", protectedBranches: ["release"] }] }) })?.decision === "deny");
check("pushTargets: refspec forms", JSON.stringify(pushTargets(["-o", "ci.skip", "origin", "a:b", "+c", ":d", "refs/tags/v1", "refs/heads/e"], { current: "cur" })) === JSON.stringify({ remote: "origin", branches: ["b", "c", "d", "e"], all: false }));
// A canonical (version 1) manifest keeps its clone in the private machine registry; both still protect.
{
  const gone = () => { throw Object.assign(new Error("none"), { code: "ENOENT" }); };
  const files = {
    "/org/dodd/content/projects/app/project.yaml": JSON.stringify({ version: 1, key: "APP", name: "A", repos: [{ id: "main", remote: "o/app", packs: { worktrees: { protectedBranches: ["release"], landing: "pr" } } }] }),
    "/org/dodd/.dodd/machine.yaml": JSON.stringify({ version: 1, projects: { APP: { repos: { main: { base: "/r/canon", packs: { worktrees: { protected: ["/r/prod-canon"] } } } } } } }),
  };
  const canon = { home: "/org/dodd", env: {}, win: false, readDir: (d) => (d.endsWith("projects") ? ["app"] : gone()), readFile: (f) => files[f] ?? gone(), parseYaml: JSON.parse };
  const paths = protectedCheckouts(canon).map((e) => e.path);
  check("protectedCheckouts: a canonical project's bound clone and private protected list", paths.includes("/r/canon") && paths.includes("/r/prod-canon"), paths.join(","));
  check("protectedBranches: a canonical repository's portable protectedBranches with its remote", protectedBranches(canon).some((b) => b.repo === "o/app" && b.branch === "release"));
  check("protectedCheckouts: a canonical project without a machine binding adds no clone", !protectedCheckouts({ ...canon, readFile: (f) => (f.endsWith("machine.yaml") ? gone() : files[f]) }).some((e) => e.path === "/r/canon"));
  {
    const write = process.stderr.write;
    let err = "";
    process.stderr.write = (s) => ((err += s), true);
    try {
      protectedCheckouts({ ...canon, parseYaml: (t) => { if (t === files["/org/dodd/.dodd/machine.yaml"]) throw new SyntaxError("bad indent at base: /r/private-clone"); return JSON.parse(t); } });
    } finally {
      process.stderr.write = write;
    }
    check("protectedCheckouts: an unparsable machine.yaml is skipped without quoting its contents", err.includes("skipped .dodd/machine.yaml") && !err.includes("/r/private-clone"), err.trim());
  }
  // The real parser, in a process of its own, so that all output is seen.
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-guard-quiet-"));
  try {
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true }); fs.writeFileSync(path.join(ws, rel), text); };
    put("content/projects/twice/project.yaml", "version: 1\nmade-up-value: 1\nmade-up-value: 2\n");
    put("content/projects/alias/project.yaml", "version: 1\nname: *made-up-value\n");
    put("content/projects/tag/project.yaml", "version: 1\nname: !made-up-value 1\n");
    put(".dodd/machine.yaml", "version: 1\n? [made-up-value]\n: !made-up-value 1\n");
    const lib = JSON.stringify(new URL("./git-guard-lib.mjs", import.meta.url).href);
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import { protectedCheckouts } from ${lib}; protectedCheckouts({ home: ${JSON.stringify(ws)}, env: {} });`], { encoding: "utf8", timeout: 60_000 });
    check("protectedCheckouts: a damaged registry file is named with the kind of mistake and the line",
      r.status === 0 && !(r.stdout + r.stderr).includes("made-up-value") && /twice.project\.yaml \(DUPLICATE_KEY, line 3\)/.test(r.stderr) && /alias.project\.yaml \(/.test(r.stderr), r.stderr);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
}
check("protectedBranches: built-in main of dodd-zone/dodd", protectedBranches({ home: null, env: {} }).some((b) => b.repo === "dodd-zone/dodd" && b.branch === "main"));
check("repoOfUrl: ssh alias, https, scp", repoOfUrl("git@github-personal:dodd-zone/dodd.git") === "dodd-zone/dodd" && repoOfUrl("https://github.com/A/B") === "a/b" && repoOfUrl("C:/tmp/origin.git") === null);

// One repo, however its address is written: as the remote on the command line and as the remote's URL.
{
  const same = [
    "https://github.com/dodd-zone/dodd", "https://github.com/dodd-zone/dodd.git", "https://GitHub.com/Dodd-Zone/dodd", "https://www.github.com/dodd-zone/dodd", "https://github.com:443/dodd-zone/dodd.git", "https://github.com//dodd-zone/dodd",
    `https://user${"@"}github.com/dodd-zone/dodd`, "https://github.com/dodd-zone//dodd.GIT/", "git://github.com/dodd-zone/dodd",
    "ssh://git@github.com/dodd-zone/dodd.git", "ssh://git@github.com:22/dodd-zone/dodd.git", `ssh://git${"@"}ssh.github.com:443/dodd-zone/dodd.git`, `ssh://git${"@"}SSH.GitHub.com:443//dodd-zone/dodd`, "git+ssh://git@github.com:22/dodd-zone/dodd",
    "git@github.com:dodd-zone/dodd.git", "git@GITHUB.com:dodd-zone/dodd.git", "git@github.com:/dodd-zone/dodd.git", "github.com:dodd-zone/dodd", "GitHub.com:Dodd-Zone/Dodd", "[git@github.com:22]:dodd-zone/dodd.git", "git@[ssh.github.com:443]:dodd-zone/dodd",
    "git@github-work:dodd-zone/dodd.git", "github-work:dodd-zone/dodd", "github.com-work:dodd-zone/dodd", "ssh://git@github-work:22/dodd-zone/dodd",
    `https://${"u".repeat(3000)}${"@"}github.com/dodd-zone/dodd.git`, `https://github.com/dodd-zone/dodd${"/".repeat(3000)}`, `https://github.com${"/".repeat(3000)}dodd-zone/dodd`, `git@github.com:dodd-zone/dodd${".git".repeat(1000)}`,
    "https://github.com:x/dodd-zone/dodd", "ssh://git@github.com:22/~/dodd-zone/dodd",
    "https::https://github.com/dodd-zone/dodd", `https::https://user${"@"}GitHub.com:443/dodd-zone/dodd.git`, "https://example.org/https://github.com/dodd-zone/dodd", "https://example.org/github.com/dodd-zone/dodd.git", "https://example.org/github.com:dodd-zone/dodd", "https://example.org/?u=github.com/dodd-zone/dodd",
    `git${"@"}example.org:github.com/dodd-zone/dodd`, "work:github.com/dodd-zone/dodd", "https://github.com:dodd-zone/dodd", "work-github.com:dodd-zone/dodd", "ssh://work-github.com/dodd-zone/dodd",
    ...["https:///GitHub.com/", "https:///github.com:443/", "https::https://GitHub.com/", "https::https://github.com:443/", "https:///github.com./"].map((host) => `${host}dodd-zone/dodd`),
    ...["", "git@"].flatMap((user) => ["mygithub.com", "notgithub.com", "work-mygithub.com"].flatMap((host) => [`${user}${host}:dodd-zone/dodd.git`, `ssh://${user}${host}/dodd-zone/dodd`])), "ssh://mygithub.com:22/dodd-zone/dodd",
    ...["#", "?", "\\"].map((end) => `'https://example.org${end}${"@"}GitHub.com./dodd-zone/dodd'`), "github-work:./dodd-zone/dodd", "github-work:x/../dodd-zone/dodd", "github-work:~/dodd-zone/dodd", "github-work:~git/dodd-zone/dodd",
  ];
  const other = [
    "/srv/git/dodd-zone/dodd.git", "../dodd-zone/dodd", "C:/tmp/github/dodd-zone/dodd.git", "'C:\\tmp\\github.com\\dodd-zone\\dodd'", "file:///srv/github/dodd-zone/dodd", "file://github/dodd-zone/dodd", "./github:dodd-zone/dodd",
    "https://gitlab.com/dodd-zone/dodd", "https://gitlab.com:443/github/dodd-zone/dodd", `ssh://git${"@"}github.example.org:22/dodd-zone/dodd`, "https://github.com.example.org/dodd-zone/dodd", "https://notgithub.com:443/dodd-zone/dodd", `https://github.com${"@"}example.org/dodd-zone/dodd`,
    "https://notgithub.com/dodd-zone/dodd", "https://www.notgithub.com/dodd-zone/dodd", "https://work-github.com/dodd-zone/dodd", "https://mygithub.com/dodd-zone/dodd", "https://example.org/notgithub.com/dodd-zone/dodd", "https://example.org/github.com.example.org/dodd-zone/dodd", "https://example.org/github.com/someone/dodd",
    "/srv/github.com/dodd-zone/dodd", "../github.com/dodd-zone/dodd", "file:///srv/github.com/dodd-zone/dodd",
    "https://GitHub.com/someone/dodd", "ssh://git@github.com:22/dodd-zone/dodd-cli", "https://github.com:443/dodd-zone/dodd.wiki.git", "github-work:someone/dodd", "mygithub.com:someone/dodd",
    ...["github-backup:", "git@github-backup:", "github-backup:/srv/", "ssh://git@github-backup/", "ssh://github-backup:22/srv/", "mygithub.com:", "github.com-backup:"].map((place) => `${place}mirrors/dodd-zone/dodd.git`),
  ];
  const short = (list) => list.map((u) => u.slice(0, 60)).join(", ");
  const PUSHES = ["main", "HEAD:refs/heads/main", "v9.9.9", "--tags"];
  const refused = (remote, urls) => PUSHES.map((what) => pDenied(`git push ${remote} ${what}`, fakeGit({ urls })));
  const missed = same.filter((u) => !refused(u, {}).every(Boolean) || !refused("up", { up: u.replace(/'/g, "") }).every(Boolean));
  check(`push: ${same.length} forms of the protected repo's address, main and release tags`, missed.length === 0, short(missed));
  const stopped = other.filter((u) => refused(u, {}).some(Boolean) || refused("up", { up: u.replace(/'/g, "") }).some(Boolean));
  check(`push: ${other.length} local paths, other hosts and other repos stay free`, stopped.length === 0, short(stopped));
  check("push: an address on GitHub names a repo of DODD_PROTECTED_BRANCHES and of a profile in the same way", ["ssh://git@github.com:22/o/pack.git", "https://GitHub.com//O/Pack", "https://example.org/https://github.com/o/pack"].every((u) =>
    pDenied("git push origin main", fakeGit({ urls: { origin: u } }), { env: { DODD_PROTECTED_BRANCHES: "o/pack:main" } }) &&
    pDenied("git push origin release", fakeGit({ urls: { origin: "git@github.com:o/pack.git" } }), { home: "/org/dodd", readDir: () => ["P.yaml"], readFile: () => "", parseYaml: () => ({ repos: [{ name: "pack", remote: u, protectedBranches: ["release"] }] }) })));
}

// The hook process on a real repo: the remote URL and branch come from git itself.
const realRepo = mk("wt", "dodd-core", "push-test");
const gitR = (...a) => spawnSync("git", ["-C", realRepo, ...a], { encoding: "utf8" });
gitR("init", "-q", "-b", "main");
gitR("remote", "add", "origin", "https://github.com/dodd-zone/dodd.git");
check("hook: a real worktree pushing main of dodd-zone/dodd is denied", denied(run("git push origin main", { cwd: realRepo })));
check("hook: a real checkout on main, bare `git push`, is denied", denied(run("git push", { cwd: realRepo })));
check("hook (S-15): the same repo pushing a release tag is denied, a non-release tag is allowed", denied(run("git push origin v9.9.9", { cwd: realRepo })) && denied(run("git push --tags origin", { cwd: realRepo })) && allowed(run("git push origin scratch-tag", { cwd: realRepo })));
for (const [i, end] of ["", "/", ".git/", ".git//", "//.git"].entries()) {
  gitR("remote", "set-url", "origin", `https://github.com/dodd-zone/dodd${end}`);
  check(`hook: the protected repo is recognised in every spelling of its remote (${i + 1} of 5)`, denied(run("git push origin main", { cwd: realRepo })) && denied(run(`git push https://github.com/dodd-zone/dodd${end} main`, { cwd: realRepo })));
}
for (const [i, [address, stopped]] of [["mygithub.com:dodd-zone/dodd.git", true], ["https:///GitHub.com/dodd-zone/dodd", true], ["github-backup:mirrors/dodd-zone/dodd.git", false]].entries()) {
  const answer = run(`git push ${address} HEAD:main`, { cwd: realRepo });
  check(`hook: the git guard reads the address of a push (${i + 1} of 3)`, stopped ? denied(answer) : allowed(answer), answer.stdout);
}
if (process.platform === "win32") {
  // Windows looks for a program in the current folder first. The stand-ins leave no answer, so the guard would let the push through.
  const foreign = mk("wt", "foreign");
  for (const name of ["git.exe", "gh.exe"]) fs.copyFileSync(path.join(process.env.SystemRoot, "System32", "whoami.exe"), path.join(foreign, name));
  const open = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^NoDefaultCurrentDirectoryInExePath$/i.test(k)));
  const inFolder = (script) => spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: foreign, env: open, encoding: "utf8", timeout: 60_000 }).stdout.trim();
  const START = `import { spawnSync } from "node:child_process"; const said = () => ["git", "gh"].map((p) => /^(git|gh) version/.test(spawnSync(p, ["--version"], { encoding: "utf8" }).stdout ?? "")).join();`;
  check("hook: the stand-ins for git and gh work", inFolder(`${START} console.log(said())`) === "false,false");
  const lib = JSON.stringify(new URL("./git-guard-lib.mjs", import.meta.url).href);
  check("hook: in a folder with a git of its own, the installed git answers", inFolder(`import { protectedPush } from ${lib}; console.log(protectedPush({ sub: "push", args: ["origin", "main"], dir: ${JSON.stringify(realRepo)} }, [{ repo: "dodd-zone/dodd", branch: "main" }]) !== null)`) === "true"
    && inFolder(`import ${lib}; ${START} console.log(said())`).startsWith("true"));
}
gitR("remote", "set-url", "origin", "https://github.com/someone/else.git");
check("hook: another repo's main is allowed", allowed(run("git push origin main", { cwd: realRepo })));

// ---------------------------------------------------------------------------
// Finished branches: a base clone deletes a branch only when its work is proven merged
// ---------------------------------------------------------------------------
{
  const base = mk("repos", "Finished");
  mk("repos", "Finished", "src");
  const second = mk("repos", "Second");
  const other = mk("wt", "finished");
  const B = base.replaceAll("\\", "/");
  // A workspace of its own: the hooks of Codex and Antigravity keep state in it.
  const home = mk("finished-org", "dodd");
  mk("finished-org", "dodd", "content");
  fs.writeFileSync(path.join(home, "dodd.config.yaml"), "{}\n");
  fs.writeFileSync(path.join(mk("finished-org", "dodd", "profiles"), "FINISHED.yaml"), `repos:\n  - name: finished\n    base: ${JSON.stringify(base)}\n  - name: second\n    base: ${JSON.stringify(second)}\n`);
  const who = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.org", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.org", GIT_TERMINAL_PROMPT: "0" };
  const git = (dir, args, { input, fails = false } = {}) => {
    const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", input, env: { ...process.env, ...who } });
    if (r.status !== 0 && !fails) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git(base, ["init", "-q", "-b", "main"]);
  const tree = git(base, ["hash-object", "-t", "tree", "-w", "--stdin"], { input: "" });
  const commit = (text, ...parents) => git(base, ["commit-tree", tree, ...parents.flatMap((p) => ["-p", p]), "-m", text]);
  const c0 = commit("0");
  const c1 = commit("1", c0);
  const c2 = commit("2", c1);
  const side1 = commit("side 1", c0);
  const side2 = commit("side 2", side1);
  const c3 = commit("merge of the side", c2, side2);
  const own = commit("1 again, squashed or not merged", c0);
  const heads = { main: c1, master: c1, stage: c1, trunk: c1, done: c1, "done-2": c3, "feat/Case": c2, busy: c1, gone: c1, stacked: side1, rebasing: side2, applying: c1, bisected: c3, open: own };
  const refs = { ...Object.fromEntries(Object.entries(heads).map(([k, v]) => [`refs/heads/${k}`, v])), "refs/remotes/origin/main": c3, "refs/remotes/origin/trunk": c3, "refs/remotes/origin/done": c1, "refs/tags/v0": c1 };
  git(base, ["update-ref", "--stdin"], { input: Object.entries(refs).map(([ref, at]) => `create ${ref} ${at}\n`).join("") });
  const originHead = (to) => git(base, ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${to}`]);
  originHead("main");
  for (const name of ["busy", "gone", "rebasing", "bisected"]) git(base, ["worktree", "add", "-q", path.join(other, name), name]);
  fs.rmSync(path.join(other, "gone"), { recursive: true, force: true });
  git(path.join(other, "rebasing"), ["rebase", "--keep-empty", "--update-refs", "--exec", "false", c0], { fails: true });
  git(path.join(other, "bisected"), ["bisect", "start", c3, c0]);
  fs.mkdirSync(path.join(base, ".git", "rebase-apply"));
  fs.writeFileSync(path.join(base, ".git", "rebase-apply", "head-name"), "refs/heads/applying\n");
  const detached = ["rebasing", "bisected"].filter((name) => git(path.join(other, name), ["branch", "--show-current"]) === "");
  check("branch: the rebase and the bisect of the test are really under way", detached.length === 2, detached.join());

  const ask = (command, { cwd = base, tool = "Bash", ...opts } = {}) => decide({ tool_name: tool, cwd, tool_input: { command } }, { home, ...opts });
  /** Each command is refused, with a reason that matches. */
  const refused = (name, why, commands, opts) => {
    const wrong = commands.map((c) => [c, ask(c, opts)]).filter(([, got]) => got?.decision !== "deny" || !why.test(got.reason)).map(([c, got]) => `${c} -> ${got?.reason ?? "allowed"}`);
    check(`branch refused: ${name}`, wrong.length === 0, wrong.join(" | "));
  };
  const passes = (name, commands, opts) => {
    const wrong = commands.map((c) => [c, ask(c, opts)]).filter(([, got]) => got !== null).map(([c, got]) => `${c} -> ${got.reason}`);
    check(`branch allowed: ${name}`, wrong.length === 0, wrong.join(" | "));
  };

  passes("proven merged, each spelling of the deletion", ["git branch -d done", "git branch -D done", "git branch --delete done", "git branch done -d", "git branch -d done done-2 feat/Case", `git branch -d "done" 'done-2'`, "git.exe branch -D done"]);
  passes("the folder in front, from another folder", [`git -C ${B} branch -d done`, `git -C "${B}/src" branch -d done`, `cd ${B} && git branch -d done`, `cd "${base}" && git branch -d done`, `cd ${B}/src && git branch -D done done-2`, `cd ${B} && git -C src branch -d done`], { cwd: home });
  passes("PowerShell, with the folder as Windows writes it", [`git -C ${base} branch -D done`, `cd '${base}' && git branch -d done`], { cwd: home, tool: "PowerShell" });
  const link = path.join(tmp, "link-to-finished");
  fs.symlinkSync(base, link, "junction");
  passes("the clone behind a link", [`git -C ${JSON.stringify(link.replaceAll("\\", "/"))} branch -d done`], { cwd: home });
  refused("not merged, behind a link", /`open` in .* stays/, [`git -C ${JSON.stringify(link.replaceAll("\\", "/"))} branch -d open`], { cwd: home });
  const inside = path.join(tmp, "link-to-src");
  fs.symlinkSync(path.join(base, "src"), inside, "junction");
  const I = JSON.stringify(inside.replaceAll("\\", "/"));
  passes("a link to a subfolder of the clone", [`git -C ${I} branch -d done`, `cd ${I} && git branch -d done`], { cwd: home });
  refused("in use, asked from a link to a subfolder", /a rebase or bisect there needs it/, ["rebasing", "stacked", "bisected", "applying"].flatMap((n) => [`git -C ${I} branch -D ${n}`, `cd ${I} && git branch -D ${n}`]), { cwd: home });
  refused("in use, with the link as working folder", /a rebase or bisect there needs it/, ["git branch -D rebasing"], { cwd: inside });
  if (process.platform === "win32") {
    const spelled = [B.toUpperCase(), B.toLowerCase(), B.replace(/^([A-Z]):/i, (_m, d) => `/${d.toLowerCase()}`)];
    passes("Windows: capital letters and /c/ in the folder", spelled.map((d) => `git -C ${d} branch -d done`), { cwd: home });
    refused("Windows: not merged, with the folder in another spelling", /`open` in .* stays/, spelled.map((d) => `git -C ${d} branch -d open`), { cwd: home });
  }

  refused("not proven to be in the default branch", /`open` in .* stays.*isn't proven to be in origin\/main.*git fetch origin/, ["git branch -d open", "git branch -D open", "git branch --delete open"]);
  refused("one bad name refuses the whole call and is named", /`open` in .* stays, so nothing in this call/, ["git branch -d done open", "git branch -D open done", "git branch -d done done-2 open feat/Case"]);
  refused("the default branch and the fixed ones, in any case", /never deleted here/, ["main", "master", "stage", "MAIN", "Stage", "done main"].map((n) => `git branch -D ${n}`));
  refused("checked out in a worktree, also one whose folder is gone", /a worktree has it checked out.*git worktree prune/, ["busy", "gone"].map((n) => `git branch -D ${n}`));
  refused("a rebase or a bisect needs it", /a rebase or bisect there needs it/, ["rebasing", "stacked", "applying", "bisected"].map((n) => `git branch -D ${n}`));
  refused("no local branch: a remote-tracking branch, a tag, a full ref, HEAD, other capital letters, a typo", /exactly one local branch/, ["origin/done", "v0", "refs/heads/done", "HEAD", "Done", "feat/case", "dome"].map((n) => `git branch -D ${n}`));
  refused("a name that can't be read as it stands", /can't be read as it stands/, ["'feat/*'", "feat/*", "don?", "$B", '"$B"', "${B}", "done{,-2}", "@{-1}", "@done", "%B%", "`cat", "done,done-2", "do\"ne\"", "do\\ne", "#1"].map((n) => `git branch -D done ${n}`));
  refused("a name the guard never reads: the user has to do it", /only the user can delete/, ["über", "a,b"].map((n) => `git branch -D ${n}`));
  const alone = /only in a call of its own.*git -C <folder> branch -d/;
  refused("a deletion inside a longer call", alone, ["git fetch origin && git branch -d done", "git branch -d done && git status", "git branch -d done; git status", "git branch -d done\ngit status", "git branch -d done | cat", "git branch -d done &", "git branch -d done > out.txt", "(git branch -d done)", 'bash -c "git branch -d done"', "git branch -D $(git branch --merged)", `cd ${B} && cd src && git branch -d done`, `cd ${B}; git branch -d done`, `cd ${B} ; git branch -d done`, `cd ${B} || git branch -d done`]);
  refused("another option, or Git told in another way where to work", alone, ["git branch -d -f done", "git branch -d -r origin/done", "git branch -dr origin/done", "git -c a.b=c branch -d done", "GIT_TRACE=0 git branch -d done", `GIT_DIR=${B}/.git git branch -d done`, `git --git-dir=${B}/.git --work-tree=${B} branch -d done`, "env git branch -d done"]);
  refused("a folder that isn't written out", alone, ["git -C $FOLDER branch -d done", 'cd "$FOLDER" && git branch -d done', `git -C ${B}/src/.. branch -d done`, "cd - && git branch -d done", `cd ${B}/src/.. && git branch -d done`], { env: { ...process.env, FOLDER: base } });
  refused("a ~ in quotes, which no shell expands", alone, ['git -C "~" branch -d done'], { homeDir: base });
  passes("the home folder as ~", ["git -C ~ branch -d done", "cd ~/src && git branch -d done"], { homeDir: base });
  refused("moving or renaming a branch, as before", /would run in a base clone/, ["git branch -f done HEAD", "git branch -M open done", "git branch -m done x", "git branch -C open done"]);
  refused("a protected checkout, as before, also when it is a base too", /would run in a protected checkout/, ["git branch -d done"], { env: { ...process.env, DODD_PROTECTED_PATHS: base } });
  check("branch: a worktree is answered as before", ask("git branch -D open", { cwd: path.join(other, "busy") }) === null);
  refused("a branch deleted with git update-ref", /`git update-ref` would run in a base clone/, ["git update-ref -d refs/heads/done"]);

  // What Git can't say is never "merged".
  const unsaid = /Git didn't say in time, or not without an error/;
  const limits = [];
  refused("Git gives no answer", unsaid, ["git branch -d done"], { gitQuery: (_dir, _args, ms) => (limits.push(ms), null) });
  check("branch: the calls to Git share one time limit", limits.length === 1 && limits[0] > 0 && limits[0] <= 3000, limits.join());
  {
    const late = Date.now;
    let calls = 0;
    refused("the time is over before the last answer", unsaid, ["git branch -d done"], { gitQuery: (dir, args) => {
      if (++calls === 2) { const now = late(); Date.now = () => now + 60_000; }
      return git(dir, args);
    } });
    Date.now = late;
  }
  const oldPath = process.env.PATH;
  process.env.PATH = other;
  refused("Git is missing", unsaid, ["git branch -d done"]);
  process.env.PATH = oldPath;
  const swapped = (file, text, run) => {
    const at = path.join(base, ".git", file);
    const before = fs.existsSync(at) ? fs.readFileSync(at) : null;
    fs.mkdirSync(path.dirname(at), { recursive: true });
    if (text === null) fs.rmSync(at);
    else fs.writeFileSync(at, text);
    try { run(); } finally { if (before) fs.writeFileSync(at, before); else fs.rmSync(at); }
  };
  const record = "worktrees/busy/HEAD";
  for (const [how, text] of [["is missing", null], ["is empty", ""], ["is full of zero bytes", "\0".repeat(24)], ["names nothing", "ref:\n"]]) {
    swapped(record, text, () => refused(`the HEAD of a worktree ${how}`, unsaid, ["git branch -D busy", "git branch -d done"]));
  }
  swapped("info/grafts", `${c3} ${c2} ${side2} ${own}\n`, () => refused("hand-made grafts are no proof", unsaid, ["git branch -D open"]));
  refused("Git names a folder that is no repository", unsaid, ["git branch -d done"], { gitQuery: (dir, args) => (args.includes("--git-common-dir") ? path.join(tmp, "nowhere", ".git") : git(dir, args)) });
  swapped("HEAD", null, () => refused("a damaged repository", unsaid, ["git branch -d done"]));
  swapped("refs/remotes/origin/main", `${"1".repeat(40)}\n`, () => refused("the default branch points at a commit that is missing", unsaid, ["git branch -d done"]));
  swapped("refs/heads/done", "broken\n", () => refused("a damaged branch", /`done` in .* stays/, ["git branch -d done"]));
  refused("a file about a worktree can't be read", unsaid, ["git branch -d done"], { readFile: (f) => { if (/BISECT_START$/.test(f)) throw Object.assign(new Error("no"), { code: "EACCES" }); return fs.readFileSync(f, "utf8"); } });
  git(base, ["replace", "--graft", c3, c2, side2, own]);
  refused("a replaced commit is no proof", /`open` in .* stays/, ["git branch -d open"]);
  git(base, ["replace", "-d", c3]);

  originHead("trunk");
  refused("the default branch is what origin/HEAD names", /`trunk` in .* stays.*never deleted here/, ["git branch -D trunk"]);
  originHead("nowhere");
  refused("origin/HEAD names a branch that isn't there", /git remote set-head origin --auto/, ["git branch -d done"]);
  git(base, ["symbolic-ref", "--delete", "refs/remotes/origin/HEAD"]);
  refused("no origin/HEAD: the reason names the command that sets it", /git remote set-head origin --auto/, ["git branch -d done"]);
  originHead("main");

  // The same answer in each agent, through its own hook.
  const agentEnv = selftestEnv(process.env, { DODD_HOME: home, DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_CHECKPOINT: "0" });
  const AGENTS = {
    "Claude Code": (command, cwd = base) => run(command, { cwd, env: { DODD_HOME: home } }).out?.hookSpecificOutput,
    Codex: (command, cwd = base) => JSON.parse(runCodexHook("tool", { session_id: "b", hook_event_name: "PreToolUse", cwd, tool_name: "Bash", tool_input: { command } }, { env: agentEnv, ws: home }) || "{}").hookSpecificOutput,
    Antigravity: (command, cwd = home, Cwd = base) => {
      const got = runAgyHook("pre-tool-use", { conversationId: "b", workspacePaths: [cwd], toolCall: { name: "run_command", args: { CommandLine: command, Cwd } } }, agentEnv);
      return { permissionDecision: got?.decision, permissionDecisionReason: got?.reason };
    },
  };
  for (const [agent, answer] of Object.entries(AGENTS)) {
    const [good, open, longer] = [`git -C ${B} branch -d done`, `git -C ${B} branch -D open`, "git branch -d done; git status"].map((c) => answer(c) ?? {});
    check(`branch, ${agent}: merged passes, not merged and a longer call are refused with their reason`,
      good.permissionDecision !== "deny" && good.permissionDecision !== "ask" && open.permissionDecision === "deny" && /`open` in .* stays/.test(open.permissionDecisionReason) && longer.permissionDecision === "deny" && alone.test(longer.permissionDecisionReason),
      JSON.stringify([good, open, longer]));
  }

  // A second clone has a branch of the same name that isn't merged there: what counts is where the command runs.
  git(second, ["init", "-q", "-b", "main"]);
  const from = git(second, ["commit-tree", git(second, ["hash-object", "-t", "tree", "-w", "--stdin"], { input: "" }), "-m", "0"]);
  const more = git(second, ["commit-tree", `${from}^{tree}`, "-p", from, "-m", "own"]);
  git(second, ["update-ref", "--stdin"], { input: `create refs/heads/main ${from}\ncreate refs/heads/done ${more}\ncreate refs/remotes/origin/main ${from}\n` });
  git(second, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  const S = second.replaceAll("\\", "/");
  const verdicts = (agent, list) => list.map(([want, why, ...call]) => [want, why, call, AGENTS[agent](...call) ?? {}])
    .filter(([want, why, , got]) => (got.permissionDecision === "deny") !== (want === "deny") || (why && !why.test(got.permissionDecisionReason))).map(([want, , call, got]) => `${call.join(" | ")} should ${want}: ${JSON.stringify(got)}`);
  const codex = verdicts("Codex", [
    ["deny", alone, "git branch -D done"], ["deny", alone, "git -C src branch -d done"], ["deny", alone, "cd src && git branch -d done"],
    ["deny", /`done` in .*Second stays/, `git -C ${S} branch -D done`], ["deny", /`done` in .*Second stays/, `cd ${S} && git branch -D done`],
    ["pass", null, `git -C ${B} branch -d done`, second], ["pass", null, `cd ${B} && git branch -d done`, second], ["pass", null, `cd ${B} && git -C src branch -d done`, second],
  ]);
  check("branch, Codex: only a full folder in the command counts, not the session's folder", codex.length === 0, codex.join(" || "));
  const agy = verdicts("Antigravity", [
    ["deny", /`done` in .*Second stays/, "git branch -D done", second, base], ["deny", /`done` in .*Second stays/, "git branch -D done", base, second],
    ["pass", null, "git branch -D done", home, base], ["deny", alone, "git branch -D done", base, ""],
  ]);
  check("branch, Antigravity: both folders count, the reason names the one it speaks of, and without its own folder the command must name one", agy.length === 0, agy.join(" || "));
}

// ---------------------------------------------------------------------------
// Part 3: outward text (gh and git commit) to dodd-zone/dodd
// ---------------------------------------------------------------------------
{
  // A fake scan: any C:\Users\<name> is a finding (the real rules are tested in
  // ops/scripts/outward-text.selftest.mjs).
  const scan = (t) => (/[A-Za-z]:[\\/]+Users[\\/]+(?!<)\w+/.test(t) ? [{ line: 1, rule: "user-path", shown: "C:\\Users\\…(5 chars)" }] : []);
  const files = { "C:\\w\\body.md": "evidence C:\\Users\\alice\\x", "C:\\w\\clean.md": "all <org> here", "C:\\w\\repo\\msg.txt": "fix: C:\\Users\\alice path" };
  const opts = (extra = {}) => ({ scan, win: true, exists: () => true, homeDir: "C:\\Users\\alice", env: {}, readFile: (f) => { if (f in files) return files[f]; throw new Error("ENOENT"); }, repoOf: (d) => (/repo/i.test(d) ? "dodd-zone/dodd" : "someone/else"), ...extra });
  const answer = (command, cwd = "C:\\w", extra) => outwardDecision({ tool_name: "Bash", cwd, tool_input: { command } }, opts(extra));
  const P = "C:\\Users\\alice\\x";
  const REPO_VALUES = ["dodd-zone/dodd", "github.com/dodd-zone/dodd", "GitHub.com/Dodd-Zone/dodd", "www.github.com/dodd-zone/dodd", "https://github.com/dodd-zone/dodd", "https://www.github.com/dodd-zone/dodd.git", "git@github.com:dodd-zone/dodd.git", "ssh://git@github.com/dodd-zone/dodd.git", `ssh://git${"@"}ssh.github.com:443/dodd-zone/dodd.git`, "api.github.com/dodd-zone/dodd", "https://api.github.com/dodd-zone/dodd",
    "https://github.com/dodd-zone/dodd?x=1", "https://github.com/dodd-zone/dodd#readme", "https://github.com/dodd-zone/dodd.git?x=a/b", "git@github.com:dodd-zone/dodd?x=1"];

  const texts = outwardTexts(`GH_TOKEN=$(gh auth token --user u) gh pr create --repo dodd-zone/dodd --title T --body-file "C:\\w\\body.md"`, { cwd: "C:\\w", win: true, exists: () => true });
  check("outward: gh pr create with GH_TOKEN prefix, --repo and --body-file is read", texts.length === 1 && texts[0].repo === "dodd-zone/dodd" && texts[0].texts.some((t) => t.file === "C:\\w\\body.md"), JSON.stringify(texts));
  check("outward: a leaky --body-file to dodd-zone/dodd is blocked", answer(`gh pr create --repo dodd-zone/dodd --body-file C:\\w\\body.md`)?.decision === "deny");
  check("outward: the reason names the finding, masked", /user-path/.test(answer(`gh pr create -R dodd-zone/dodd -F C:\\w\\body.md`)?.reason ?? "") && !/alice/.test(answer(`gh pr create -R dodd-zone/dodd -F C:\\w\\body.md`)?.reason ?? ""));
  check("outward: a repo written with a trailing slash is still the protected one", answer(`gh pr create --repo dodd-zone/dodd/ --body-file C:\\w\\body.md`)?.decision === "deny");
  check("outward: every spelling of the protected repo is recognised", ["/", "//", ".git", ".git/", ".git//", "/.git", "//.git/"].every((end) => ["", "https://github.com/"].every((host) => answer(`gh pr create --repo ${host}dodd-zone/dodd${end} --body-file C:\\w\\body.md`)?.decision === "deny")));
  check("outward: a GitHub address as --repo or -R is the same repo", REPO_VALUES.every((v) => [`--repo ${v}`, `--repo=${v}`, `-R ${v}`].every((flag) => answer(`gh pr create ${flag} --body-file C:\\w\\body.md`)?.decision === "deny")), REPO_VALUES.join(", "));
  check("outward: another repo's address, or another host's, is not scanned", ["github.com/dodd-zone/dodd-cli", "git@github.com:someone/dodd.git", "ghe.example.org/dodd-zone/dodd", "https://gitlab.com/dodd-zone/dodd", "notgithub.com/dodd-zone/dodd", "https://notgithub.com/dodd-zone/dodd"].every((v) => answer(`gh pr create --repo ${v} --body-file C:\\w\\body.md`) === null));
  check("outward: a clean --body-file is allowed", answer(`gh pr create --repo dodd-zone/dodd --body-file C:\\w\\clean.md`) === null);
  check("outward: inline --body with a path is blocked", answer(`gh pr edit 5 --repo dodd-zone/dodd --body "see ${P}"`)?.decision === "deny");
  check("outward: --body=<text> form", answer(`gh issue comment 3 --repo=dodd-zone/dodd --body="${P}"`)?.decision === "deny");
  check("outward: gh release create --notes-file", answer(`gh release create v1.0.0 --repo dodd-zone/dodd --notes-file C:\\w\\body.md`)?.decision === "deny");
  check("outward: gh pr merge --body", answer(`gh pr merge 9 --repo dodd-zone/dodd --merge --body "${P}"`)?.decision === "deny");
  check("outward: gh api PATCH with -F body=@file (how bodies are edited by hand)", answer(`gh api -X PATCH repos/dodd-zone/dodd/pulls/119 -F body=@C:\\w\\body.md`)?.decision === "deny");
  check("outward: gh api --input file", answer(`gh api -X PATCH repos/dodd-zone/dodd/pulls/119 --input C:\\w\\body.md`)?.decision === "deny");
  check("outward: gh api -f body=<text>", answer(`gh api repos/dodd-zone/dodd/issues/3/comments -f body="${P}"`)?.decision === "deny");
  check("outward: another repo (--repo) is never scanned", answer(`gh pr create --repo acme/app --body "${P}"`) === null);
  check("outward: no --repo: the repo of the directory (another repo) is not scanned", answer(`gh pr create --body "${P}"`, "C:\\w\\other") === null);
  check("outward: no --repo, run inside a dodd-zone/dodd checkout: scanned", answer(`gh pr create --body "${P}"`, "C:\\w\\repo")?.decision === "deny");
  check("outward: DODD_OUTWARD_REPOS adds a repo", answer(`gh pr create --repo me/pub --body "${P}"`, "C:\\w", { env: { DODD_OUTWARD_REPOS: "me/pub" } })?.decision === "deny");
  check("outward: a body file that does not exist yet fails open", answer(`gh pr create --repo dodd-zone/dodd --body-file C:\\w\\missing.md`) === null);
  check("outward: read-only gh calls are ignored", answer(`gh pr view 5 --repo dodd-zone/dodd --json body`) === null && answer(`gh api repos/dodd-zone/dodd/pulls/5`) === null);
  check("outward: git commit -m in a dodd-zone/dodd checkout", answer(`git -C C:\\w\\repo commit -m "fix ${P}"`)?.decision === "deny");
  check("outward: git commit -F <file> relative to git -C", answer(`git -C C:\\w\\repo commit -F msg.txt`)?.decision === "deny");
  check("outward: git commit -m in another repo is not scanned", answer(`git -C C:\\w\\other commit -m "fix ${P}"`) === null);
  check("outward: a clean commit message is allowed", answer(`git -C C:\\w\\repo commit -m "fix: placeholders"`) === null);
  check("outward: PowerShell form", outwardDecision({ tool_name: "PowerShell", cwd: "C:\\w", tool_input: { command: `& gh pr create --repo dodd-zone/dodd --body-file 'C:\\w\\body.md'` } }, opts())?.decision === "deny");

  // The hook process: a real body file with a user path, to dodd-zone/dodd, is blocked.
  const bodyFile = path.join(tmp, "leaky-body.md");
  fs.writeFileSync(bodyFile, "| doctor | info | it serves C:\\Users\\zqalice\\org\\dodd |\n");
  const hr = run(`gh pr create --repo dodd-zone/dodd --title x --body-file ${JSON.stringify(bodyFile)}`, { env: { LEAK_SCAN_IDENTITY: "0" } });
  check("hook: a leaky --body-file for dodd-zone/dodd is blocked", hr.out?.hookSpecificOutput?.permissionDecision === "deny" && /outward-text guard/.test(hr.out?.hookSpecificOutput?.permissionDecisionReason ?? ""), hr.stdout + hr.stderr);
  check("hook: the reason does not repeat the name", !/zqalice/.test(hr.stdout), hr.stdout);
  check("hook: DODD_OUTWARD_GUARD=0 turns it off", allowed(run(`gh pr create --repo dodd-zone/dodd --title x --body-file ${JSON.stringify(bodyFile)}`, { env: { DODD_OUTWARD_GUARD: "0" } })));
  check("hook: the same body for another repo is allowed", allowed(run(`gh pr create --repo someone/else --title x --body-file ${JSON.stringify(bodyFile)}`)));

  // Every kind of key, in a comment to dodd-zone/dodd.
  for (const [rule, name, key] of KEY_SAMPLES) {
    const kr = run(`gh issue comment 1 --repo dodd-zone/dodd --body 'the key is ${key} here'`, { env: { LEAK_SCAN_IDENTITY: "0" } });
    check(`hook: ${name} in a comment is blocked, and the answer does not repeat it`, denied(kr) && kr.stdout.includes(` ${rule} `) && !`${kr.stdout}${kr.stderr}`.includes(key.slice(0, 12)), kr.stderr);
  }

  // git commit -m: the repo comes from the checkout's origin, here an ssh host alias.
  const commitRepo = mk("wt", "dodd-core", "commit-test");
  spawnSync("git", ["-C", commitRepo, "init", "-q", "-b", "feat/x"], { encoding: "utf8" });
  spawnSync("git", ["-C", commitRepo, "remote", "add", "origin", "git@github-someone:dodd-zone/dodd.git"], { encoding: "utf8" });
  const cr = run(`git commit -m "fix: it read C:\\Users\\zqalice\\org"`, { cwd: commitRepo, env: { LEAK_SCAN_IDENTITY: "0" } });
  check("hook: a leaky commit message in a dodd-zone/dodd checkout (ssh-alias origin) is blocked", cr.out?.hookSpecificOutput?.permissionDecision === "deny", cr.stdout + cr.stderr);
  for (const [i, url] of ["work-github.com:dodd-zone/dodd.git", "ssh://work-github.com/dodd-zone/dodd", `git+ssh://git${"@"}work-github.com/dodd-zone/dodd`].entries()) {
    spawnSync("git", ["-C", commitRepo, "remote", "set-url", "origin", url], { encoding: "utf8" });
    const answers = [`git commit -m "fix: it read C:\\Users\\zqalice\\org"`, `gh pr create --title x --body-file ${JSON.stringify(bodyFile)}`].map((c) => run(c, { cwd: commitRepo, env: { LEAK_SCAN_IDENTITY: "0" } }));
    check(`hook: a commit message and a pull request text are blocked with an ssh alias that has GitHub's name in it as origin (${i + 1} of 3)`, answers.every((r) => r.out?.hookSpecificOutput?.permissionDecision === "deny"), answers.map((r) => r.stdout + r.stderr).join(" | "));
  }
  spawnSync("git", ["-C", commitRepo, "remote", "set-url", "origin", "git@github.com:someone/else.git"], { encoding: "utf8" });
  check("hook: the same commit message in another repo is allowed", allowed(run(`git commit -m "fix: it read C:\\Users\\zqalice\\org"`, { cwd: commitRepo })));

  // ---------------------------------------------------------------------------
  // Part 4: combined single-process PreToolUse hook (lessons-hook.mjs tool)
  // ---------------------------------------------------------------------------
  // Unit checks on combinePreToolUse
  check("combine: null + null -> null", combinePreToolUse(null, null) === null);
  const unchanged = { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: " lesson\n" } };
  check("combine: preserve original lesson output", combinePreToolUse(null, unchanged) === unchanged);
  const cDenyCtx = combinePreToolUse(
    { decision: "deny", reason: "G-DENY" },
    { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: "L-CTX" } },
  );
  check("combine: git deny + lesson context keeps deny and context",
    cDenyCtx?.hookSpecificOutput?.permissionDecision === "deny" &&
    cDenyCtx.hookSpecificOutput.permissionDecisionReason === "G-DENY" &&
    cDenyCtx.hookSpecificOutput.additionalContext === "L-CTX");
  const cDenyVsAsk = combinePreToolUse(
    { decision: "deny", reason: "G-DENY" },
    { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "L-ASK" } },
  );
  check("combine: git deny beats lesson ask",
    cDenyVsAsk?.hookSpecificOutput?.permissionDecision === "deny" &&
    cDenyVsAsk.hookSpecificOutput.permissionDecisionReason === "G-DENY");
  const cAskVsDeny = combinePreToolUse(
    { decision: "ask", reason: "G-ASK" },
    { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "L-DENY" } },
  );
  check("combine: lesson deny beats git ask",
    cAskVsDeny?.hookSpecificOutput?.permissionDecision === "deny" &&
    cAskVsDeny.hookSpecificOutput.permissionDecisionReason === "L-DENY");
  const cBothDeny = combinePreToolUse(
    { decision: "deny", reason: "G-DENY" },
    { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "L-DENY" } },
  );
  check("combine: both deny keeps both reasons",
    cBothDeny?.hookSpecificOutput?.permissionDecision === "deny" &&
    cBothDeny.hookSpecificOutput.permissionDecisionReason === "G-DENY\n\nL-DENY");
  const cBothAsk = combinePreToolUse(
    { decision: "ask", reason: "G-ASK" },
    { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "L-ASK", additionalContext: "L-CTX" } },
  );
  check("combine: both ask keeps both reasons and context",
    cBothAsk?.hookSpecificOutput?.permissionDecision === "ask" &&
    cBothAsk.hookSpecificOutput.permissionDecisionReason === "G-ASK\n\nL-ASK" &&
    cBothAsk.hookSpecificOutput.additionalContext === "L-CTX");

  // Subprocess checks through lessons-hook.mjs tool
  const lessonsDir = mk("org", "dodd", "content", "vault", "lessons");
  const writeLesson = (id, fields) => {
    const dir = path.join(lessonsDir, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "README.md"),
      ["---", "type: lesson", `id: ${id}`, `title: ${id}`, "category: behaviour", "status: active", "severity: high", "created: 2026-12-01", "last_verified: 2026-12-01", ...fields, "---", "Body.", ""].join("\n"),
    );
  };
  writeLesson("plain-git", ["summary: Plain lesson for git reset and leaky body.", "triggers:", "  tools:", "    - ^(Bash|PowerShell)$", "  input:", "    - reset --hard|leaky-body"]);
  writeLesson("ask-git", ["guard: ask", "summary: Confirm ask-marker commands.", "triggers:", "  tools:", "    - ^(Bash|PowerShell)$", "  input:", "    - ask-marker"]);
  writeLesson("deny-git", ["guard: deny", "summary: Block deny-marker commands.", "triggers:", "  tools:", "    - ^(Bash|PowerShell)$", "  input:", "    - deny-marker"]);
  createBaseline(ws, (id) => {
    try { return fs.readFileSync(path.join(lessonsDir, id, "README.md"), "utf8"); } catch { return null; }
  });

  const runCombined = (command, { cwd = ws, tool = "Bash", session = "comb", env = {}, raw } = {}) => {
    const input = raw ?? JSON.stringify({ session_id: session, hook_event_name: "PreToolUse", cwd, tool_name: tool, tool_input: { command } });
    const r = spawnSync(process.execPath, [COMBINED_HOOK, "tool"], {
      input,
      encoding: "utf8",
      env: selftestEnv(process.env, { DODD_HOME: ws, DODD_PRESENCE: "0", DODD_NOTICES: "0", LEAK_SCAN_IDENTITY: "0", ...env }),
      timeout: 15000,
    });
    let out = null;
    try { out = r.stdout ? JSON.parse(r.stdout) : null; } catch { out = { unparsed: r.stdout }; }
    return { status: r.status, out, stdout: r.stdout, stderr: r.stderr };
  };

  // A long command is checked in a worker thread (guard-clock.mjs) with the same answers.
  const longStart = "echo a; ".repeat(700);
  const longPlain = runCombined(`${longStart}git -C ${JSON.stringify(ws)} status`, { session: "c-long" });
  check("combined: a long command that is stopped", runCombined(`${longStart}git -C ${JSON.stringify(core)} reset --hard`, { session: "c-long" }).out?.hookSpecificOutput?.permissionDecision === "deny");
  check("combined: a long command that goes through", longPlain.status === 0 && longPlain.out?.hookSpecificOutput?.permissionDecision === undefined, longPlain.stdout);

  // Deny + plain lesson context in one process (Bash & PowerShell)
  const combDenyCtx = runCombined(`git -C ${JSON.stringify(core)} reset --hard`, { session: "c-deny-ctx" });
  check("combined: git deny skips lessons (the refused call gets no lesson context)",
    combDenyCtx.status === 0 &&
    combDenyCtx.out?.hookSpecificOutput?.permissionDecision === "deny" &&
    /worktree|protected/i.test(combDenyCtx.out?.hookSpecificOutput?.permissionDecisionReason ?? "") &&
    !combDenyCtx.out?.hookSpecificOutput?.additionalContext,
    combDenyCtx.stdout + combDenyCtx.stderr);
  const combPsDeny = runCombined(`Set-Location ${JSON.stringify(core)}; git reset --hard`, { tool: "PowerShell", session: "c-ps-deny" });
  check("combined: PowerShell git deny skips lessons in one process",
    combPsDeny.status === 0 &&
    combPsDeny.out?.hookSpecificOutput?.permissionDecision === "deny" &&
    !combPsDeny.out?.hookSpecificOutput?.additionalContext,
    combPsDeny.stdout + combPsDeny.stderr);

  // Env switches: DODD_LESSONS_TOOL=0, DODD_LESSONS=0, DODD_GIT_GUARD=0, DODD_OUTWARD_GUARD=0
  const combToolOff = runCombined(`git -C ${JSON.stringify(core)} reset --hard`, { session: "c-tool-off", env: { DODD_LESSONS_TOOL: "0" } });
  check("combined: DODD_LESSONS_TOOL=0 still enforces git guard deny (and skips lesson text)",
    combToolOff.status === 0 &&
    combToolOff.out?.hookSpecificOutput?.permissionDecision === "deny" &&
    !combToolOff.out?.hookSpecificOutput?.additionalContext,
    combToolOff.stdout);
  const combLessonsOff = runCombined(`git -C ${JSON.stringify(core)} reset --hard`, { session: "c-lessons-off", env: { DODD_LESSONS: "0" } });
  check("combined: DODD_LESSONS=0 still enforces git guard deny",
    combLessonsOff.status === 0 && combLessonsOff.out?.hookSpecificOutput?.permissionDecision === "deny",
    combLessonsOff.stdout);
  const combGuardOff = runCombined(`git -C ${JSON.stringify(core)} reset --hard`, { session: "c-guard-off", env: { DODD_GIT_GUARD: "0" } });
  check("combined: DODD_GIT_GUARD=0 allows git command while still injecting plain lesson",
    combGuardOff.status === 0 &&
    !combGuardOff.out?.hookSpecificOutput?.permissionDecision &&
    /Plain lesson for git reset/.test(combGuardOff.out?.hookSpecificOutput?.additionalContext ?? ""),
    combGuardOff.stdout);
  check("combined: DODD_LESSONS_TOOL=0 + DODD_GIT_GUARD=0 emits nothing",
    allowed(runCombined(`git -C ${JSON.stringify(core)} reset --hard`, { env: { DODD_LESSONS_TOOL: "0", DODD_GIT_GUARD: "0" } })));
  check("combined: DODD_LESSONS_TOOL=0 on non-git command emits nothing",
    allowed(runCombined("ls -la", { env: { DODD_LESSONS_TOOL: "0" } })));

  // Precedence: a deny of the git guard or the outward-text guard ends the check, so no lesson is read after it
  const combGitDenyLessonAsk = runCombined(`git -C ${JSON.stringify(core)} commit -m "ask-marker"`, { session: "c-gd-la" });
  check("combined: git deny beats lesson ask",
    combGitDenyLessonAsk.out?.hookSpecificOutput?.permissionDecision === "deny" &&
    /worktree|protected/i.test(combGitDenyLessonAsk.out?.hookSpecificOutput?.permissionDecisionReason ?? ""),
    combGitDenyLessonAsk.stdout);
  const combOutwardLessonDeny = runCombined(`gh pr create --repo dodd-zone/dodd --title deny-marker --body-file ${JSON.stringify(bodyFile)}`, { session: "c-ga-ld" });
  check("combined: the outward-text deny comes before a lesson's deny",
    combOutwardLessonDeny.out?.hookSpecificOutput?.permissionDecision === "deny" &&
    /outward-text guard/.test(combOutwardLessonDeny.out?.hookSpecificOutput?.permissionDecisionReason ?? ""),
    combOutwardLessonDeny.stdout);
  const combOutwardLessonAsk = runCombined(`gh pr create --repo dodd-zone/dodd --title ask-marker --body-file ${JSON.stringify(bodyFile)}`, { session: "c-ga-la" });
  check("combined: the outward-text deny beats a lesson's ask",
    combOutwardLessonAsk.out?.hookSpecificOutput?.permissionDecision === "deny" &&
    /outward-text guard/.test(combOutwardLessonAsk.out?.hookSpecificOutput?.permissionDecisionReason ?? "") &&
    !/ask-git/.test(combOutwardLessonAsk.out?.hookSpecificOutput?.permissionDecisionReason ?? ""),
    combOutwardLessonAsk.stdout);
  const outwardOff = runCombined(`gh pr create --repo dodd-zone/dodd --title ask-marker --body-file ${JSON.stringify(bodyFile)}`, { session: "c-og-off", env: { DODD_OUTWARD_GUARD: "0" } });
  check("combined: DODD_OUTWARD_GUARD=0 turns the outward-text guard off and keeps the lesson's ask",
    outwardOff.out?.hookSpecificOutput?.permissionDecision === "ask" &&
    !/outward-text guard/.test(outwardOff.out.hookSpecificOutput.permissionDecisionReason));

  // Fault isolation: missing workspace and corrupt activation state still enforce git guard; bad JSON fails open
  const combNoWs = runCombined("git commit -m x", { cwd: core, env: { DODD_HOME: path.join(tmp, "nowhere"), DODD_PROTECTED_PATHS: core } });
  check("combined: missing workspace still enforces DODD_PROTECTED_PATHS deny",
    combNoWs.status === 0 && combNoWs.out?.hookSpecificOutput?.permissionDecision === "deny",
    combNoWs.stdout + combNoWs.stderr);
  const actFile = path.join(ws, ".dodd", "lessons", "activations.json");
  const savedAct = fs.readFileSync(actFile, "utf8");
  fs.writeFileSync(actFile, "{corrupt json");
  const combCorrupt = runCombined(`git -C ${JSON.stringify(core)} reset --hard`, { session: "c-corrupt" });
  fs.writeFileSync(actFile, savedAct);
  check("combined: corrupt lesson activations.json still enforces git guard deny",
    combCorrupt.status === 0 && combCorrupt.out?.hookSpecificOutput?.permissionDecision === "deny",
    combCorrupt.stdout + combCorrupt.stderr);
  check("combined: malformed JSON on stdin fails open (exit 0, no stdout)",
    allowed(runCombined("", { raw: "{not json git" })));
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exitCode = 1;
