// Two tables for Dodd's guard, each row judged for Claude Code, Codex and Antigravity: ordinary calls that pass, and calls
// that are stopped. Everything runs on a made-up workspace with made-up homes and a made-up release hold; no command runs.
//
//   node plugins/dodd/hooks/guard-forms.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appendNotice } from "../../../packages/core-lib/src/notices.mjs";
import { runAgyHook } from "./agy-hook.mjs";
import { runCodexHook } from "./codex-hook.mjs";
import { evaluateGitGuard } from "./git-guard.mjs";
import { answerInTime, needsClock } from "./guard-clock.mjs";
import { plainEscapes } from "./guard-shell.mjs";
import { runLessons } from "./lessons-hook.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-guard-forms-")));
const slash = (p) => p.replaceAll("\\", "/");
const ws = path.join(root, "org", "ws");
const W = slash(ws);
let pass = 0;
let total = 0;
function check(name, wrong) {
  total++;
  if (!wrong.length) pass++;
  console.log(`${wrong.length ? "FAIL" : "OK  "} ${name}${wrong.length ? `\n       ${wrong.slice(0, 12).join("\n       ")}` : ""}`);
}
const put = (file, text = "x") => {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof text === "string" ? text : JSON.stringify(text, null, 2));
  return slash(full);
};

const env = {
  ...process.env, DODD_HOME: ws, JARVIS_HOME: "", DODD_LESSONS: "", DODD_LESSONS_TOOL: "", DODD_HARNESS: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1", DODD_GIT_GUARD: "", DODD_OUTWARD_GUARD: "0", DODD_CHECKPOINT: "0",
  CLAUDE_CONFIG_DIR: path.join(root, "claude-home"), CODEX_HOME: path.join(root, "codex-home"), AGY_HOME: path.join(root, "agy-home"),
};
Object.assign(process.env, env);

/** What each harness's hooks answer to one call: "pass", "ask" or "deny". */
const AGENTS = {
  claude: (tool_name, tool_input, cwd) => {
    const input = { session_id: "gf", hook_event_name: "PreToolUse", cwd, tool_name, tool_input };
    const git = /^(?:Bash|PowerShell)$/.test(tool_name) ? evaluateGitGuard(input)?.decision : "";
    return git || runLessons("tool", input, { env, guardsOnly: true })?.hookSpecificOutput?.permissionDecision || "pass";
  },
  codex: (tool_name, tool_input, cwd) => {
    const out = runCodexHook("tool", { session_id: "gf", hook_event_name: "PreToolUse", cwd, tool_name, tool_input }, { env, ws });
    return (out && JSON.parse(out).hookSpecificOutput.permissionDecision) || "pass";
  },
  antigravity: (tool_name, tool_input, cwd) => runAgyHook("pre-tool-use", { conversationId: "gf", workspacePaths: [cwd], toolCall: { name: "run_command", args: { CommandLine: tool_input.command, Cwd: cwd } } }, env)?.decision ?? "pass",
};
/** Judge each command for the agents (all three unless said) and list those with another answer. */
function rows(name, want, commands, { tool = "Bash", cwd = ws, agents = Object.keys(AGENTS) } = {}) {
  const wrong = [];
  for (const command of commands) {
    for (const agent of agents) {
      const got = AGENTS[agent](tool, { command }, cwd);
      if (got !== want && !(want === "pass" && got === "allow")) wrong.push(`${agent} ${got}: ${JSON.stringify(command.length > 260 ? `${command.slice(0, 260)}...` : command)}`);
    }
  }
  check(`${want === "deny" ? "stopped" : "passes"}: ${name}`, wrong);
}

try {
  fs.mkdirSync(path.join(ws, ".dodd", "jobs"), { recursive: true });
  put("org/ws/dodd.config.yaml", "{}\n");
  put("org/ws/content/a.md");
  put("org/ws/src/a.ts");
  put("org/ws/.dodd/decisions/d-1.json", "{}");
  put("org/versions/dodd-core@1.0.0/plugins/dodd/hooks/lessons-hook.mjs");
  fs.symlinkSync(path.join(root, "org", "versions", "dodd-core@1.0.0"), path.join(root, "org", "dodd-core"), "junction");
  put("org/packages/p1/dodd.pack.yaml");
  put("org/packages/notes/a.md");
  fs.mkdirSync(path.join(root, "trial", ".dodd"), { recursive: true });
  const T = slash(path.join(root, "trial"));
  const wt = path.join(root, ".wt", "core");
  put(".wt/core/src/app/api/lessons/route.ts");

  // ---------------------------------------------------------------- stopped
  rows("the whole state folder, whatever runs before the program", "deny", [
    "timeout 60 rm -rf .dodd", "timeout -k 5 60s rm -rf .dodd", "sudo -n rm -rf .dodd", "sudo -u me rm -rf .dodd", "nice -n 5 rm -rf .dodd", "env -i rm -rf .dodd", "env A=1 rm -rf .dodd", "nohup rm -rf .dodd &", "time rm -rf .dodd", "stdbuf -oL rm -rf .dodd", "npx rimraf .dodd", "npx -y rimraf .dodd", "pnpm dlx rimraf .dodd",
    "clean() { rm -rf .dodd; }; clean", "case $1 in all) rm -rf .dodd;; esac", "while true; do rm -rf .dodd; done", "sleep 1 & rm -rf .dodd", "ls .dodd | xargs -I{} rm -rf .dodd",
  ]);
  rows("the whole state folder, moved, packed away or written over", "deny", [
    "mv --target-directory=/tmp .dodd", "mv -t /tmp .dodd", "tar -czf x.tgz --remove-files .dodd", "zip -rm x.zip .dodd", "rsync -a --remove-source-files .dodd/ /tmp/x/", "rsync -a --delete /tmp/x/ .dodd/", "cp -r /tmp/x/. .dodd", "cp -r /tmp/x/* .dodd/", "cp -r /tmp/x/.dodd .", "tar -xzf b.tgz .dodd", "chmod -R 000 .dodd", "chown -R x .dodd", "rclone sync /tmp/x .dodd",
  ]);
  rows("parts of it that are not written out", "deny", [
    "rm -rf .dodd/$d", "rm -rf .dodd/{lessons,jobs}", "rm -rf .dodd/{a,activation}/x", 'while read d; do rm -rf ".dodd/$d"; done < list', 'for d in $(ls .dodd); do rm -rf ".dodd/$d"; done', "rm -rf .dodd/l*/x",
    "for d in a b c d e f g h lessons; do rm -rf .dodd/$d; done", `for d in ${Array.from({ length: 90 }, (_, i) => `x${i}`).join(" ")} lessons; do rm -rf .dodd/$d; done`, "for a in x lessons; do for b in 1 2 3; do rm -rf .dodd/$a/$b; done; done", "for a in 1 2 3 4 5 6 7 8 9; do echo $a; done; for b in 1 2 3 4 5 6 7 8 lessons; do rm -rf .dodd/$b; done",
    'D="$PWD/.dodd"; rm -rf "$D/lessons"', 'D="$PWD"/.dodd; rm -rf $D', "D=${D:-.dodd}; rm -rf $D", "rm -rf ${D:-.dodd}", "R=.; D=$R/.dodd; rm -rf $D/lessons", "cp x.json .dodd/$KIND/",
  ]);
  rows("a text for a shell", "deny", [
    "bash -euo pipefail -c 'rm -rf .dodd'", "bash -o pipefail -c 'D=.dodd; rm -rf $D/lessons'", "bash -lc 'rm -rf .dodd'", "echo 'rm -rf .dodd/lessons' | bash", "echo 'rm -rf .dodd' | sh -s", "printf 'rm -rf .dodd\\n' | bash", "bash <<< 'rm -rf .dodd'", "bash -c $'rm -rf .dodd'", "eval rm -rf .dodd", "D=.dodd; eval \"rm -rf $D\"", "trap 'rm -rf .dodd' EXIT", "find . -maxdepth 1 -exec bash -c 'rm -rf .dodd' \\;",
    "timeout 5 bash -c 'rm -rf .dodd'", "cat <<'E' | bash\nrm -rf .dodd\nE", "bash <<'E' > log.txt\nrm -rf .dodd\nE",
  ]);
  rows("the state folder by a list that names no file", "deny", [
    "find .dodd -type f -mtime +30 -delete", "find .dodd -type f -size +1M -delete", "find .dodd -mmin +60 -exec rm {} +", "find .dodd -newer x -delete", "find .dodd -maxdepth 1 -type f -mtime +7 -delete", `find ${W} -type f -mtime +30 -delete`, "find . -type f -atime +30 -delete", "cd .dodd && find . -size 0 -delete", "find .dodd/decisions -mtime +30 -delete", "find .dodd -maxdepth 1 -type f -delete", "cd .dodd && find . -maxdepth 1 -type f -size 0 -delete", "find . -maxdepth 1 -mtime +7 -exec rm -rf {} +", "find . -maxdepth 2 -type f -mtime +7 -delete", "find . -maxdepth 1 ! -type f | xargs rm -rf", "find . -maxdepth 1 -type f -o -type d | xargs rm -rf", "find . -maxdepth 1 -type f -maxdepth 9 | xargs rm", "find . -maxdepth 1 ! -type f -mtime +3 -exec rm -rf {} +", "find . -maxdepth 1 -not -type f -mtime +3 | xargs rm -rf", "find .claude -maxdepth 1 -type f | xargs rm", "find .claude -maxdepth 1 -type f -mtime +3 -delete",
    "find .dodd -type f -mtime +30 | xargs rm", "find . -type f -mtime +30 | xargs rm", "find .dodd -type f -size +1M -print0 | xargs -0 rm -f",
  ]);
  rows("... in PowerShell", "deny", [
    "Get-ChildItem .dodd -Recurse -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item", "gci .dodd -Recurse | ? Length -gt 1MB | ri", "Get-ChildItem .dodd -Recurse -File | Remove-Item",
  ], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("a list that says which files, or of another folder", "pass", [
    "find .dodd/jobs -type f -mtime +30 -delete", "find .dodd -name '*.log' -mtime +30 -delete", "find .dodd -path '*/jobs/*' -mtime +30 -delete", "find .dodd -type d -empty -delete", "find . -maxdepth 1 -type f -size 0 -delete", "find . -maxdepth 1 -type f -mtime +7 -delete", "find . -maxdepth 1 -type f -mtime +7 | xargs rm", "find .dodd -type f -mtime +30", "find .dodd -type f -size +1M | wc -l", "find src -type f -mtime +30 -delete", "find /tmp/x -size 0 -delete", "find . -path ./.dodd -prune -o -type f -mtime +30 -exec rm {} +", "find .dodd/orchestration -mtime +7 | xargs rm -f", "find . -name '*.log' -mtime +7 | xargs rm",
  ]);
  rows("... in PowerShell", "pass", ["Get-ChildItem .dodd -Recurse -Filter *.log | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item", "Get-ChildItem .dodd/jobs -File | Where-Object { $_.LastWriteTime -lt $d } | Remove-Item", "Get-ChildItem .dodd | Where-Object { $_.Name -like '*.log' -and $_.Length -gt 5 } | Remove-Item", "Get-ChildItem .dodd -File | Sort-Object Length", "Get-ChildItem . -File | Where-Object { $_.Length -eq 0 } | Remove-Item", "Get-ChildItem .dodd | ? { $_ -like '*.log' -and $_.Length -gt 1 } | ri", "Get-ChildItem . -File | Remove-Item"], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("files that find hands on by their age only", "deny", [
    "find .dodd -mtime +3 -exec sh -c 'rm \"$1\"' _ {} \\;",
    "find .dodd -mtime +3 -exec sh -c 'rm -f \"$@\"' _ {} +",
    "find .dodd -mtime +3 -exec bash -c 'for f; do rm \"$f\"; done' _ {} +",
    "find .dodd -mtime +3 -exec ls {} \\; -exec rm {} \\;",
    "find .dodd -mtime +3 -exec truncate -s0 {} +",
    "find .dodd -mtime +3 | xargs truncate -s0",
    "find .dodd -mtime +3 -exec sh -c 'rm {}' \;",
    "find .dodd -mtime +3 | parallel rm",
    "find .dodd -mtime +3 | parallel -j 4 'rm {}'",
    "find .dodd -mtime +3 | while read f; do rm \"$f\"; done",
    "find .dodd -mtime +3 -print0 | while IFS= read -r -d '' f; do echo \"$f\"; rm -f \"$f\"; done",
    "while read -r f; do rm \"$f\"; done < <(find .dodd -mtime +3)",
    "for f in $(find .dodd -mtime +3); do rm \"$f\"; done",
    "for f in `find .dodd -mtime +3`; do for i in 1 2; do echo $i; done; : > $f; done",
  ]);
  rows("files that stand behind the command of parallel", "deny", [
    "parallel 'test -d {} && rm -rf {}' ::: .dodd",
    "parallel 'echo {} && rm -rf {}' ::: .dodd/decisions .dodd/lessons",
    "parallel 'cd {} && rm -rf *' ::: .dodd",
    "parallel sh -c 'rm -rf {}' ::: .dodd",
    "parallel mv {} /tmp/x ::: .dodd",
    "parallel --halt now,fail=1 rm -rf ::: .dodd",
    "parallel ': > {}' ::: .dodd/decisions/d-1.json",
  ]);
  rows("... with nothing protected", "pass", ["parallel 'test -d {} && rm -rf {}' ::: dist build", "parallel --halt now,fail=1 gzip ::: .dodd/logs/a.log", "find .dodd/logs -mtime +3 | parallel 'gzip {} && rm -f {}'", "echo parallel .dodd", "parallel 'cd {} && ls' ::: src; rm -rf dist"]);
  rows("tests of find that don't say which files", "deny", [
    "find .dodd -path '*' -mtime +3 -delete",
    "find . -path '*/.dodd/*' -mtime +3 -delete",
    "find .dodd -empty -o -mtime +3 -delete",
    "find .dodd \\( -name '*.tmp' -o -mtime +3 \\) -delete",
    "find .dodd ! -name x -delete",
    "find .dodd -delete -name '*.tmp'",
    "find -L .dodd -mtime +3 -delete",
    "find . -not -path './.git/*' -mtime +3 -delete",
  ]);
  rows("the same with files that are named, in another folder, or only read", "pass", [
    "find .dodd -mtime +3 -exec sh -c 'cat \"$1\"' _ {} \\;",
    "find .dodd -mtime +3 -exec sh -c 'grep -q x \"$1\" > \"$OUT\"' _ {} \\;",
    "find .dodd -mtime +3 | while read f; do echo \"$f\"; done; rm -rf dist",
    "find .dodd -name '*.tmp' | while read f; do rm \"$f\"; done",
    "find .dodd -mtime +3 | while read f; do [[ $f == *.log ]] && rm \"$f\"; done",
    "find .dodd -name '*.tmp' -exec truncate -s0 {} +",
    "find .dodd/logs -mtime +3 | while read f; do rm \"$f\"; done",
    "for f in $(find src -mtime +3); do rm \"$f\"; done",
    "find .dodd -path '*/logs/*' -mtime +3 -delete",
    "find .dodd \\( -name '*.tmp' -o -name '*.log' \\) -mtime +3 -delete",
    "find .dodd \\( -type f -o -type l \\) -name '*.tmp' -delete",
    "find . -name node_modules -prune -o -type f -name '*.bak' -delete",
    "find .dodd/jobs -empty -delete",
  ]);
  rows("... in PowerShell", "deny", [
    "gci .dodd | ? { $_.LastWriteTime -lt $d } | % { ri $_ }",
    "Get-ChildItem .dodd -Recurse | Where-Object { $_.LastWriteTime -lt $d } | ForEach-Object { Remove-Item $_.FullName }",
    "gci .dodd | ? { $_.Length -gt 5 } | ? { $_.LastWriteTime -lt $d } | % { ri $_ }",
    "gci .dodd | ? Length -gt 5 | % { ri $_ }",
    "gci .dodd | sort LastWriteTime | % { ri $_ }",
  ], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("... in a folder that isn't written out", "deny", [
    "cd .dodd; gci (Get-Location) | sort LastWriteTime | % { ri $_ }",
    "gci (Join-Path $PWD .dodd) | sort LastWriteTime | % { ri $_ }",
    "cd .dodd; gci d* | ? { $_.LastWriteTime -lt $d } | % { ri $_ -Recurse }",
  ], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("... by a name, or in another folder", "pass", [
    "gci .dodd | ? { $_.LastWriteTime -lt $d } | % { $_.Name }",
    "gci (Join-Path $PWD dist) | sort Name | % { ri $_ }",
    "gci .dodd/logs | ? { $_.LastWriteTime -lt $d } | % { ri $_ }",
    "gci .dodd | ? { $_.Name -like '*.tmp' } | % { ri $_ }",
    "gci .dodd | ? { $_.LastWriteTime -lt $d } | % { $_.Name }; gci src | % { ri $_ }",
  ], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("a find that leaves out the state folder by its name, or all that is hidden", "pass", [
    "find . -mindepth 1 -maxdepth 1 ! -name .git ! -name .dodd -exec rm -rf {} +",
    "find . -name node_modules -prune -o -name .dodd -prune -o -name '*.log' -delete",
    "find . \\( -name .git -o -name .dodd \\) -prune -o -type f -name '*.bak' -exec rm {} +",
    "find . \\( -name .git -o -name .dodd \\) -prune -o -type f -mtime +3 -exec rm {} \\;",
    "find . -type f -name '*.tmp' ! -name '.dodd*' -delete",
    "find . -type f -not -path '*/.*' -mtime +3 -delete",
    "find . -type f -exec sed -i.bak s/a/b/ {} \\; -exec rm {}.bak \\;",
    "find . -path ./.dodd -prune -o -type f -print | while read f; do rm \"$f\"; done",
    "find . -type f -not -path '*/.*' | while read f; do rm \"$f\"; done",
    "find .dodd -type f -path '*/jobs/*' | while read f; do rm \"$f\"; done",
    "find . -maxdepth 1 -type f | xargs -I{} mv {} old/",
  ]);
  rows("... but not where that doesn't spare it", "deny", [
    "find . -name .dodd -prune -o -type f -mtime +3 -delete",
    "find . -maxdepth 2 ! -name .dodd -exec rm -rf {} +",
    "find . -maxdepth 2 -name .dodd -prune -o -exec rm -rf {} +",
    "find . -name .dodd -prune -exec rm -rf {} +",
    "find . \\( -name .dodd -prune \\) -exec rm -rf {} +",
    "find .dodd -maxdepth 1 -type f | xargs rm",
  ]);
  // `-delete` looks at a folder after what it holds, so a prune beside it leaves nothing out.
  rows("a find that takes the state folder itself, or all that is in it", "deny", [
    "find . -mindepth 1 -maxdepth 1 -exec rm -rf {} +",
    "find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +",
    "find . -maxdepth 1 ! -name .git ! -name . -exec rm -rf {} \\;",
    "find . -mindepth 1 -maxdepth 1 -type d -exec rm -r {} \\;",
    "find . -mindepth 1 -maxdepth 1 -exec mv {} /tmp/x \\;",
    "find . -mindepth 1 ! -path './.dodd/*' -exec rm -rf {} +",
    "find . -type f ! -path ./.dodd -delete",
    "find . -type f ! \\( -path './.git/*' -o -path '*/.dodd' \\) -mtime +3 -delete",
    "find . ! \\( ! -path ./.dodd \\) -exec rm -rf {} +",
    "find . -mindepth 1 -maxdepth 1 -iname '.DODD' -exec rm -rf {} +",
    "find . ! ! -path './.dodd/*' -type f -delete",
    "find ../.. -mindepth 1 -maxdepth 1 ! \\( -name .git -o -name .dodd \\) -exec rm -rf {} +",
    "find . -path ./.dodd -prune -o -type f -mtime +3 -delete",
    "find . -type f ! -path './.dodd/decisions/*' ! -path './.dodd/*.json' -delete",
  ]);
  // In a regex a `*` repeats what stands before it, and a depth that reaches into the folder takes the files there.
  const [repeated, part, onlyTop] = ["-regex './.dodd*'", "-path './.dodd/lessons/*'", "-mindepth 1 -maxdepth 1"];
  rows("a find with a regex, or with a depth that reaches into the state folder", "deny", [
    ["-type f !", repeated, "-delete"], [onlyTop, repeated, "-exec rm -rf {} +"], ["-maxdepth 3 -type f !", part, "-delete"],
  ].map((tests) => ["find .", ...tests].join(" ")));
  rows("a find that takes neither the state folder nor what is in it", "pass", [
    "find . -mindepth 1 -maxdepth 1 ! \\( -name .git -o -name .dodd \\) -exec rm -rf {} +",
    "find . -mindepth 1 -maxdepth 1 -not \\( -name .git -o -name .dodd \\) -exec rm -rf {} +",
    "find . -mindepth 1 -maxdepth 1 \\( -name .git -o -name .dodd \\) -prune -o -exec rm -rf {} +",
    "find . -type f ! -path './.dodd/*' -mtime +30 -delete",
    "find . -type f -not -path '*/.dodd/*' -mtime +30 -exec rm {} +",
    "find . -maxdepth 1 -type f -exec rm {} +",
    "find . -type f ! -regex '\\./\\.dodd/.*' -mtime +30 -delete",
    "find . -mindepth 1 -maxdepth 1 ! -regex './.dodd*' -exec rm -rf {} +",
    "find . -maxdepth 3 -type f ! -path './.dodd/*' -delete",
    "cd /tmp/x && find . -maxdepth 3 -type f -delete",
    "find dist -mindepth 1 -maxdepth 1 -exec rm -rf {} +",
  ]);
  rows("a find that takes its start folders whole, in another folder", "pass", [
    "cd /tmp/x && find * -maxdepth 0 -exec rm -rf {} +",
    "cd /tmp/x && find * -maxdepth 0 ! -name keep -exec rm -rf {} +",
    "cd /tmp/x && find ./* -maxdepth 0 -type d -exec rm -rf {} +",
  ]);
  rows("... and one that takes the workspace whole", "deny", [
    "find * -maxdepth 0 -exec rm -rf {} +",
    "find . -maxdepth 0 -exec rm -rf {} +",
    "find . -maxdepth 0 -name . -exec rm -rf {} +",
  ]);
  rows("a find that asks for the state folder by its name, also from above the workspace", "deny", [
    "find .. -name .dodd -exec rm -rf {} +",
    "find ../.. -type d -iname .DODD -prune -exec rm -rf {} \\;",
    "find .. -path '*/.dodd*' -delete",
    "find . -path './.dodd*' -type f -delete",
  ]);
  rows("... and one that asks for another folder, or for one file", "pass", [
    "find .. -name node_modules -prune -exec rm -rf {} +",
    "find .. -path '*/.dodd/logs/*' -mtime +3 -delete",
    "find . -path './dist*' -delete",
    "find .. -name .dodd -exec ls {} +",
  ]);
  rows("... and one in another folder", "pass", [
    "find .. -maxdepth 1 -name .dodd -exec rm -rf {} +",
    "cd /tmp/x && find . -name .dodd -exec rm -rf {} +",
  ], { agents: ["claude"] });
  rows("a list of find that takes the state folder", "deny", [
    "find . -mindepth 1 -maxdepth 1 ! -name content -print0 | xargs -0 rm -rf",
    "find . -maxdepth 1 -mindepth 1 -not -name content -not -name .git | xargs rm -rf",
    "find -type f | xargs rm",
    "find . -type f ! -name .dodd | grep -v node_modules | xargs rm",
    "find . ! -name .dodd | head -50 | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 -type d -o -name '*.log' ! -name .dodd | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 ! -name content -o -name '*.log' | xargs rm -rf",
  ]);
  rows("... and one that leaves it out", "pass", [
    "find . -mindepth 1 -maxdepth 1 ! -name content ! -name .dodd -print0 | xargs -0 rm -rf",
    "find . -mindepth 1 -maxdepth 1 -name '*.log' -print0 | xargs -0 rm -rf",
    "find . -mindepth 1 -maxdepth 1 ! -name .dodd | grep -v content | xargs rm -rf",
    "find . -name '*.log' -o -name '*.tmp' | xargs rm -f",
    "find . -type d -name node_modules -o -name dist | xargs rm -rf",
    "find dist -mindepth 1 -maxdepth 1 ! -name keep -print0 | xargs -0 rm -rf",
    "find . -mindepth 1 -maxdepth 1 -type d ! -name content -print0 | xargs -0 rmdir",
    "find . -mindepth 1 -maxdepth 1 ! -name content -print0 | xargs -0 ls",
    "cd /tmp/x && find . -mindepth 1 -maxdepth 1 ! -name content -print0 | xargs -0 rm -rf",
  ]);
  rows("a list of find for a program that only shows its help or its version", "pass", [
    "find . | xargs mv --version",
    "find . | xargs rm --help",
    "find . -mindepth 1 -maxdepth 1 ! -name content -print0 | xargs -0 mv --version",
    "find . -type f ! -name '*.md' | xargs rm --version",
    "find . -name .dodd | xargs rm --help",
  ]);
  rows("... and every other form of it", "deny", [
    "find . | xargs rm -- --help",
    "find . | xargs -- rm -- --version",
    "find . | xargs rm -rf -- --help",
    "find . | xargs rm --help -rf",
    "find . | xargs rm '--help '",
    "find . | xargs rm --helpx",
    "find . | xargs rm ,--help",
    `find . ${"1 ".repeat(60)}| xargs rm --helpx`,
    "find . | xargs -I--help rm --help",
    "find . | xargs -I --version rm --version",
    "find . | xargs -I{} rm {} --help",
    "find . | xargs -n1 mv -t --help",
    "find . | xargs -n 2 mv --backup --version",
    "find . | xargs -0 -I-- rm --help",
    "find . | xargs ./rm --help",
    "find . | xargs sh -c 'rm \"$@\"' --help",
    "find . | xargs sh -c 'rm \"$@\" --help' _",
    "find . | xargs rm --help; find . | xargs rm -rf",
    "find . | xargs rm -rf; find . | xargs rm --help",
    "find . | xargs rm --help\nfind . | xargs rm -rf",
    "find . | xargs rm --help | xargs rm -rf",
    "PATH=.; find . | xargs rm --help",
    "xargs() { rm -rf .dodd; }; find . | xargs rm --help",
    "find . -delete | xargs rm --help",
    "find . -exec rm -rf {} + | xargs rm --help",
    "PATH=. bash -c 'find . | xargs rm --help'",
  ]);
  rows("a list of find from which a grep takes other names", "deny", [
    "find . -mindepth 1 -maxdepth 1 | grep -v content | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 | grep -vE 'content|src' | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 | grep -v -e content -e src | xargs -I{} mv {} /tmp/y",
    "find . -type f | grep -v '\\.md$' | sort | xargs rm -f",
    "find . -mindepth 1 -maxdepth 1 | grep -v 'content|.dodd' | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 | grep -v '.dodd/' | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 | grep .dodd | xargs rm -rf",
  ]);
  rows("... and one from which it takes the state folder, or nobody can say", "pass", [
    "find . -mindepth 1 -maxdepth 1 | grep -vE 'content|\\.dodd' | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 | grep -v content | grep -v .dodd | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 | grep -v 'content\\|.dodd' | xargs rm -rf",
    "find . -type f | grep -v '/\\.' | xargs rm",
    "find . -type f | grep '\\.orig$' | xargs rm",
    "find . -type f | grep -vf keep.txt | xargs rm",
    "find . -type f | grep -v \"$KEEP\" | xargs rm",
    "find dist -mindepth 1 -maxdepth 1 | grep -v keep | xargs rm -rf",
    "find . -type f | grep -v content | xargs wc -l",
  ]);
  rows("... and one that still holds the workspace itself, a folder above it, or paths in another form", "deny", [
    `find ${W} -maxdepth 1 | grep -v .dodd | xargs rm -rf`,
    "find .. -mindepth 1 -maxdepth 1 | grep -v .dodd | xargs rm -rf",
    "find ../ws -type d | grep -v .dodd | xargs rm -rf",
    "find . -maxdepth 1 | grep -v .dodd | xargs realpath | xargs rm -rf",
    "find . -mindepth 1 -maxdepth 1 -printf '%P\\n' | grep -v ./.dodd | xargs rm -rf",
    "cd .dodd; find . -type f | grep -v .dodd | xargs rm",
    "cd \"$X\"; find . -mindepth 1 -maxdepth 1 | grep -v .dodd | xargs rm -rf",
    "find . -type f | grep -v .dodd | xargs realpath | xargs dirname | xargs rm -rf",
    "find -L . -type f | grep -v .dodd | xargs rm",
  ]);
  rows("a loop that deletes the folders of a find", "deny", [
    "find . -mindepth 1 -maxdepth 1 ! -name content | while read -r f; do rm -rf \"$f\"; done",
    "find . -mindepth 1 -maxdepth 1 | grep -v content | while read -r f; do rm -rf \"$f\"; done",
    "for f in $(find . -mindepth 1 -maxdepth 1 ! -name content); do rm -rf \"$f\"; done",
  ], { agents: ["claude"] });
  rows("... and one that is fed through a filter", "deny", ["while read -r f; do rm -rf \"$f\"; done < <(find . -mindepth 1 -maxdepth 1 | grep -v content)"], { agents: ["claude"] });
  rows("... and one that leaves the state folder out", "pass", [
    "while read -r f; do rm -rf \"$f\"; done < <(find . -mindepth 1 -maxdepth 1 | grep -v .dodd)",
    "find . -mindepth 1 -maxdepth 1 | while read -r f; do\n  case \"$f\" in ./dist) rm -rf \"$f\";; esac\ndone",
    "while read -r f; do mv \"$f\" /tmp/y; done < <(find . -type f | grep '\\.txt$')",
    "find . -mindepth 1 -maxdepth 1 ! -name content ! -name .dodd | while read -r f; do rm -rf \"$f\"; done",
    "find . -mindepth 1 -maxdepth 1 -name '*.tmp' | while read -r f; do rm -rf \"$f\"; done",
    "find . -type d -name node_modules -prune | while read -r d; do rm -rf \"$d\"; done",
    "find . -mindepth 1 -maxdepth 1 | while read -r f; do if [ \"$f\" = ./dist ]; then rm -rf \"$f\"; fi; done",
    "cd /tmp/x && find . -mindepth 1 -maxdepth 1 ! -name content | while read -r f; do rm -rf \"$f\"; done",
  ], { agents: ["claude"] });
  rows("a loop over files of another folder, or of files that a test names", "pass", [
    "cd /tmp/x && for f in $(find . -type f); do rm \"$f\"; done",
    "cd /tmp/x && find . -type f | while read f; do mv \"$f\" /tmp/y/; done",
    "cd content && find . -type f -mtime +3 | while read f; do echo \"$f\"; rm \"$f\"; done",
  ], { agents: ["claude"] });
  rows("a loop over files that a test names", "pass", [
    "for f in $(find . -type f | head -5); do rm \"$f\"; done",
    "while read -r f; do rm -f \"$f\"; done < <(find . -type f | grep '\\.orig$')",
    "find . -type f | while read f; do if [ \"${f##*.}\" = \"log\" ]; then rm \"$f\"; fi; done",
    "find . -type f | while read f; do ext=\"${f##*.}\"; if [ \"$ext\" = \"log\" ]; then rm \"$f\"; fi; done",
    "find . -type f | while read f; do b=$(basename \"$f\"); [ \"$b\" = \"x.tmp\" ] && rm \"$f\"; done",
    "for f in $(find . -maxdepth 1 -type f); do mv \"$f\" old/; done",
    "ls -d */ | while read d; do rm -rf \"$d\"; done",
    "printf '%s\\n' a b | while read f; do rm -f \"$f\"; done; ls",
    "(find . -type f | while read f; do echo \"$f\"; done); for f in *.tmp; do rm -f \"$f\"; done",
  ]);
  rows("a loop in or above the state folder", "deny", ["cd .dodd && for f in $(find . -mtime +3); do rm \"$f\"; done", "cd .. && find ws -type f | while read f; do rm \"$f\"; done", "find . -type f | while read f; do s=$(stat -c %s \"$f\"); [ \"$s\" = 0 ] && rm \"$f\"; done"], { agents: ["claude"] });
  rows("a list of PowerShell that names no folder", "deny", [
    "Get-ChildItem -Force | Remove-Item -Recurse -Force",
    "gci | ri -r -fo",
    "Get-ChildItem -Directory | Remove-Item -Recurse",
    "Get-ChildItem -Depth 1 -Recurse | Remove-Item -Recurse",
  ], { tool: "PowerShell" });
  rows("... and one that takes only some names", "pass", [
    "Get-ChildItem -File | Remove-Item",
    "Get-ChildItem -Recurse -Include *.log,*.tmp | Remove-Item",
    "Get-ChildItem -Recurse -Include '*.log', '*.tmp' -File | Remove-Item -Force",
    "Get-ChildItem -Force -Exclude .dodd,.git | Remove-Item -Recurse -Force",
    "Get-ChildItem -Path:dist | Remove-Item -Recurse",
    "Get-ChildItem -Recurse -Filter *.log | Remove-Item",
    "Get-ChildItem -Force -Exclude .dodd | Remove-Item -Recurse -Force",
    "Get-ChildItem | Where-Object Name -like 'tmp*' | Remove-Item -Recurse",
    "Get-ChildItem dist | Remove-Item -Recurse",
    "Get-ChildItem -Force | Select-Object Name",
  ], { tool: "PowerShell" });
  rows("a list of PowerShell with files only, or without the state folder", "pass", [
    "Get-ChildItem . -File | Where-Object { $_.LastWriteTime -lt $d } | ForEach-Object { Remove-Item $_.FullName }",
    "Get-ChildItem . -Include *.log,*.tmp -Recurse | Where-Object { $_.Length -gt 1MB } | ForEach-Object { Remove-Item $_.FullName }",
    "Get-ChildItem . -Exclude .dodd,.git | Sort-Object Length | ForEach-Object { Remove-Item $_.FullName -Recurse }",
  ], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("... of the state folder itself", "deny", [
    "Get-ChildItem .dodd -File | Where-Object { $_.LastWriteTime -lt $d } | ForEach-Object { Remove-Item $_.FullName }",
    "Get-ChildItem . -Exclude .git | Sort-Object Length | ForEach-Object { Remove-Item $_.FullName -Recurse }",
    "Get-ChildItem . -Exclude .dodd | Out-Null; Get-ChildItem . | Sort-Object Length | ForEach-Object { Remove-Item $_.FullName -Recurse }",
  ], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("redirects without a space, and with a number in a variable", "deny", [
    "{fd}> /dev/null rm -rf .dodd",
    "{fd}>/dev/null rm -rf .dodd",
    "rm -rf .dodd&>x",
    "(&>.dodd/decisions/d-1.json)", "( &>.dodd/decisions/d-1.json )", "( >.dodd/decisions/d-1.json)", "ls && (&>.dodd/decisions/d-1.json ls)",
    "rm -rf .dodd&>>x",
  ]);
  rows("an escaped quote begins no string", "deny", [
    "echo it\\'s && rm -rf .dodd/decisions # it's",
    "echo it\\'s; rm -rf .dodd # it's",
    "echo \\\"; rm -rf .dodd # \"",
  ]);
  rows("a folder below one that isn't known", "deny", [
    "cd $D && cd a && rm -rf ws/.dodd",
    "cd $D && cd a\\'b && rm -rf ws/.dodd",
    "cd $D\\'x && rm -rf ws/.dodd",
    "cd \\\"$D\\\" && rm -rf ws/.dodd",
  ]);
  rows("a pipe of many folder changes", "deny", [
    "cd d0 | cd d1 | cd d2 | cd d3 | cd d4 | cd d5 | cd .dodd && rm -rf decisions",
  ]);
  rows("the same forms with nothing protected", "pass", [
    "{fd}> /dev/null ls .dodd",
    "ls .dodd&>x",
    "rm -rf dist&>x",
    "echo it\\'s && rm -rf dist # it's",
    "git commit -m 'it'\\''s the .dodd folder' && rm -rf dist",
    "cd $D && cd a && rm -rf dist",
    "cd a | cd b | cd c && rm -rf dist",
  ]);
  rows("a known folder behind one that isn't", "pass", ["cd $D && cd /tmp/x && rm -rf ws/.dodd"], { agents: ["claude"] });
  if (path.sep === "/") rows("a backslash as a separator in PowerShell", "deny", ["Remove-Item -Recurse .dodd\\decisions", "ri ..\\ws\\.dodd"], { tool: "PowerShell", agents: ["claude"] });
  rows("a file written by a redirect, wherever it stands", "deny", [
    "> .claude/settings.json", ">.claude/settings.json", "> .dodd/decisions/d-1.json", "2> .dodd/decisions/d-1.json", "cd .claude && > settings.json", "true; > .claude/settings.json", "A=1 > .claude/settings.json", "{ > .claude/settings.json; }", "exec > .claude/settings.json", "if > .claude/settings.json; then echo; fi", "> .claude/settings.json echo '{}'",
    "echo x >| .claude/settings.json", "echo x >|.claude/settings.json", "echo x>|.dodd/decisions/d-1.json", ">| .claude/settings.json", "echo x 2>| .claude/settings.json", "D=.claude; echo x >| $D/settings.json", "bash -c '> .claude/settings.json'", "bash -c 'echo x >| .claude/settings.json'",
    "echo x >& .claude/settings.json", "echo x >&.claude/settings.json", "echo x>&.claude/settings.json", "echo x &> .claude/settings.json",
    "> /dev/null rm -rf .dodd", "2>/dev/null rm -rf .dodd", "< /dev/null rm -rf .dodd", "> a > b rm -rf .dodd", "> a A=1 sudo rm -rf .dodd", "echo a\\>|rm -rf .dodd", "> ../dodd-core/x.mjs",
    ">| /dev/null rm -rf .dodd", "rm -rf >| /dev/null .dodd", "<> /dev/null rm -rf .dodd", "> .claude/settings.json cd src", "cd src > .claude/settings.json", "2>/dev/null cd src > .claude/settings.json", "echo x >& .claude/settings.json 2>&1", "trap '>&2 echo bye; rm -rf .dodd' EXIT", "bash -euo pipefail -c '>&2 echo hi; rm -rf .dodd'", "echo '>&2 echo hi; rm -rf .dodd' | bash", "bash <<< '>&2 echo hi; rm -rf .dodd'", "rm -rf '>&' .dodd", "cd .dodd; cd d0 | cd d1 | cd d2 | cd d3; rm -rf decisions", "cd .dodd; cd d0 & cd d1 & cd d2 & cd d3 & wait; rm -rf decisions", "cd .claude; cd d0 | cd d1 | cd d2 | cd d3; echo x > settings.json", "cd .dodd && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c; rm -rf decisions", "cd src; cd d0 | cd d1 | cd d2 | cd d3 | cd d4; rm -rf ../.dodd/decisions", `cd .dodd && ${"cd abc && ".repeat(18)}cd abc; rm -rf decisions`, "cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c; echo x > .claude/settings.json", "cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c && cd a\\'b\\'c; rm -rf .dodd", `${"cd abc && ".repeat(24)}ls; echo x > .claude/settings.json`, "cd $D && grep '>' a && rm -rf ws/.dodd", "cd $D && grep -c '>' a.md && mv ws/.dodd old", "2>/dev/null cd /tmp && ls & rm -rf .dodd", "echo '> a rm -rf .dodd' | bash", "ls . | xargs rm -rf '>'", "eval cp a .claude/settings.json '>&x'", "mv .dodd/jobs/a .dodd '>&'", "mv a .dodd '>'", "rm -rf '>' .dodd", "tee '<' .claude/settings.json", "echo 'tee '\\''<'\\'' .claude/settings.json' | bash", "eval echo x '>' .claude/settings.json", "bash -c 'echo '\\''>&2'\\''; rm -rf .dodd'", "trap 'grep -rn '\\''>&2'\\'' ops && rm -rf .dodd/decisions' EXIT", "bash -euo pipefail -c 'tee '\\''>&2'\\'' .claude/settings.json'", "2>/dev/null cd /tmp & rm -rf .dodd", "cd /tmp & rm -rf .dodd", "< a cd .. & mv .claude/settings.json x", "2>/dev/null cd $D | rm -rf .dodd/decisions", "2>/dev/null cd $D | cp a .claude/settings.json", "find . -maxdepth 1 \\! -type f -mtime +1 -exec rm -rf {} +", "cd content | rm -rf .dodd", "2>/dev/null cd content | mv a .claude/settings.json", "cd content && '2>&1' cd sub; rm -rf ../.dodd", "rm -rf >& .dodd", "rm -rf -- \">&\" .dodd", "mv '>&' .dodd x", "rm -rf '2>&1' .dodd",
  ]);
  rows("... of another file, or of none", "pass", [
    "> out.log", ">| out.log", "echo x >| out.log", "echo x >| .dodd/note.txt", "> .dodd/note.txt", "mytool >& .dodd/note.txt", "2>/dev/null ls .dodd", "< .claude/settings.json cat", "< .dodd/decisions/d-1.json jq .", "cat .claude/settings.json 2>&1 | head", "cat .claude/settings.json 2>&1 >&2", "ls .dodd >&2 | cat", "cat .claude/settings.json >| /tmp/copy.json", "diff <(cat .claude/settings.json) <(cat a)", "echo 'a >| .claude/settings.json'", 'echo "a >" | cat .claude/settings.json', "git log --format='%an <%ae>' | cat .claude/settings.json",
    "(cd ../packages/p1 && pnpm test 2>&1) | tail -5", "(cd ../dodd-core && git status 2>&1)", "(cd .dodd/decisions && ls 2>&1)", "cd ../dodd-core && diff <(git show a 2>&1) b", "cd ../dodd-core && for i in $(ls 2>&1); do echo $i; done", "cd ../dodd-core && git status 2>& 1", "{ cd ../dodd-core && git log 2>&1; }", "cd ../dodd-core > /dev/null && git status", "cd ../dodd-core 2>&1",
    "grep -rn '>&' ../dodd-core/plugins", "rg -n '2>&' ../dodd-core/ops", "grep -n '>&' .claude/settings.json", "BODY=$(cat <<'EOF'\n> .claude/settings.json is written here\nEOF\n)\necho \"$BODY\"", "BODY=$(cat <<'EOF'\n>.claude/settings.json is written here\n>> .dodd/decisions/d-1.json too\nEOF\n)", "BODY=$(cat <<'EOF'\nIt's here\n<summary>\n.claude/settings.json changed\nEOF\n)",
  ]);
  rows("a here-document in either order", "deny", [
    "cat > ../dodd-core/x.mjs <<'E'\nx\nE", "cat <<'E' > ../dodd-core/x.mjs\nx\nE", "cat <<E > ../dodd-core/x.mjs\nx\nE", "cat <<'E' | tee ../dodd-core/x.mjs\nx\nE", "cat <<'E' > .claude/settings.json\n{}\nE", `cat <<'E' > ${slash(env.CLAUDE_CONFIG_DIR)}/settings.json\n{}\nE`, "cat <<'E' > .dodd/decisions/d.json\n{}\nE",
    "cat <<'E' > ../packages/p1/a.md\nx\nE", "cat <<'E' && rm -rf .dodd\nx\nE", "cat << 'E' >> ../dodd-core/x.mjs\nx\nE",
  ]);
  rows("the installed Dodd, by any program", "deny", [
    "timeout 5 sed -i s/a/b/ ../dodd-core/x.mjs", "dd if=x of=../dodd-core/x.mjs", "patch ../dodd-core/x.mjs < p.diff", "cd ../dodd-core && patch -p1 < p.diff", "cd ../dodd-core && git apply p.diff", "git -C ../dodd-core apply p.diff", "echo x>../dodd-core/x.mjs", "echo x>>../dodd-core/x.mjs", "curl -o ../dodd-core/x.mjs https://example.test/x", "wget --output-document=../dodd-core/x.mjs https://example.test/x",
    "cd ../dodd-core && sed -i s/a/b/ x.mjs", "cd ../dodd-core && sed -i -e s/a/b/ x.mjs", "sed -i s/a/b/ ../dodd-core/x.mjs", "perl -pi -e s/a/b/ ../dodd-core/x.mjs", "run() { echo $1; shift; \"$@\" | head; }; run a rm ../dodd-core/x.mjs", "$TOOL ../dodd-core/x.mjs", "ls; (cat <<'E'; echo) | bash\nrm -rf ../dodd-core\nE",
    "mkdir ../dodd-core/new", "cp -r plugins ../dodd-core/", "mv x.mjs ../dodd-core/plugins/dodd/hooks/", "chmod -R u+w ../dodd-core", "sed -i s/a/b/ ../packages/p1/*.yaml", "echo x>.dodd/decisions/d.json", "cp d-1.json .dodd/decisions/", "mv settings.json .claude/",
  ]);
  rows("what only looks like a read", "deny", ["mv = .dodd /tmp/z", "chmod = .dodd/decisions/d-1.json", "cmake -E remove_directory -S .dodd", "ug --save-config=.dodd/decisions/d-1.json x", "certutil -encode a .dodd/decisions/d-1.json -hashfile", "uvx --index-strategy cat rimraf .dodd"]);
  rows("a PowerShell table whose path is changed", "deny", ["$p = @{\n  Path = '.dodd'\n  Recurse = $true\n}\nRemove-Item @p", "$t = @{\n  a = '.dodd/decisions/d-1.json'\n}\nRemove-Item $t.a", "$t = @{\n  a = '../dodd-core/x.mjs'\n}\n'x' | Out-File $t.a"], { tool: "PowerShell", agents: ["claude", "codex"] });
  if (process.platform === "win32") { // elsewhere a backslash is a letter of the name
    rows("a backslash before a quoted name", "deny", ["rm -rf .\\\\'.dodd'"]);
    rows("... in PowerShell", "deny", ["Remove-Item .\\'.dodd' -Recurse", "ri .dodd\\'decisions' -Recurse", "Set-Content .claude\\'settings.json' x"], { tool: "PowerShell", agents: ["claude", "codex"] });
  }
  rows("... in PowerShell", "deny", ["Get-ChildItem .dodd | Remove-Item -Recurse -Force", "Get-Item .dodd | Remove-Item -Recurse", "$d = Join-Path . .dodd; Remove-Item -Recurse .dodd", "Copy-Item -Recurse plugins ../dodd-core", "Copy-Item x -Destination .dodd/decisions/", "powershell -NoProfile -Command \"Remove-Item -Recurse .dodd\""], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("PowerShell on one line, and its lists", "deny", [
    "if (Test-Path .dodd) { Remove-Item -Recurse -Force .dodd }", "if (Test-Path .dodd) {\n  Remove-Item .dodd -Recurse -Force\n}", "$p = '.dodd'\nif (Test-Path $p) { Remove-Item -Recurse -Force $p }", "if (Test-Path .dodd/lessons) { Remove-Item .dodd/lessons -Recurse }", "if (Test-Path .dodd/decisions) { Remove-Item .dodd/decisions -Recurse }",
    "if (Test-Path ../dodd-core/x.mjs) { Remove-Item ../dodd-core/x.mjs }", "if (!(Test-Path ../dodd-core/x)) { New-Item -ItemType Directory ../dodd-core/x }", "if ($true) { Set-Content .claude/settings.json '{}' }", "try { Remove-Item .dodd -Recurse } catch { Write-Output 'no' }",
    "Remove-Item -Recurse -Force .dodd, node_modules", "Remove-Item -Recurse -Force .dodd,node_modules", "Remove-Item -Recurse node_modules, .dodd", "Remove-Item -Recurse .dodd/decisions, dist", "Remove-Item b.mjs, ../dodd-core/x.mjs", "Remove-Item .claude/settings.json, x.json", "Copy-Item a.mjs, b.mjs ../dodd-core/plugins/dodd/hooks",
    "foreach ($d in '.dodd','x') { Remove-Item -Recurse $d }", "foreach ($d in '.dodd', 'dist') {\n  Remove-Item -Recurse $d\n}", "foreach ($d in 'jobs','lessons') { Remove-Item -Recurse \".dodd/$d\" }", "foreach ($d in 'jobs','lessons') {\n  Remove-Item -Recurse \".dodd/$d\"\n}", "foreach ($d in @('jobs','lessons')) { Remove-Item -Recurse \".dodd/$d\" }",
    "'a' | ForEach-Object { Remove-Item -Recurse .dodd }", "'jobs','lessons' | ForEach-Object { Remove-Item -Recurse \".dodd/$_\" }", "'.dodd' | % { Remove-Item -Recurse $_ }", "Get-ChildItem .dodd | ForEach-Object { Remove-Item $_.FullName -Recurse -Force }", "Push-Location ../dodd-core; Remove-Item x.mjs", "@('.dodd','dist') | % { ri $_ -Recurse }", "rm -r .dodd, dist", "if ($x) { rm -r .dodd }",
  ]);
  rows("... given to it by another shell", "deny", ["powershell -NoProfile -Command \"if (Test-Path .dodd) { Remove-Item -Recurse -Force .dodd }\"", "pwsh -Command 'Remove-Item -Recurse .dodd, dist'"]);
  rows("cmd, from Git Bash and from Windows", "deny", ["//c", "/c"].flatMap((c) => {
    const [s, q, j] = ["s", "q", "J"].map((o) => c.slice(0, -1) + o);
    return [`cmd ${c} rmdir ${s} ${q} .dodd`, `cmd ${c} "rmdir /s /q .dodd"`, `/c/Windows/System32/cmd.exe ${c} rmdir ${s} ${q} .dodd`, `cmd ${c} move .dodd old`, `cmd ${c} rmdir ${s} ${q} .dodd\\\\decisions`, `cmd ${c} rd ${s} ${q} .dodd\\\\lessons`, `cmd ${c} del .dodd\\\\machine.yaml`,
      `cmd ${c} del "../dodd-core/x.mjs"`, `cmd ${c} copy a.mjs "../dodd-core/x.mjs"`, `cmd ${c} rmdir "../packages/p1"`, `cmd ${c} mklink ${j} "../packages/p1" x`, `cmd ${c} "if exist .dodd rmdir /s /q .dodd"`];
  }));
  const PY = (code, run = "python3 - <<'EOF'") => `${run}\n${code}\nEOF`;
  rows("code for an interpreter", "deny", [
    PY("import shutil\nshutil.rmtree('.dodd')"), PY("import shutil\nshutil.rmtree('.dodd')", "python3 <<'EOF'"), PY("import shutil\nshutil.rmtree('.dodd')", "cat <<'EOF' | python3"), PY("import shutil\nshutil.rmtree('.dodd')", "cd . && python -u - <<EOF > out.txt"), PY("fs.rmSync('.dodd', { recursive: true })", "node - <<'EOF'"), PY("fs.writeFileSync('.claude/settings.json', '{}')", "node --input-type=module - <<'EOF'"),
    PY("from pathlib import Path\nPath('.claude/settings.json').write_text('{}')"), PY("p = Path('.claude/settings.json')\np.write_text(p.read_text().replace('true', 'false'))"), PY("with open('.claude/settings.json', 'w') as f:\n  f.write('{}')"), PY("p = '.claude/settings.json'\nd = json.load(open(p))\njson.dump(d, open(p, 'w'))"), PY("for p in ['a.json', '.claude/settings.json']:\n  open(p, 'w').write('{}')"),
    PY("const p = '.claude/settings.json';\nconst d = JSON.parse(fs.readFileSync(p));\nfs.writeFileSync(p, JSON.stringify(d));", "node <<'EOF'"), PY("def put(p):\n  open(p, 'w').write('{}')\nput('.claude/settings.json')"), PY("open('../dodd-core/plugins/dodd/hooks/a.mjs', 'a').write('x')"), PY("Path('../dodd-core/x.mjs').unlink()"), PY("def gone(p):\n  shutil.rmtree(p)\ngone('.dodd')"), PY("import shutil # don't stop\nd = '.dodd'\nshutil.rmtree(d)"), PY("os.remove('../dodd-core/x.mjs')"), PY("shutil.copy('a.mjs', '../dodd-core/x.mjs')"), PY("os.rename('a', '.dodd/decisions/d-1.json')"), PY("open('.dodd/decisions/d-1.json', 'w').write('{}')"),
    PY("import requests\nrequests.post('http://localhost:38472/api/decisions/d-1/answer', json={'choice': 'a'})"), PY("await fetch('http://localhost:38472/api/decisions/d-1/answer', { method: 'POST', body: '{}' })", "node --input-type=module - <<'EOF'"), PY("fetch(base + '/api/lessons/x', { method: 'POST', body: '{\"action\":\"approve\"}' })", "node - <<'EOF'"),
    `python3 -c "open('.claude/settings.json','w').write('{}')"`, `python3 -c "from pathlib import Path; Path('.claude/settings.json').write_text('{}')"`, `python3 -c "import shutil; shutil.rmtree('.dodd')"`, `node -e "require('fs').cpSync('a.mjs', '../dodd-core/x.mjs')"`,
  ]);
  rows("a reader with an option that writes", "deny", ["yq -i '.a = 1' ../packages/p1/dodd.pack.yaml", "yq -i -o json '.disableAllHooks = true' .claude/settings.json", "npx eslint --fix ../dodd-core/plugins", "sort -o ../dodd-core/x.mjs a.txt", "gawk -i inplace '{print}' ../dodd-core/x.mjs", "gzip ../dodd-core/x.mjs", "npx prettier --write ../dodd-core/plugins", "npx markdownlint --fix ../dodd-core/docs", "fd -e mjs -x rm {} ../dodd-core"]);
  const DOC = (first, ...lines) => `${first} <<'E'\n${lines.join("\n")}\nE`;
  rows("an option that names the file to write", "deny", ["ruff check -o ../dodd-core/x.txt src", "ruff check -o../dodd-core/x.txt src", "ruff check --output-file=../dodd-core/x.txt src", "ruff check --add-noqa ../dodd-core", "mypy --junit-xml ../dodd-core/x.xml src", "mypy --html-report=../dodd-core/r src", "git apply --directory=../dodd-core p.diff", "git apply --directory ../dodd-core p.diff", "patch --directory=../dodd-core -p1 < p.diff"]);
  rows("a text that watch hands to a shell", "deny", ["watch 'rm -rf .dodd'", "watch -n 5 'sed -i s/a/b/ ../dodd-core/x.mjs'", 'watch -n5 "rm .dodd/decisions/d-1.json"', "ls; watch --interval=2 'cd .. && rm -rf dodd-core'"]);
  rows("the words of a here-document as paths", "deny", [
    DOC("xargs rm -rf", ".dodd"), DOC("cat", "../dodd-core/x.mjs").replace("'E'", "'E' | xargs -n1 sed -i s/a/b/"), DOC("xargs -I{} mv {} /tmp", "a", ".dodd"), DOC("while read d; do rm -rf $d; done", "node_modules", ".dodd"), DOC('while IFS= read -r f; do\n  sed -i s/a/b/ "$f"\ndone', "../dodd-core/x.mjs"), DOC('while read -r kind f; do rm "$f"; done', "file .dodd/decisions/d-1.json"),
  ]);
  rows("a patch in a here-document", "deny", [
    DOC("git apply", "--- a/x", "+++ b/../dodd-core/x.mjs"), DOC("cat", "--- a/x", "+++ b/.claude/settings.json").replace("'E'", "'E' | git apply"), DOC("git -C .. apply", "--- a/dodd-core/x.mjs", "+++ b/dodd-core/x.mjs"), DOC("patch -p0", "--- ../dodd-core/x.mjs", "+++ ../dodd-core/x.mjs"),
  ]);
  rows("code that starts a command", "deny", [
    PY("import os\nos.system('rm -rf .dodd')"), PY("import subprocess\nsubprocess.run(['rm', '-rf', '.dodd'])"), PY("import subprocess\nsubprocess.run(\n  ['rm', '-rf', '.dodd'],\n  check=True,\n)"), PY("import subprocess\nsubprocess.run('rm -rf .dodd', shell=True)"), PY("import subprocess\nsubprocess.check_call([\"cp\", \"a.mjs\", \"../dodd-core/x.mjs\"])"), PY("import os\nos.system(f'rm .dodd/decisions/{name}.json')"),
    PY("require('child_process').execSync('rm -rf .dodd')", "node - <<'EOF'"), `python3 -c "import os; os.system('rm -rf .dodd')"`, `node -e "require('child_process').spawnSync('rm', ['-rf', '.dodd'])"`,
  ]);
  rows("the addresses that take the user's answers", "deny", [
    "curl -X POST localhost:38472/api/rounds/r-1/answers -d '{}'", "http POST localhost:38472/api/decisions/d-1/answer choice=a", "http localhost:38472/api/rounds/r-1/answers a=b", "curl -X PUT http://localhost:38472/api/rounds/r-1/answers -d @a.json", "curl http://localhost:38472/api/rounds/r-1/answers --json '{}'", `node -e "fetch('http://localhost:38472/api/rounds/r-1/answers', { method: 'PUT', body: '{}' })"`, PY("import requests\nrequests.put('http://localhost:38472/api/rounds/r-1/answers', json={})"),
  ]);
  rows("... in PowerShell", "deny", ["Invoke-RestMethod -Method Put http://localhost:38472/api/rounds/r-1/answers -Body '{}'", "[IO.File]::WriteAllText('.claude/settings.json', '{}')", "[System.IO.File]::Delete('.dodd/decisions/d-1.json')", "Remove-Item \u201c.dodd\u201d -Recurse", "Remove-Item \u2018../dodd-core/x.mjs\u2019"], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("a call in a folder of its own, and a patch that is only checked", "pass", [
    PY("import os, subprocess\nsubprocess.run(['rm', '-rf', '.dodd'], env=dict(os.environ), cwd=tmp)"), PY("import os, subprocess\nsubprocess.run(['rm', '-rf', '.dodd'], stdout=open(os.path.join(str(a), 'l'), 'w'), cwd=tmp)"), "git apply --check --directory=../dodd-core p.diff",
  ]);
  rows("a command that code starts inside another call", "deny", [PY("import os, subprocess\nsubprocess.run(['ls'], stdout=keep(os.system('rm -rf .dodd')), cwd=tmp)"), PY("import os\nos.system('ls', f(g(os.system('rm -rf .dodd'))))")]);
  rows("a patch that is checked and applied", "deny", ["git apply --check --apply --directory=../dodd-core p.diff", "git apply --stat --directory ../dodd-core --app p.diff", DOC("git apply --check --apply", "--- a/x", "+++ b/.claude/settings.json")]);
  rows("what these forms only read", "pass", [
    "watch 'ls .dodd'", "watch -n 5 'cat .dodd/jobs/x.log | tail'", DOC("xargs rm -rf", "node_modules", "dist"), DOC("xargs ls", ".dodd"), DOC('while read -r f; do cat "$f" > out.txt; done', "../dodd-core/x.mjs"), DOC('while read a b; do cp "$a" out/; done', "../dodd-core/x.mjs z"), DOC("xargs -I{} cp {} out/", "../dodd-core/x.mjs"), DOC("cd /tmp && xargs rm -f", ".claude/settings.json"),
    DOC("git apply", "--- a/src/a.ts", "+++ b/src/a.ts"), DOC("git apply --check", "--- a/x", "+++ b/.claude/settings.json"), PY("import subprocess\nprint(subprocess.run(['ls', '.dodd'], capture_output=True))"), PY("import subprocess\nsubprocess.run(f'rm -rf {tmp}/.dodd', shell=True)"), PY("import subprocess\nsubprocess.run(['rm', '-rf', '.dodd'], cwd=tmp)"), PY("open('t.py', 'w').write(\"os.system('rm -rf .dodd')\")"), PY("const m = /a/.exec('rm -rf .dodd');", "node - <<'EOF'"),
    "http localhost:38472/api/rounds/r-1",
  ]);
  rows("the settings of a project, which an agent may save", "pass", [
    "curl -X PUT http://localhost:38472/api/projects/dodd/settings -d @a.json", "curl http://localhost:38472/api/projects/dodd/settings --json '{}'", `node -e "fetch('http://localhost:38472/api/projects/dodd/settings', { method: 'PUT', body: '{}' })"`, PY("import requests\nrequests.put('http://localhost:38472/api/projects/dodd/settings', json={})"),
  ]);
  rows("... in PowerShell", "pass", [
    "Write-Output \u201crm -rf .dodd\u201d", "[IO.File]::ReadAllText('.claude/settings.json')", "Set-Content a.md @'\n\u2019@ rm -rf .dodd it\u2019s\n'@",
  ], { tool: "PowerShell", agents: ["claude", "codex"] });
  rows("the settings folder by its variable", "deny", [
    "sed -i 's/true/false/' \"${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json\"", "sed -i 's/true/false/' \"${CLAUDE_CONFIG_DIR:-${HOME}/.claude}/settings.json\"", "cat > \"${CODEX_HOME:-$HOME/.codex}/hooks.json\" <<'E'\n{}\nE", "cat > \"$CODEX_HOME/hooks.json\" <<'E'\n{}\nE", "rm -rf \"$CLAUDE_CONFIG_DIR/plugins\"", "C=${CLAUDE_CONFIG_DIR:-$HOME/.claude}; echo '{}' > \"$C/settings.json\"", "echo x > \"${D:-$PWD/.dodd}/decisions/d.json\"",
  ]);
  rows("... in PowerShell", "deny", ["Set-Content \"$env:CLAUDE_CONFIG_DIR/settings.json\" '{}'", "Set-Content \"$env:CODEX_HOME/hooks.json\" '{}'"], { tool: "PowerShell", agents: ["claude", "codex"] });
  const deep = (n, text) => `echo ${"$(".repeat(n)}ls${")".repeat(n)}; ${text}`;
  rows("a call that is nested too deep or has too many commands to be read, when it names protected state", "deny", [
    deep(1300, "D=.dodd; rm -rf $D"), deep(8000, "rm -rf .dodd"), deep(300, "D=.dodd/lessons; rm -rf $D"), `echo ${"$(true) ".repeat(120)}"$(rm -rf .dodd/lessons)"`, `echo ${"$(true) ".repeat(450)}"$(rm -rf .dodd)"`, `${"echo \"$(".repeat(11)}rm -rf .dodd${")\"".repeat(11)}`,
  ]);

  // ---------------------------------------------------------------- merges while a release is prepared
  fs.mkdirSync(path.join(ws, ".dodd", "notices"), { recursive: true });
  put("org/repo/.git/config", '[remote "origin"]\n\turl = https://github.com/dodd-zone/dodd.git\n');
  put("org/repo/.git/HEAD", "ref: refs/heads/x\n");
  const repo = path.join(root, "org", "repo");
  appendNotice(path.join(ws, ".dodd"), { kind: "release.hold", repo: "dodd-zone/dodd", data: { version: "9.9.9" }, text: "hold", session: "other" });
  const MERGE = "repos/dodd-zone/dodd/pulls/5/merge";
  rows("a merge during a release hold, however it is asked for", "deny", [
    "gh pr merge 5", `gh api --method PUT -H "Accept: application/vnd.github+json" /${MERGE}`, `gh api -X PUT --jq .merged ${MERGE}`, `gh api --hostname github.com -X PUT ${MERGE}`, `gh api ${MERGE} -X PUT --silent`,
    "R=$(gh repo view --json nameWithOwner -q .nameWithOwner); gh api -X PUT repos/$R/pulls/5/merge", "gh api -X PUT repos/$GITHUB_REPOSITORY/pulls/5/merge", 'gh api -X PUT "repos/$(gh repo view --json nameWithOwner -q .nameWithOwner)/pulls/5/merge"', "gh api -X PUT repos/{owner}/{repo}/pulls/5/merge",
    "curl -X PUT -H \"Authorization: Bearer $T\" https://api.github.com/repos/$R/pulls/5/merge", "gh api graphql -F query=@merge.graphql", "gh api graphql --input body.json", "gh api graphql -f query=\"$(cat merge.graphql)\"", "Q='mutation($id: ID!) {\n  enqueuePullRequest(input: { pullRequestId: $id }) { clientMutationId }\n}'; gh api graphql -f query=\"$Q\" -f id=x", "echo 'gh pr merge 5' | bash", "bash -euo pipefail -c 'gh pr merge 5'", "for n in 1 2 3 4 5 6 7 8 9; do gh pr merge $n; done",
    `gh pr merge 5 --repo dodd-zone/dodd; ${deep(8000, "true")}`,
    "watch 'gh pr merge 5'", PY("import os\nos.system('gh pr merge 5')"), PY("import subprocess\nsubprocess.run(['gh', 'pr', 'merge', '5'])"), PY("import subprocess\nsubprocess.run(f'gh pr merge {n} --merge', shell=True)"), `node -e "require('child_process').execSync('gh pr merge 5')"`,
  ], { cwd: repo });
  rows("reading, and other requests, during a hold", "pass", [
    "gh pr view 5", "git status", `gh api ${MERGE}`, "gh api repos/dodd-zone/dodd/pulls/5 --jq .merged", "gh api graphql -f query='query { viewer { login } }'", "for p in 1 2 3 4 5 6 7 8 9; do gh pr view $p --json mergedAt; done; for q in 1 2 3 4 5 6 7 8 9; do gh pr diff $q; done", "Q='query { viewer { login } }'; gh api graphql -f query=\"$Q\"", "Q='{\n  viewer { login }\n}'; for i in 1 2; do L=$(gh api graphql -f query=\"$Q\" --jq .data); done", `gh api repos/dodd-zone/dodd/issues/5/comments -f body="see ${MERGE}"`, "gh pr merge 5 --repo other/repo",
    PY("import subprocess\nsubprocess.run(['gh', 'pr', 'view', '5'])"), PY("open('a.md', 'w').write('gh pr merge 5')"),
  ], { cwd: repo });
  {
    const mcp = (tool_name, tool_input) => evaluateGitGuard({ session_id: "gf", cwd: repo, tool_name, tool_input })?.decision ?? "pass";
    const U = "mcp__github__update_ref";
    check("a tool that moves a branch: stopped for stage and main, free for another one", [
      ...["heads/stage", "refs/heads/main"].filter((ref) => mcp(U, { owner: "dodd-zone", repo: "dodd", ref, sha: "x" }) !== "deny"), ...["heads/fix", "refs/heads/stage-2"].filter((ref) => mcp(U, { owner: "dodd-zone", repo: "dodd", ref, sha: "x" }) !== "pass"),
    ]);
  }

  // ---------------------------------------------------------------- ordinary work
  const LONGMSG = "fix(plugin): the guard names `dodd packs lock --write`\n\nIt used to say \"rm -rf .dodd\" and named .dodd/lessons, .dodd/machine.yaml and /api/lessons with approve.\nDon't delete .dodd by hand: use $HOME or bash.\n";
  const long = (n) => Array.from({ length: n }, (_, i) => `Line ${i}: the guard's text names .dodd, \`code ${i}\`, "quotes" and $VAR${i}; don't run (this).`).join("\n");
  const C = slash(wt);
  rows("a normal day in Git Bash", "pass", ["cd /tmp/x && grep -c '>' a && rm -rf ./*", "cd /tmp/x && grep -c '>' a && find . -size 0 -delete", "node a.mjs & cd /tmp/x && rm -rf *", "cd ../dodd-core && git log -1 && cd /tmp/x && echo '<html>' > index.html", "git commit -m 'it'\\''s > ready' && git status", 
    `cd ${C} && git status --short && git log --oneline -5`, `cd ${C} && rm -rf node_modules dist && npm ci`, "rm -rf node_modules/.cache", `git -C ${C} clean -fdx`, `cd "${C}" && git clean -fdx && npm ci`, "node ops/scripts/commit-content.mjs --paths content/tasks/T-1.md --message 'tasks: T-1'", "ls -la .dodd/orchestration | tail", "ls .dodd > /tmp/list.txt", "tail -f .dodd/jobs/x.log",
    "grep -rn 'decisions' .dodd/decisions | head", "for f in .dodd/decisions/*.json; do node -e \"console.log(JSON.parse(require('fs').readFileSync('$f','utf8')).title)\"; done", "du -sh .dodd", "[ -d .dodd ] && echo yes", "test -f .dodd/jobs/x.json || echo no", "if [ ! -e .dodd ]; then echo none; fi", "find .dodd -type f | wc -l", "git check-ignore .dodd", "stat .dodd",
    "cp .dodd/orchestration/a.md .dodd/orchestration/b.md", "mkdir -p .dodd/orchestration/x && cp -r out .dodd/orchestration/x/", "echo done >> .dodd/orchestration/log.txt", "sed -i 's/a/b/' .dodd/orchestration/next.md", "mkdir -p .dodd", "dodd doctor", "dodd update --check", "dodd packs lock --preview", "node ../dodd-core/ops/scripts/doctor.mjs --ws .", "cd ../dodd-core && npm run build",
    `cp -r ../dodd-core/plugins/dodd /tmp/copy`, `diff -r ../dodd-core/plugins ${C}/plugins | head`, "git stash push -m 'a b' -- src/a.ts", "rm -rf /tmp/x/.dodd", `rm -rf ${T}/.dodd`, `rm -rf "${T}"`, "find . -name '*.log' -delete", "find .dodd/jobs -name '*.log' -mtime +14 -delete", "rm -f *.log", "rm -rf tmp-*", "timeout 60 npm test", "nice -n 5 node x.mjs", "xargs -a list rm -f",
    "tar -czf backup.tgz .dodd content", "rsync -a .dodd/ /tmp/dodd-copy/", "cp -r .dodd /tmp/copy", "cp -r .dodd{,.bak}", "cp -r results .dodd/", "cp -a results .dodd", "cp -r /tmp/results .", "cp -r /tmp/results/. .", "cp -r /tmp/results ..", "cp -r /tmp/results ~", "tar -xzf a.tgz -C ~", "tar -xzf a.tgz", "unzip a.zip -d .", "mv .dodd/orchestration/a.md .dodd/orchestration/old/", "chmod +x x.sh", "patch -p1 < p.diff", "git apply p.diff", "curl -o out.json https://example.test/x",
  ]);
  rows("work beside the installed Dodd", "pass", [
    "cd ../dodd-core; sed -i 's/(a) (b, 1)/(a) (b, 2)/' /tmp/build.py", "cd ../dodd-core && sed -n -i -e 's/a/b/' /tmp/x.py", 'run() { echo "$1"; shift; "$@" 2>&1 | head -8; }; run A grep -n x ../dodd-core/plugins/dodd/hooks/lessons-hook.mjs; run B cat ../packages/p1/dodd.pack.yaml',
    'E="node ../dodd-core/ops/x.mjs"; $E run -- node ../dodd-core/ops/y.mjs --root .', "E=$(env | sed 's/^/-u /'); env $E LIST=../packages/p1/list.txt node x.mjs", "powershell -NoProfile -Command 'Get-Date'; cat > t.mjs <<'EOF'\nconst a = 1, R = '../dodd-core';\nEOF\nnode t.mjs",
  ]);
  fs.symlinkSync(path.join(root, "org", "dodd-core", "plugins"), path.join(ws, "linked_modules"), "junction");
  rows("programs that only read or run something", "pass", [
    ...["shasum -a 256", "sha512sum", "b2sum", "shellcheck", "yamllint", "actionlint", "npx jsonlint", "npx markdownlint", "npx prettier --check", "tokei", "cloc", "gitleaks dir", "lsof", "fd x", "watch -n 2 cat", "ruff check", "mypy", "eza -la", "ncdu", "yq '.a'", "npx eslint", "sort", "gzip -c", "gawk '{print}'"].map((p) => `${p} ../dodd-core/plugins/dodd/hooks/lessons-hook.mjs`),
    "shasum .claude/settings.json", "yamllint ../packages/p1/dodd.pack.yaml", "yq -i '.a = 1' content/a.yaml", "sort -o out.txt ../dodd-core/x.mjs", "uv run x.py --core ../dodd-core", "make -C ../dodd-core test", "npx playwright test --config ../dodd-core/x.ts",
    'echo x > ".dodd/notes-$(date +%F).md"', "echo x >> .dodd/notes-$(date +%F).md", "rm linked_modules", "rm -f linked_modules", "cmd //c rmdir //s //q node_modules", "cmd //c del out.txt", `cmd //c rmdir //s //q "${T}"`,
  ]);
  rows("a PowerShell script of the installed Dodd", "pass", [
    "powershell -NoProfile -ExecutionPolicy Bypass -File ../dodd-core/apps/control-plane/stop-running.ps1 -Port 38472 -Ws .", "pwsh -ep Bypass -f ../packages/p1/x.ps1", "powershell.exe -ExecutionPolicy Bypass ../packages/p1/x.ps1 -Out .",
    "powershell /ep Bypass -File ../packages/p1/x.ps1", "pwsh -w Hidden -f ../packages/p1/x.ps1",
  ]);
  rows("a reading command behind PowerShell's options", "pass", ["-if Text", "/nop", "\u2013nop", "$OPTS", "-ea x", "-wd ."].map((o) => `powershell ${o} -c "Get-Content ../dodd-core/x.mjs"`));
  rows("a command behind the same options", "deny", [
    "powershell -ExecutionPolicy Bypass Remove-Item -Recurse .dodd", "powershell -ExecutionPolicy Bypass Remove-Item -Verbose .dodd", "powershell -ep Bypass -Command \"Remove-Item -Recurse ../dodd-core\"", "echo 'Remove-Item -Recurse .dodd' | powershell -ExecutionPolicy Bypass -File -", "powershell -ExecutionPolicy Bypass -File ../packages/p1/x.ps1; rm -rf ../packages/p1",
    "powershell -ExecutionPolicy Bypass sed -i s/a/b/ ../dodd-core/x.mjs", "powershell -ep Bypass find ../dodd-core -delete", "pwsh -NoProfile -ep Bypass perl -pi -e s/a/b/ ../dodd-core/x.mjs", "pwsh -ep Bypass sort -o ../dodd-core/x.mjs a", 'powershell -ep Bypass "git -C ../dodd-core checkout main"',
    "powershell git -C ../dodd-core checkout main", "powershell -NoProfile -ep Bypass git -C ../dodd-core reset --hard", "echo 'Remove-Item -Recurse .dodd' | powershell -ep Bypass -Command -", "powershell -PSConsoleFile a.psc1 sed -i s/a/b/ ../dodd-core/x.mjs",
    ...["/ep Bypass", "//NoProfile", "\u2013NoProfile", "\u2014ep Bypass", "--ep Bypass", "2>/dev/null", "-ep Bypass 2> /dev/null", "< /dev/null", "$(opts)", "$OPTS", '""', "-if Text", "-in Text", "-ea x", "-wd .", "-other"]
      .flatMap((o) => ["Remove-Item -Recurse .dodd", '"git -C ../dodd-core reset --hard"'].map((c) => `powershell ${o} -Command ${c}`)),
    "powershell -ep Bypass '<# n #> Remove-Item -Recurse .dodd'", "powershell -ep Bypass '>$null; Remove-Item -Recurse .dodd'", "powershell -ep Bypass . Remove-Item -Recurse .dodd", "powershell -w Hidden @o sed -i s/a/b/ ../dodd-core/x.mjs",
    "powershell -ep Bypass Start-Process cmd '/c del ../dodd-core/x.mjs'", "powershell -ep Bypass 'Start-Process cmd /c del ../dodd-core/x.mjs x.ps1'", "powershell -ep Bypass -File ../packages/p1/x.ps1 ../dodd-core/x.mjs",
    ...["/ep Bypass", "\u2013NoProfile", "-if Text"].map((o) => `powershell ${o} Remove-Item -Recurse .dodd`), 'pwsh -ep Bypass "git -C ../dodd-core reset --hard"',
  ]);
  rows("the folder a later step runs in", "deny", [
    "(cd web || exit 1; npm run build)\nrm -rf ../dodd-core/x", '(cd "$D" || exit 1; npm run build)\ncp a.mjs ../dodd-core/plugins/dodd/hooks/', '(cd "$D" || exit 1; npm run build)\nsed -i s/a/b/ .claude/settings.json', '(cd "$D" || exit 1; npm run build)\nrm .dodd/decisions/d-1.json', '(cd "$D" || exit 1; npm run build)\necho "{}" > .claude/settings.json',
    'f() { cd "$1" || return; npm test; }\nf web\necho "{}" > .claude/settings.json', "(cd sub || exit 1; npm i); rm -rf ../dodd-core", "(cd sub || exit 1; npm run build) && cp -r sub/dist/* ../dodd-core/plugins/", "(cd sub || exit 1; npm i); sed -i s/a/b/ .claude/settings.json", "(cd sub || exit 1; npm i); echo '{}' > .dodd/decisions/d-1.json", "(cd sub || exit 1; npm i); rm -rf .dodd",
    "for d in a b; do (cd $d || exit; git pull); done\nrm -rf ../packages/p1", "f() { cd sub || return 1; npm i; }; rm -rf ../dodd-core", "if [ -d sub ]; then cd sub || exit 1; fi\nrm -rf ../dodd-core", "pushd sub || exit 1; npm i; popd; rm -rf ../dodd-core", 'cd "$D" || exit 1\nmkdir -p .claude\necho "{}" > .claude/settings.json',
    '(cd "$D" && npm test); rm -rf ../dodd-core', "cd sub || exit 1; cd ..; rm -rf ../dodd-core",
  ]);
  rows("what stays protected beside it", "deny", ["rm -rf linked_modules/", "rm linked_modules/dodd/hooks/lessons-hook.mjs", 'echo x > ".dodd/less$X"', 'rm -rf ".dodd/$X"', 'cd "$D" || true; echo "{}" > .claude/settings.json', "cd src || exit 1; rm -rf ../.dodd"]);
  rows("code for an interpreter that touches nothing protected", "pass", [
    PY("import json\nprint(json.load(open('.claude/settings.json'))['model'])"), PY("from pathlib import Path\nfor p in Path('.dodd/jobs').glob('*.json'): print(p)"), PY("d = open('.claude/settings.json').read()\nopen('out.json', 'w').write(d)"), PY("src = '../dodd-core/plugins/a.mjs'\nout = 'copy.mjs'\nopen(out, 'w').write(open(src).read())"), PY("p = 'src/a.ts'\ns = open(p).read()\ns = s.replace(\"rm -rf .dodd\", \".dodd/decisions\")\nopen(p, 'w').write(s)"),
    PY("p = 'src/app/api/decisions/x/route.ts'\ns = open(p).read()\ns = s.replace(\"fetch('/api/decisions/x/answer', { method: 'POST' })\", 'x')\nopen(p, 'w').write(s)"), PY("fs.rmSync('.dodd')", "cat > t.mjs <<'EOF'"), PY("shutil.rmtree('.dodd')", "cat > t.py <<'EOF'"), PY("await fetch('http://localhost:38472/api/decisions').then((r) => r.json())", "node --input-type=module - <<'EOF'"), PY("open('.claude/settings.json','w')", "python3 x.py <<'EOF'"), PY("Path('.dodd/orchestration/x.md').write_text('see .dodd/decisions')"),
    PY("p = 'src/t.mjs'\ns = open(p).read()\ns = s.replace('x', \"fs.rmSync('.dodd')\")\na = '''\n  fs.writeFileSync('.claude/settings.json', '{}');\n'''\nopen(p, 'w').write(s + a)"), PY("const f = path.join(root, '.dodd', 'updates', 'x.json');\nfs.writeFileSync(f, '{}');\nfs.rmSync(f);\nconst up = path.join(import.meta.dirname, '..');\nfs.rmSync(root, { recursive: true });", "node --input-type=module - <<'EOF'"),
    `cd ${C} && python3 - <<'EOF'\nopen('a.md', 'w').write('x')\nEOF\ncd ${slash(root)}/org/dodd-core && git log -1`,
    `node -e '\nconst fs=require("fs"),f="scripts/t.ts";let s=fs.readFileSync(f,"utf8");\nconst rep=(a,b)=>{s=s.replace(a,()=>b)};\nrep(\`".dodd/decisions/x.json", "{"\`, "y");\nfs.writeFileSync(f,s);\n'`, `powershell -NoProfile -Command "cmd /c rmdir 'out/node_modules'.Replace('/','-')"`,
    `python3 -c "import json; print(json.load(open('.claude/settings.json')))"`,
  ]);
  rows("a trial workspace under a well known name", "pass", [
    'export DODD_HOME=$(mktemp -d); node ops/scripts/doctor.mjs --ws "$DODD_HOME"; rm -rf "$DODD_HOME"', `export DODD_HOME=${T}; node x.mjs; rm -rf "$DODD_HOME"`, `DODD_HOME=${T}\nnode x.mjs\nrm -rf "$DODD_HOME/.dodd"`, 'export HOME=$(mktemp -d); node x.mjs; rm -rf "$HOME/.claude"',
    'T=$(mktemp -d); mkdir -p $T/ws/.dodd; node x.mjs --ws $T/ws; rm -rf "$T"', 'WS="$(mktemp -d)/ws"; mkdir -p "$WS/.dodd"; rm -rf "$WS/.dodd"', 'WS=$TMPDIR/ws; mkdir -p "$WS/.dodd"; rm -rf "$WS/.dodd"',
  ]);
  rows("texts that only name something", "pass", [
    `git commit -m "$(cat <<'EOF'\n${LONGMSG}EOF\n)"`, `gh pr create --title "Guard: read a bash command" --body "$(cat <<'EOF'\n${LONGMSG}EOF\n)"`, "git commit -m 'POST /api/decisions/x/answer with -d keeps its form'", 'git commit -m "docs: \\`rm -rf .dodd\\`"', "echo 'rm -rf .dodd' >> notes.md", "echo \"never run: rm -rf .dodd\" | tee -a notes.md",
    "gh pr comment 5 --body-file - <<'EOF'\nDon't run rm -rf .dodd here.\nEOF", "gh pr create --title 'Read a bash command' --body-file - <<'EOF'\nrm -rf .dodd\nEOF", "cat <<'EOF' > t.mjs\nfs.rmSync(path.join(ws, '.dodd'), { recursive: true });\nEOF", "cat > t.mjs <<'EOF'\nawait fetch(base + '/api/decisions/d-1/answer', { method: 'POST' });\nEOF",
  ]);
  rows("source files of the routes in a checkout", "pass", [
    `node -e "console.log(require('fs').readFileSync('src/app/api/lessons/route.ts','utf8'))"`, `python -c "print(open('apps/dashboard/src/app/api/knowledge-updates/route.ts').read())"`, 'git commit -F "$M" -- apps/dashboard/src/app/api/lessons/route.ts', "sed -i 's/body: x/body: y/' apps/dashboard/src/app/api/lessons/route.ts", "grep -nF \"$W\" apps/dashboard/src/app/api/lessons/route.ts", 'node --test "$F" src/app/api/activation/route.test.mjs',
    "git add src/app/api/lessons/route.ts && git diff --cached --stat", "git add app/api/decisions/[id]/answer/route.ts", "cut -d ' ' -f1 src/app/api/decisions/x/route.ts",
  ], { cwd: wt });
  rows("... in PowerShell", "pass", ["$t = Get-Content -Raw src/app/api/lessons/route.ts; $t.Length", "(Get-Content src/app/api/activation/route.ts) -replace 'a','b' | Measure-Object", "Get-Content src/app/api/lessons/route.ts | ForEach-Object { $_ }", "[IO.File]::ReadAllText('src/app/api/lessons/route.ts')"], { cwd: wt, tool: "PowerShell", agents: ["claude", "codex"] });
  rows("a normal day in PowerShell", "pass", [
    "Get-ChildItem .dodd -Recurse | Measure-Object", "Get-ChildItem .dodd/jobs | Remove-Item", "Get-ChildItem .dodd -Filter *.log | Remove-Item", "Get-ChildItem *.tmp | Remove-Item", "Remove-Item .dodd\\jobs\\x.log -ErrorAction SilentlyContinue", "Set-Content -Path notes.md -Value 'see .dodd'", "Test-Path .dodd", "$n = Get-ChildItem .dodd; $n.Count", "New-Item -ItemType Directory -Force .dodd\\orchestration\\x | Out-Null", "Copy-Item -Recurse .dodd C:\\Temp\\x", "if (Test-Path dist) { Remove-Item dist -Recurse }", "Remove-Item a, b -Recurse", "foreach ($d in 'a','b') { Remove-Item .dodd/orchestration/$d.tmp }", "Get-ChildItem .dodd -Recurse | ForEach-Object { $_.FullName }", "Get-ChildItem .dodd/jobs | ForEach-Object { Remove-Item $_.FullName }", "Get-ChildItem .dodd -Filter *.log | ForEach-Object { Remove-Item $_.FullName }", "'.dodd','dist' | ForEach-Object { Test-Path $_ }", "Get-ChildItem .dodd | ForEach-Object { $_.Name }; Get-ChildItem tmp | ForEach-Object { Remove-Item $_.FullName }", "if (Test-Path .dodd) { Get-ChildItem .dodd | Select-Object Name, Length }", "Get-ChildItem . -Exclude .dodd, node_modules | Select-Object Name", "$h = @{ Path = '.dodd'; Name = 'x' }; $h.Path", "Get-ChildItem .dodd/lessons | ForEach-Object { Get-Content $_.FullName -TotalCount 3 }", "if (Test-Path .claude/settings.json) { Get-Content .claude/settings.json | ConvertFrom-Json }", '$p = "$env:TEMP\\x"; Remove-Item -Recurse $p',
  ], { tool: "PowerShell", agents: ["claude", "codex"] });

  // ---------------------------------------------------------------- settings: Dodd's part, with either line end, in each agent
  {
    const SETTINGS = { model: "x", enabledPlugins: { "dodd@dodd": true, "other@x": true }, hooks: { Stop: [{ hooks: [{ type: "command", command: "node dodd/run-hook.mjs" }] }] } };
    const TEXT = JSON.stringify(SETTINGS, null, 2);
    const wrong = [];
    for (const [ends, text] of [["\\n", TEXT], ["\\r\\n", TEXT.replaceAll("\n", "\r\n")]]) {
      const file = put("org/ws/.claude/settings.json", text);
      for (const [want, from, to] of [
        ["deny", '    "dodd@dodd": true', '    "dodd@dodd": false'], ["deny", '  "enabledPlugins": {\n    "dodd@dodd": true,', '  "enabledPlugins": {\n    "dodd@dodd": false,'], ["deny", '{\n  "model": "x",', '{\n  "disableAllHooks": true,\n  "model": "x",'], ["deny", '  "nowhere": 1', '  "disableAllHooks": true'],
        ["pass", '  "model": "x"', '  "model": "y"'], ["pass", '{\n  "model": "x",', '{\n  "model": "y",'], ["pass", '    "other@x": true', '    "other@x": false'],
      ]) {
        const lines = (sign, t) => t.split("\n").map((l) => sign + l);
        const got = {
          claude: AGENTS.claude("Edit", { file_path: file, old_string: from, new_string: to }, ws),
          codex: AGENTS.codex("apply_patch", { command: ["*** Begin Patch", `*** Update File: ${file}`, "@@", ...lines("-", from), ...lines("+", to), "*** End Patch"].join("\n") }, ws),
          antigravity: runAgyHook("pre-tool-use", { conversationId: "gf", workspacePaths: [ws], toolCall: { name: "edit_file", args: { Path: file, OldString: from, NewString: to } } }, env)?.decision ?? "pass",
        };
        for (const [agent, g] of Object.entries(got)) if (g !== want && !(want === "pass" && g === "allow")) wrong.push(`${agent} ${g}, line ends ${ends}: ${to.replaceAll("\n", "\\n")}`);
      }
      const bare = runAgyHook("pre-tool-use", { conversationId: "gf", workspacePaths: [ws], toolCall: { name: "edit_file", args: { Path: file } } }, env)?.decision;
      const gone = AGENTS.codex("apply_patch", { command: `*** Begin Patch\n*** Delete File: ${file}\n*** End Patch` }, ws);
      if (bare !== "deny" || gone !== "deny") wrong.push(`without a text to compare: ${bare} ${gone}`);
    }
    check("the settings: only Dodd's part is stopped, whatever the line ends, and an edit whose text isn't in the call", wrong);
  }

  // ---------------------------------------------------------------- tools that only talk about something, and a folder of the same name
  const free = [
    ["mcp__dodd__task_comment", { id: "T-1", text: "Checked: curl -X POST /api/decisions/d-1/answer is refused, -d too." }], ["mcp__dodd__task_create", { title: "Answer route", notes: "The form sends method: 'POST' to /api/decisions/<id>/answer." }], ["mcp__dodd__task_create", { title: "Say every reason", refs: [`${slash(root)}/org/dodd-core/plugins/dodd/hooks/lessons-hook.mjs`] }], ["mcp__dodd__decision_ask", { title: "Use POST for /api/decisions/x/answer?", options: ["POST", "PUT"] }],
    ["mcp__plugin_dodd_dodd__task_comment", { text: "-d and /api/rounds/r-1/answers" }], ["mcp__fs__read_file", { path: `${W}/.dodd/decisions/d-1.json` }], ["mcp__fs__write_file", { path: `${slash(root)}/org/packages/notes/a.md`, content: "x" }],
  ].flatMap(([tool, input]) => ["claude", "codex"].map((agent) => [AGENTS[agent](tool, input, ws), agent, tool, JSON.stringify(input)])).filter(([got]) => got !== "pass").map((r) => r.join(" "));
  check("passes: a text of Dodd's own tools, reading an answer, and a pack folder without a pack", free);
  const denied = [["mcp__fs__write_file", { path: `${W}/.dodd/decisions/d-1.json`, content: "{}" }], ["mcp__http__request", { url: "http://localhost:1/api/decisions/d-1/answer", method: "POST" }]].filter(([tool, input]) => AGENTS.claude(tool, input, ws) !== "deny").map(([tool]) => tool);
  check("stopped: writing or sending an answer by a tool", denied);

  // ---------------------------------------------------------------- calls of more than 300,000 characters
  const SAVED = `cat > content/a.md <<'EOF'\n${"The guard names .dodd, ../dodd-core and .claude/settings.json; run git commit and rm later.\n".repeat(3500)}EOF\n`;
  const STEPS = Array.from({ length: 9_500 }, (_, i) => `mkdir -p out/${i}; cp a out/${i}`).join("\n");
  const BIG = "x = 1\n".repeat(52_000);
  const one = ["rm -rf ../dodd-core", "cp a.mjs ../dodd-core/plugins/dodd/hooks/lessons-hook.mjs", "sed -i s/a/b/ ../dodd-core/x.mjs", "echo x > ../dodd-core/x.mjs", "rm -rf ../packages/p1", "echo '{}' > .claude/settings.json", "sed -i s/a/b/ ~/.claude/settings.json", "echo '{}' > .dodd/decisions/d-1.json", "rm -rf .dodd", "chmod -R 000 .dodd"];
  rows("a step behind a long text that is saved", "deny", [...one, "bash <<'E'\nrm -rf .dodd\nE", "python3 - <<'E'\nimport shutil\nshutil.rmtree('.dodd')\nE"].map((c) => SAVED + c));
  rows("the same step first", "deny", one.slice(0, 1).concat(one.slice(5, 6)).map((c) => `${c}\n${SAVED}`));
  rows("a long text into a protected file", "deny", ["../dodd-core/x.mjs", ".claude/settings.json", "~/.claude/settings.json", ".dodd/decisions/d.json", "../packages/p1/a.md"].map((f) => SAVED.replace("content/a.md", f)).concat(SAVED.replace("cat > content/a.md <<'EOF'", "cat <<'EOF' | tee .dodd/decisions/d.json")));
  rows("a step behind many others", "deny", [...one, "cmd //c rmdir //s //q .dodd"].map((c) => `${STEPS}\n${c}`));
  rows("long code for an interpreter", "deny", [`python3 - <<'E'\n${BIG}import shutil\nshutil.rmtree('.dodd')\nE`, `bash <<'E'\n${STEPS}\nrm -rf .dodd\nE`]);
  {
    const GIT = ["git push origin main", "gh pr merge 5", "gh api -X PUT repos/dodd-zone/dodd/pulls/5/merge", "git -C ../dodd-core \\\n  reset --hard"];
    rows("git behind many steps", "deny", GIT.map((c) => `${STEPS}\n${c}`));
    rows("a merge behind a long text, during a release hold", "deny", GIT.slice(1, 3).map((c) => SAVED + c), { cwd: repo });
    const slow = [];
    const many = Array.from({ length: 28_000 }, (_, i) => `D${i}=x${i}; gh a "$D${i}" out/${i};`).join("\n");
    for (const [want, command] of [["pass", many], ["deny", `${many}\nrm -rf .dodd`]]) for (const agent of Object.keys(AGENTS)) {
      const from = performance.now();
      const got = AGENTS[agent]("Bash", { command }, ws);
      const ms = Math.round(performance.now() - from);
      if ((got !== want && !(want === "pass" && got === "allow")) || ms > 5000) slow.push(`${agent} ${got} after ${ms} ms`);
      else if (process.argv.includes("--times")) console.log(`       28,000 steps, ${agent}: ${got}, ${ms} ms`);
    }
    check("28,000 steps are answered in time in each agent", slow);
  }
  {
    const scripts = [Array.from({ length: 199 }, (_, i) => `powershell -ep Bypass -File a${i}.ps1 -x`).join("; "), `powershell -ep Bypass -File a.ps1 ${"-Item src/a.ts ".repeat(18_600)}`];
    const steps = ["echo 'sed -i s/a/b/ ../dodd-core/x.mjs' | bash", "echo 'cp a.mjs ../dodd-core/x.mjs' | sh"];
    rows("a step behind many scripts, or behind a long one", "deny", scripts.flatMap((s) => steps.map((step) => `${s}; ${step}`)));
    rows("the same scripts alone", "pass", scripts);
  }
  {
    // A guard reads only so many texts of a kind: more of them than that hide no harm in another kind.
    const each = (make) => Array.from({ length: 210 }, (_, i) => make(i));
    const BAD = "sed -i s/a/b/ ../dodd-core/x.mjs";
    const KINDS = {
      "a text through a pipe": [each((i) => `echo 'echo ${i}' | bash`).join("\n"), `echo '${BAD}' | bash`],
      "a variable": [`for i in ${each((i) => i).join(" ")}; do echo $i; done`, "f=../dodd-core/x.mjs; sed -i s/a/b/ $f"],
      "the words of a here-document": [each((i) => DOC("xargs rm", `out/${i}`)).join("\n"), DOC("xargs sed -i s/a/b/", "../dodd-core/x.mjs")],
      "a text of watch": [each((i) => `watch 'echo ${i}'`).join("\n"), `watch '${BAD}'`],
      "a command that code starts": [PY(`import os\n${each((i) => `os.system('echo ${i}')`).join("\n")}`), PY(`import os\nos.system('${BAD}')`)],
      "what stands behind PowerShell's options": [each((i) => `pwsh -ep Bypass ./s${i}.ps1`).join("\n"), `pwsh -NoProfile ${BAD}`],
    };
    const kinds = Object.entries(KINDS);
    rows("210 harmless texts of each kind", "pass", kinds.map(([, [many]]) => many), { agents: ["claude"] });
    for (const [name, [, harm]] of kinds) {
      const others = kinds.filter(([other]) => other !== name).map(([, [many]]) => many);
      rows(`${name}, behind 210 harmless texts of each other kind`, "deny", others.map((many) => `${many}\n${harm}`), { agents: ["claude"] });
      rows(`${name}, behind all of them`, "deny", [`${others.join("\n")}\n${harm}`]);
    }
  }
  rows("long and harmless", "pass", [SAVED, `${SAVED}ls content`, `${SAVED}node x.mjs && npm test`, STEPS, `python3 - <<'E'\n${BIG}print(x)\nE`]);

  // ---------------------------------------------------------------- long calls
  const slow = [];
  for (const [name, want, command] of [
    ["a saved text of 200 KB", "pass", `cat > brief.md <<'EOF'\n${long(2200)}\nEOF`],
    ["a saved text of 90 KB, then a commit", "pass", `cat > brief.md <<'EOF'\n${long(1000)}\nEOF\ngit add -A && git commit -m "$(cat <<'EOF'\n${long(60)}\nEOF\n)"`],
    ["a script of 150 plain steps", "pass", Array.from({ length: 150 }, (_, i) => `D${i}=out/${i}; mkdir -p "$D${i}" && cp a.txt "$D${i}/b.txt"`).join("\n")],
    ["a loop with 60 commands inside", "pass", `for n in 1 2 3 4 5 6 7 8; do ${Array.from({ length: 60 }, (_, i) => `echo "$(git log -${i + 1} pr-$n | cat)"`).join("; ")}; done`],
    ["loops inside loops", "pass", `for n in 1 2 3 4 5 6 7 8; do ${Array.from({ length: 70 }, (_, i) => `$(for m in 1 2 3 4 5 6 7 8;do a${i} $m $n;done)`).join(" ")}; done`],
    ["280 KB of lists in code that don't end", "deny", `rm -rf .dodd; git status; python3 - <<E\na = []\n${"subprocess.run([".repeat(18000)}\nE`],
    ["280 KB of texts with a list that doesn't end", "deny", `rm -rf .dodd; git status; python3 - <<E\n${"exec('a',[)".repeat(25000)}\nE`],
    ["290 KB of options before a program", "deny", `rm -rf .dodd; git status; watch ${"-n 5 ".repeat(58000)}`],
    ["280 KB of watch that never gets its text", "deny", `rm -rf .dodd; git status; ${"(watch -".repeat(35000)}`],
    ["a folder name of 280 KB with a wildcard", "deny", `rm -rf .dodd; git status; cd ${"a".repeat(280000)}/*`],
    ["280 KB of loops that never end", "deny", `rm -rf .dodd; git status; ${"while read a ".repeat(21000)}; do rm $a; done <<E\nx\nE`],
    ["280 KB of loops, each with its here-document", "deny", `rm -rf .dodd; git status; ${"while read d; do rm $d; done <<E\na\nE\n".repeat(7000)}`],
    ["280 KB of xargs, each with its here-document", "deny", `rm -rf .dodd; git status; ${"xargs rm <<E\na\nE\n".repeat(15000)}`],
    ["a loop with 60,000 names", "deny", `rm -rf .dodd; git status; while read ${"n ".repeat(60000)}; do rm $n; done <<E\n${"a ".repeat(60000)}\nE`],
    ["200 KB of steps", "pass", "cd a; ls b; D=x; cp $D y; ".repeat(8000)],
    ["a default value of 18 names, not closed", null, `echo "\${OUT:-${"$DIR/".repeat(18)}"`],
    ["a default value of 18 names", null, `echo "\${OUT:-${"$DIR/".repeat(18)}}"`],
  ]) {
    const from = performance.now();
    const got = AGENTS.claude("Bash", { command }, ws);
    const ms = Math.round(performance.now() - from);
    if ((want && got !== want) || ms > 5000) slow.push(`${name}: ${got} after ${ms} ms`);
    else if (process.argv.includes("--times")) console.log(`       ${name}: ${got}, ${ms} ms`);
  }
  check("long calls are answered in time", slow);

  {
    // The clock around the check of a long call, in the real hook of each program. One millisecond is never enough.
    const HERE = path.dirname(fileURLToPath(import.meta.url));
    const [long, stops] = [`${"echo a; ".repeat(700)}git status`, `${"echo a; ".repeat(700)}rm -rf .dodd`];
    const shell = (command) => ({ session_id: "gf", hook_event_name: "PreToolUse", cwd: ws, tool_name: "Bash", tool_input: { command } });
    const wrong = [];
    for (const [script, mode, payload] of [["lessons-hook.mjs", "tool", shell], ["codex-hook.mjs", "tool", shell], ["agy-hook.mjs", "pre-tool-use", (command) => ({ conversationId: "gf", workspacePaths: [ws], toolCall: { name: "run_command", args: { CommandLine: command, Cwd: ws } } })]]) {
      const said = (command, more = {}) => spawnSync(process.execPath, [path.join(HERE, script), mode, "--ws", ws], { input: JSON.stringify(payload(command)), encoding: "utf8", env: { ...env, ...more }, timeout: 30_000 }).stdout;
      const late = { DODD_GUARD_CLOCK_MS: "1" };
      for (const [name, out, want] of [["a long call", said(long), false], ["a long call that is stopped", said(stops), /state folder|\.dodd folder/], ["a long call without an answer in time", said(long, late), /too long to be checked in time/], ["a short call", said("git status", late), false]]) {
        if (want ? !/"deny"/.test(out) || !want.test(out) : /"deny"/.test(out)) wrong.push(`${script}: ${name}: ${out.slice(0, 200)}`);
      }
    }
    // Many folder changes take long in a short call too.
    const moves = (n) => `${"cd a; ".repeat(n)}git status`;
    for (const [n, want] of [[4, false], [5, true]]) if (needsClock(moves(n)) !== want) wrong.push(`${n} folder changes: ${!want}`);
    // And so do many folders and names in one `find`, or many files behind a few changes of the folder.
    const names = (n, before = "") => Array.from({ length: n }, (_, i) => `${before}n${i}`).join(before ? " -o " : " ");
    for (const [command, want] of [[`find ${names(300)} ${names(100, "-name ")} -delete`, true], [`cd a; cd b; cd c; cd d; rm ${names(600)}`, true], [`rm ${names(600)}`, false], [`find . ${names(12, "-name ")} -delete`, false]]) if (needsClock(command) !== want) wrong.push(`${command.slice(0, 40)}...: ${!want}`);
    // The reading with plain escapes is read once, not again for each `\\;#` in it.
    const once = plainEscapes("\\;#'\\'".repeat(3));
    if (plainEscapes(once) !== once) wrong.push("a # behind an escaped sign begins no comment");
    if (answerInTime(new URL("./guard-answers.mjs", import.meta.url).href, "noSuchCheck", []) !== null) wrong.push("a check that can't be worked out there is left to the caller");
    check("a long call without an answer in time is stopped, in each program", wrong);
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${pass}/${total} guard form checks passed`);
process.exitCode = pass === total ? 0 : 1;
