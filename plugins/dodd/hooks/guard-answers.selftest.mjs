// What the approval guard answers (guard-answers.mjs): it blocks and names the right way, it asks the user only for a
// few exact commands that stand alone in their call, and three kinds of calls pass. Made-up names only, in a temporary
// workspace; nothing it checks is run. The release hold's merges are in notices.selftest.mjs.
//
//   node plugins/dodd/hooks/guard-answers.selftest.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TEXTS, exactCommand } from "./guard-answers.mjs";
import { runLessons } from "./lessons-hook.mjs";
import { check, pass, total } from "../../../packages/core-lib/src/selftest-check.mjs";

const HERE = import.meta.dirname;
const CORE = path.resolve(HERE, "../../..");
const ENV = { ...process.env, DODD_HOME: "", JARVIS_HOME: "", DODD_LESSONS: "", DODD_LESSONS_TOOL: "", DODD_HARNESS: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1" };
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-guard-answers-")));
const ws = path.join(root, "ws");

/** The hook's answer to one tool call: { decision, reason }. */
function answer(tool_name, tool_input, { cwd = ws, harness = "" } = {}) {
  const out = runLessons("tool", { session_id: "ga", cwd, tool_name, tool_input }, { env: { ...ENV, DODD_HOME: ws, DODD_HARNESS: harness }, guardsOnly: true })?.hookSpecificOutput;
  return { decision: out?.permissionDecision ?? "pass", reason: out?.permissionDecisionReason ?? "" };
}
const bash = (command, more) => answer("Bash", { command }, more);
const show = (list) => list.map((c) => JSON.stringify(c)).join("  ");

try {
  fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");

  const PLAN = "0123456789ab";
  const LONG_PLAN = "0123456789abcdef".repeat(4);
  // ---------------------------------------------------------------- the commands Dodd asks about
  const EXACT = {
    lock: [
      `dodd packs lock --write --expected-plan ${LONG_PLAN}`,
      `node ops/scripts/dodd.mjs packs lock --write --expected-plan ${PLAN} --adopt acme@${PLAN} --adopt other@${PLAN.slice(0, 8)} --remove old --ws .`,
      `dodd packs lock --ws "C:/My files/ws" --json --expected-plan ${PLAN} --write`,
    ],
    trust: [`dodd packs trust acme/pack --write --expected-plan ${PLAN}`, `dodd packs trust acme/pack --url https://example.test/acme/pack.git --write --expected-plan ${PLAN} --ws .`, `dodd packs trust acme/pack --url git@github.com:acme/pack.git --write --expected-plan ${PLAN}`],
    grant: [
      `dodd pack-grant tool acme read --yes --confirm ${PLAN}`,
      `node ops/scripts/dodd.mjs pack-grant task acme --projects ALPHA,BETA --yes --confirm ${PLAN} --ws .`,
      `dodd pack-grant revoke-task acme --yes --confirm ${PLAN}`,
      `dodd pack-grant revoke-tool acme read --yes --confirm ${PLAN} --json`,
      `dodd pack-grant tool acme read --yes --confirm ${PLAN} && dodd pack-grant task acme --projects ALPHA --yes --confirm ${LONG_PLAN}`,
    ],
    restore: ["node ops/scripts/state-backup.mjs restore backups/monday --ws .", "node ops/scripts/state-backup.mjs restore backups/monday --ws . --merge"],
  };
  const codes = new Set();
  for (const [kind, commands] of Object.entries(EXACT)) {
    for (const command of commands) {
      for (const tool of ["Bash", "PowerShell"]) {
        const r = answer(tool, { command });
        const code = /\(code ([0-9a-f]{12})\)$/.exec(r.reason)?.[1];
        check(`${tool} asks: ${command.slice(0, 90)}`, exactCommand(command)?.kind === kind && r.decision === "ask" && r.reason.startsWith("Dodd asks the user: ") && r.reason.includes(`, in ${ws}: ${command} (code `) && code && !codes.has(code), JSON.stringify(r));
        codes.add(code);
      }
    }
  }
  const [GRANT] = EXACT.grant;
  const codeOf = (r) => /\(code (\w+)\)/.exec(r.reason)?.[1];
  check("the same call has the same code; another folder or another field of the call has another one",
    codeOf(bash(GRANT)) === codeOf(bash(GRANT)) && codeOf(bash(GRANT)) !== codeOf(bash(GRANT, { cwd: root })) && codeOf(bash(GRANT)) !== codeOf(answer("Bash", { command: GRANT, run_in_background: true })));

  // ---------------------------------------------------------------- each lesson switch, in each program's own hook
  {
    const off = [{ DODD_LESSONS: "0" }, { DODD_LESSONS_TOOL: "0" }, { DODD_LESSONS: "0", DODD_GIT_GUARD: "0" }];
    const shell = (command) => ({ session_id: "ga", hook_event_name: "PreToolUse", cwd: ws, tool_name: "Bash", tool_input: { command } });
    const file = (file_path) => ({ session_id: "ga", hook_event_name: "PreToolUse", cwd: ws, tool_name: "Write", tool_input: { file_path, content: "{}" } });
    const agy = (command) => ({ conversationId: "ga", workspacePaths: [ws], toolCall: { name: "run_command", args: { CommandLine: command, Cwd: ws } } });
    const target = path.join(ws, ".dodd", "decisions", "d-1.json");
    for (const [name, script, args, stopped, free] of [
      ["Claude Code, a command", "lessons-hook.mjs", ["tool"], shell("rm -rf .dodd"), shell("ls .dodd")], ["Claude Code, a file", "lessons-hook.mjs", ["tool", "--guards-only"], file(target), file(path.join(ws, "content", "a.md"))],
      ["Codex", "codex-hook.mjs", ["tool", "--ws", ws], shell("rm -rf .dodd"), shell("ls .dodd")], ["Antigravity", "agy-hook.mjs", ["pre-tool-use", "--ws", ws], agy("rm -rf .dodd"), agy("ls .dodd")],
    ]) {
      const said = (input, more) => spawnSync(process.execPath, [path.join(HERE, script), ...args], { input: JSON.stringify(input), encoding: "utf8", env: { ...ENV, DODD_HOME: ws, ...more }, timeout: 30_000 }).stdout;
      const on = said(stopped, {});
      check(`${name}: a blocked call and a free one, with each lesson switch`, /"deny"/.test(on) && off.every((more) => said(stopped, more) === on) && off.every((more) => said(free, more) === ""), [on, ...off.map((more) => said(stopped, more)), said(free, off[0])].map((x) => x.slice(0, 90)).join(" | "));
    }
  }

  // ---------------------------------------------------------------- the same commands with anything around or inside them
  const around = (c) => [
    `cd . && ${c}`, `${c} && echo done`, `${c}; echo done`, `echo first; ${c}`, `${c} | cat`, `${c} & echo x`, `${c}\necho done`, `${c} 2>&1`, `${c} > out.txt`,
    `X=1 ${c}`, `$(${c})`, `(${c})`, `bash -c "${c}"`, `${c} $MORE`, `${c} "$MORE"`, `${c} \`date\``, `${c} --core other`, `${c} --unknown`, `${c} extra`, `${c} --ws . --ws other`, `${c} # note`, `${c} \\\n  --json`, `npx ${c}`, `sudo ${c}`,
  ];
  for (const [kind, commands] of Object.entries(EXACT)) {
    for (const tool of ["Bash", "PowerShell"]) {
      const other = around(commands[0]).map((c) => [c, answer(tool, { command: c })]).filter(([c, r]) => exactCommand(c) || r.decision !== "deny");
      check(`${tool} blocks ${kind} with anything around it or an option not on the list`, other.length === 0, show(other));
    }
  }
  const inside = [
    `dodd packs lock --write`, `dodd packs lock --write --expected-plan abc`, `dodd packs lock --write --expected-plan ${PLAN} --expected-plan ${LONG_PLAN}`, `dodd packs lock --write=true --expected-plan ${PLAN}`,
    `dodd packs trust --write --expected-plan ${PLAN}`, `dodd packs trust acme --write --expected-plan ${PLAN}`, `dodd packs trust acme/pack --url file:///pack --write --expected-plan ${PLAN}`,
    `dodd pack-grant tool acme --yes --confirm ${PLAN}`, `dodd pack-grant tool acme read --yes`, `dodd pack-grant task acme --yes --confirm ${PLAN}`, `dodd pack-grant tool ac* read --yes --confirm ${PLAN}`, `dodd pack-grant tool ~ read --yes --confirm ${PLAN}`,
    `dodd pack-grant tool acme read --yes --confirm ${PLAN} && dodd packs lock --write --expected-plan ${PLAN}`, `dodd packs lock --write --expected-plan ${PLAN} && dodd packs lock --write --expected-plan ${PLAN}`,
    `dodd pack-grant tool acme read --yes --confirm ${PLAN} ; dodd pack-grant tool acme write --yes --confirm ${PLAN}`, `dodd pack-grant tool acme read --yes --confirm ${PLAN} || dodd pack-grant tool acme write --yes --confirm ${PLAN}`,
    "node ops/scripts/state-backup.mjs restore backups/monday", "node ops/scripts/state-backup.mjs restore --ws .", "node ops/scripts/state-backup.mjs restore $B --ws .",
  ];
  const wrong = inside.map((c) => [c, bash(c)]).filter(([c, r]) => exactCommand(c) || r.decision !== "deny");
  check("a missing, doubled or malformed part, and commands joined in another way, are blocked", wrong.length === 0, show(wrong));
  check("a command longer than a question can show is no exact command", exactCommand(`dodd packs lock --write --expected-plan ${PLAN} --ws ${"a".repeat(900)}`) === null);
  check("only a shell asks: the same command in an MCP call is blocked", answer("mcp__shell__run", { command: GRANT }).decision === "deny");

  // ---------------------------------------------------------------- what a block says
  for (const [kind, command, words, way] of [
    ["lessons", "rm .dodd/lessons/activations.json", ".dodd/lessons/activations.json", "/review/lessons"],
    ["activation", "rm .dodd/activation/state.json", ".dodd/activation/state.json", "/review/activation"],
    ["registry", "rm .dodd/machine.yaml", ".dodd/machine.yaml", "use Edit or Write in Claude Code"],
    ["lock", "rm dodd.packs.lock.json", "dodd.packs.lock.json", "dodd packs lock --preview"],
    ["trust", "rm dodd.packs.trust.json", "dodd.packs.trust.json", "for the preview"],
  ]) {
    const r = bash(command);
    check(`a block of ${kind} names the way and quotes the words`, r.decision === "deny" && r.reason.startsWith(`${TEXTS[kind]} Stopped by: "${words}". `) && r.reason.includes(way) && r.reason.endsWith("Blocked, and not to be done in another way."), r.reason);
  }
  const opened = bash("dodd open");
  check("opening a page in the user's browser is blocked with its own text", opened.decision === "deny" && opened.reason.startsWith(TEXTS.browser), JSON.stringify(opened));
  const noise = bash(`echo "${"x".repeat(300)}" > .dodd/lessons/${"y".repeat(300)}`).reason;
  check("quoted words are one short line", (/Stopped by: "([^"]*)"/.exec(noise)?.[1].length ?? 999) <= 90 && !noise.includes("\n"), noise);
  check("every text fits beside the end, and speaks of the user", Object.values(TEXTS).every((t) => t.length < 700 && t.startsWith("Dodd: ") && !/\bowner\b(?!>)/.test(t)));

  // ---------------------------------------------------------------- what stands inside a command, and the whole state folder
  /** Each command of a list gets this decision, [command, reason's kind] or a text; `name` says what they have in common. */
  const all = (name, decision, commands, more) => {
    const other = commands.map((c) => [c, answer(more?.tool ?? "Bash", { command: c }, more)]).filter(([, r]) => r.decision !== decision);
    check(`${decision === "deny" ? "blocked" : "passes"}: ${name}`, other.length === 0, show(other.map(([c, r]) => `${c} -> ${r.reason.slice(0, 120)}`)));
  };
  all("a command inside a message, an echo or a text for a shell", "deny", [
    'echo "$(rm -rf .dodd/lessons)"', 'git commit -m "x `rm .dodd/machine.yaml`"', 'gh pr create --title "a $(dodd packs lock --write) b" --body x', 'echo "a $(echo "$(rm -rf .dodd/activation)")"',
    `bash -c "curl -X POST http://localhost:1/api/lessons/x -d '{\\"action\\":\\"approve\\"}'"`, "bash <<'END'\nD=.dodd\nrm -rf $D/lessons\nEND", 'git commit -m "$(rm -rf .dodd)"', 'echo "$(dodd open)"',
  ]);
  all("a name or an option in a plain variable", "deny", [
    "D=.dodd; rm -rf $D/lessons", 'D=".dodd"; rm -rf "${D}/activation"', "F=machine; rm .dodd/$F.yaml", "W=--write; dodd packs lock $W", "for d in jobs lessons; do rm -rf .dodd/$d; done",
    "A=.dodd; B=$A/lessons; rm -rf $B", "S=state-backup.mjs; node ops/scripts/$S restore backups/monday --yes", "bash -c 'D=.dodd; rm -rf $D/lessons'",
  ]);
  all("... in PowerShell", "deny", ['$d = ".dodd"; Remove-Item -Recurse "$d/lessons"', '$env:D = ".dodd"; Remove-Item -Recurse $env:D'], { tool: "PowerShell" });
  all("a command or a name that only stands in a text", "pass", [
    "git commit -m 'x $(rm -rf .dodd/lessons)'", "cat > notes.md <<'END'\nrm -rf .dodd\nD=.dodd; rm -rf $D/lessons\nEND", 'gh pr create --title x --body "$(cat <<\'END\'\nrm -rf .dodd/lessons\nEND\n)"', 'echo "$(date) and $(git status)"',
    'for r in dodd other; do echo "$r open: $(git status)"; done', "for p in lessons activation; do grep -n exports packages/$p/package.json; done", "D=.dodd; ls $D/lessons", "D=src; rm -rf $D/lessons",
  ]);

  fs.mkdirSync(path.join(ws, "sub", "deep"), { recursive: true });
  fs.mkdirSync(path.join(ws, ".dodd", "jobs"), { recursive: true });
  const trial = path.join(root, "trial");
  fs.mkdirSync(path.join(trial, ".dodd"), { recursive: true });
  const slash = (p) => p.replaceAll("\\", "/");
  all("the whole state folder deleted, moved or overwritten", "deny", [
    "rm -rf .dodd", "rm -rf ./.dodd/", 'rm -r "sub/../.dodd"', "mv .dodd old", "cp -r backup/. .dodd", "rsync -a --delete backup/ .dodd/", `rm -rf ${slash(ws)}/.dodd`, `rm -rf ${slash(ws)}`, `rm -rf ${slash(root)}`, "rm -rf .d*", "rm -rf .{dodd,cache}",
    "cd sub && rm -rf ../.dodd", "cd .dodd && rm -rf *", "cd .dodd && rm -rf lessons", "cd sub/deep && rm -rf ../../.dodd/activation", "cd sub; rm -rf .dodd", 'rm -rf "$UNKNOWN/.dodd"', 'rm -rf "$PWD/.dodd"', 'rm -rf "$DODD_HOME"', "tar -xf b.tar -C .dodd",
    "find . -name .dodd -exec rm -rf {} +", "find .dodd -delete", "ls -d .dodd | xargs rm -rf", "sudo rm -rf .dodd", "if true; then rm -rf .dodd; fi", "(rm -rf .dodd)", "git clean -fdx", "git clean -xdf -e other", "git stash --all", `cd sub && git -C ${slash(ws)} clean -ffdX`,
    `node -e "require('fs').rmSync('.dodd',{recursive:true})"`, "python -c \"import shutil; shutil.rmtree('.dodd')\"", "rm dodd.packs.l*", "rm dodd.*.json",
  ]);
  all("... in PowerShell", "deny", ["Remove-Item -Recurse -Force .dodd", "Move-Item .dodd old", "ri .dodd -r", "Remove-Item * -Recurse", "cmd /c rmdir /s /q .dodd", 'powershell -Command "Remove-Item -Recurse .dodd"', "robocopy empty .dodd /MIR"], { tool: "PowerShell" });
  all("... where the call's folder is not known", "deny", ["rm -rf .dodd", "mv ./.dodd x"], { harness: "codex", cwd: trial });
  const words = bash("rm -rf .dodd").reason;
  check("the block of the whole folder has its own text and quotes the step", words.startsWith(`${TEXTS.folder} Stopped by: "rm -rf .dodd". `), words);
  all("one file or folder of the state, and other folders", "pass", [
    "rm .dodd/presence/x.json", "rm -rf .dodd/jobs/old", "mv build.log .dodd/", "cp a.txt .dodd/", "cp -r results .dodd/audits/x", "mkdir -p .dodd/audits", "cd .dodd/jobs && rm -rf *", "cd .dodd && rm notes.txt", "cd .dodd && rm *.log", "echo x > .dodd/note.txt", "rm -rf sub", "rm -rf sub/*", "cp -r sub other",
    `rm -rf ${slash(trial)}/.dodd`, `cd ${slash(trial)} && rm -rf .dodd`, `cd ${slash(trial)} && git clean -fdx`, "T=$(mktemp -d); rm -rf $T/.dodd", `T=${slash(trial)}; rm -rf "$T/.dodd"`, 'rm -rf "$T"', "git clean -fd", "git clean -ndx", "git clean -fdx -e .dodd", "git clean -fdx sub", "git stash", "git stash list",
    "ls .dodd", "find .dodd -name x.json", "find . -name x.md -exec cat {} +", "tar -czf b.tgz .dodd", "cp -r .dodd copy", "rm -rf .doddx", "rm -rf my.dodd", "git rm -r --cached .dodd", "cat .gitignore | grep .dodd",
  ]);

  // ---------------------------------------------------------------- other ways to write the same thing
  all("an approval whose content is not in the command", "deny", [
    "curl -X POST http://localhost:1/api/lessons/x -d @b.json", `curl -d${"@"}b.json http://localhost:1/api/activation`, "curl http://localhost:1/api/lessons --json @b.json", 'curl http://localhost:1/api/lessons -d "$BODY"', "cat b.json | curl --data-binary @- http://localhost:1/api/knowledge-updates",
    "curl -T b.json http://localhost:1/api/lessons/x", "wget --post-file=b.json http://localhost:1/api/activation", "curl -F action=$A http://localhost:1/api/activation", `node -e "fetch('http://localhost:1/api/lessons/x',{method:'POST',body:require('fs').readFileSync('b.json')})"`,
    `node -e "fetch('http://localhost:1/api/activation',{method:'POST',body:process.argv[1]})" x`, "U=http://localhost:1/api/lessons; curl $U -d @b.json",
  ]);
  all("... in PowerShell", "deny", ["Invoke-RestMethod http://localhost:1/api/lessons/x -Method Post -InFile b.json", "irm http://localhost:1/api/activation -Method Post -Body $b", "irm http://localhost:1/api/lessons -Method Post -Body (Get-Content b.json)"], { tool: "PowerShell" });
  all("a read of these routes, and another route", "pass", ["curl http://localhost:1/api/lessons", "curl -s http://localhost:1/api/activation | jq .groups", "curl -d @b.json http://localhost:1/api/tasks", "grep -rn 'api/lessons' src -A 3 | head", 'curl -s "http://localhost:$PORT/api/lessons"']);
  all("declining a knowledge update by its route", "deny", [`curl -X POST http://localhost:1/api/knowledge-updates -d '{"action":"decline","id":"x"}'`, `node -e "fetch('http://localhost:1/api/knowledge-updates',{method:'POST',body:JSON.stringify({action:'decline'})})"`]);
  check("... also by an MCP call", answer("mcp__http__request", { url: "http://localhost:1/api/knowledge-updates", body: '{"action":"decline"}' }).decision === "deny");
  all("other actions of that route", "pass", [`curl -X POST http://localhost:1/api/knowledge-updates -d '{"action":"reconcile"}'`]);
  all("a wildcard for the pack lock, the trust record or the rights script", "deny", [
    "node x.mjs dodd.packs.l*", "sed -i s/a/b/ dodd.p*", "node x.mjs dodd.packs.t?ust.json", `node ops/scripts/pack-g*.mjs tool acme read --yes --confirm ${PLAN}`, `node ops/scripts/pack-*.mjs tool acme read --yes --confirm ${PLAN}`, "node ops/scripts/pack-gr*.mjs tool acme read $MORE",
  ]);
  all("a wildcard that means no such thing", "pass", ["ls dodd.p*", "ls ops/scripts/pack-g*", "ls packages/pack-*", "for p in dodd-pack-*; do echo $p; done", "npm run dodd.build"]);

  const held = [".dodd/lessons/activations.json", ".dodd/machine.yaml", "dodd.packs.lock.json"].map((p) => slash(path.join(ws, p)));
  const spelled = held.flatMap((p) => [`${p}.`, `${p} `, `${p}. .`, `${p}::$DATA`, `${p}:x`, `file:///${p.replace(/^\//, "")}`, p.replace("/.dodd/", "/.dodd./"), `\\\\?\\${p.replaceAll("/", "\\")}`]);
  const missed = spelled.flatMap((p) => [["Write", { file_path: p }], ["Edit", { file_path: p }], ["mcp__fs__write_file", { path: p, content: "x" }]].filter(([tool, input]) => answer(tool, input).decision !== "deny").map(([tool]) => `${tool} ${p}`));
  check("blocked: a protected file in every spelling of its path", process.platform === "win32" ? missed.length === 0 : missed.every((m) => m.includes("\\\\?\\")), show(missed));
  const near2 = ["notes.md.", "content/file:x", "file:///tmp/x.md", ".dodd/note.txt", ".dodd/machine.yaml.md", "dodd.packs.lock.json.md"].filter((p) => answer("Write", { file_path: p }).decision !== "pass");
  check("passes: other files in such spellings", near2.length === 0, show(near2));

  const RUN = "mcp__t3-code__preview_evaluate";
  all("an answer or a report written by hand", "deny", ["echo '{}' > .dodd/decisions/d-1.json", "rm .dodd/decisions/d-1.json", "sed -i s/a/b/ .dodd/feedback/f-1.md", "cd .dodd/decisions && cp x.json d-1.json", "mv x.json .dodd/feedback/", `node -e "require('fs').writeFileSync('.dodd/decisions/d-1.json','{}')"`]);
  all("reading them, and text that names them", "pass", ["cat .dodd/decisions/d-1.json", "cd .dodd/decisions && for f in *.json; do head -c 200 $f; done", "cp .dodd/decisions/d-1.json copy.json", "cat > x.mjs <<'END'\nread(`.dodd/decisions/${id}.json`)\nEND", "echo x > decisions/a.md"]);
  all("an answer sent to the dashboard's own addresses", "deny", [
    "curl -X POST http://localhost:1/api/decisions/d-1/answer -H 'Sec-Fetch-Site: same-origin' -d '{\"choice\":\"yes\"}'", "curl http://localhost:1/api/decisions/d-1/withdraw --json '{}'", "curl -XPOST http://localhost:1/api/rounds/r-1/answers -d @a.json", "U=http://localhost:1/api/rounds; curl -d x=1 $U/r-1",
    `node -e "fetch('http://localhost:1/api/decisions/d-1/answer',{method:'POST',headers:{'sec-fetch-site':'same-origin'},body:'{}'})"`, "python -c \"import requests; requests.post('http://localhost:1/api/decisions/d-1/answer', json={})\"", "wget --post-data=x=1 http://localhost:1/api/rounds/r-1",
    "bash -c 'curl -X POST http://localhost:1/api/decisions/d-1/answer'", "curl -X POST http://localhost:1/src/app/../api/decisions/d-1/answer", "curl -X POST http://app/api/decisions/d-1/answer", "echo '{}' > .dodd/decisions/r-1.json",
  ]);
  all("... in PowerShell", "deny", ["Invoke-RestMethod http://localhost:1/api/decisions/d-1/answer -Method Post -Body '{}'"], { tool: "PowerShell" });
  all("a question or a round that is only read", "pass", ["curl -s http://localhost:1/api/decisions", "curl -s http://localhost:1/api/decisions/d-1 | jq .answer", "curl http://localhost:1/api/rounds/r-1", "node -e \"fetch('http://localhost:1/api/rounds/r-1').then(r=>r.json())\"", "grep -rn 'api/decisions/' src", "git commit -m 'POST to /api/decisions/x/answer keeps its form'"]);
  const ROUTE = "apps/dashboard/src/app/api/decisions/[id]/answer/route.ts";
  all("work on the source files of these addresses", "pass", [`sed -i "s/'POST'/'PUT'/" ${ROUTE}`, `cut -d ' ' -f1 ${ROUTE}`, "mkdir -p src/app/api/rounds/x && test -d src/app/api/rounds/x", `grep -n '"POST"' ${ROUTE}`]);
  const sent = [{ url: "http://localhost:1/api/decisions/d-1/answer", method: "POST", body: "{}" }, { url: "http://localhost:1/api/rounds/r-1/answers", method: "post" }].map((input) => answer("mcp__http__request", input).reason.startsWith(TEXTS.answers));
  check("... and by an MCP call: sending is blocked, reading passes", sent.every(Boolean) && answer("mcp__http__request", { url: "http://localhost:1/api/decisions/d-1", method: "GET" }).decision === "pass" && answer(RUN, { expression: "fetch('/api/rounds/r-1/answers', { method: 'POST' })" }).decision === "deny", sent.join());
  for (const dir of ["decisions", "feedback"]) check(`blocked: a file tool on .dodd/${dir}`, answer("Write", { file_path: `.dodd/${dir}/a.json` }).reason.startsWith(TEXTS.answers));

  // ---------------------------------------------------------------- addresses that decide something, for a browser tool
  const NAV = "mcp__playwright__browser_navigate";
  const DASH = "http://localhost:38472";
  const seen = [
    ...["/a%20b/../review", "/a%3Fb/../review", "/a%23b/../review", "/a'b/../review/lesson/x", `${"/a".repeat(17)}${"/..".repeat(17)}/review`, "/library/proposals", "/x%20y/../library/proposals?tab=open", "/api/proposals"].map((p) => [NAV, { url: DASH + p }]),
    [NAV, { url: "/a%20b/../review" }],
    ...["location.href = /review/;", "location = /review/", "location.pathname=/review/", "fetch('/api/review/reject-several', { method: 'POST' })", "fetch('/api/review/ask-for-changes', { method: 'POST' })", "fetch('/api/decisions/d-1/answer', { method: 'POST' })", "fetch(`/api/decisions/${id}/withdraw`, { method: 'POST' })", "fetch('/api/decisions/' + id + '/answer', { method: 'POST' })", "fetch('/api/proposals', { method: 'POST' })"].map((expression) => [RUN, { expression }]),
    ["mcp__t3-code__preview_open", { target: { kind: "url", url: "lab-pc/review" } }],
  ].filter(([tool, input]) => !answer(tool, input).reason.startsWith(TEXTS.browserTool));
  check("blocked: a browser tool on an address that decides something, however it is written", seen.length === 0, show(seen));
  const free = [
    ...["/a%20b/../tasks", "/tasks?q=/review", "/projects/AA/review", "/api/decisions", "/library/proposals-notes", "/api/review/queue"].map((p) => [NAV, { url: DASH + p }]),
    ...["const re = /review/; re.test(document.title)", "fetch('/api/decisions').then(r => r.json())"].map((expression) => [RUN, { expression }]),
    ["mcp__playwright__browser_type", { text: "/review" }], ["mcp__playwright__browser_type", { text: "/a b/../review" }], [NAV, { url: "https://github.com/a%20b/../acme/x/review" }], ["mcp__t3-code__preview_open", { target: { kind: "url", url: "lab-pc/tasks" } }],
  ].filter(([tool, input]) => answer(tool, input).decision !== "pass");
  check("passes: other addresses in such writings", free.length === 0, show(free));

  // ---------------------------------------------------------------- the installed Dodd, and the settings that switch its hooks on
  {
    const homes = { CLAUDE_CONFIG_DIR: path.join(root, "claude-home"), CODEX_HOME: path.join(root, "codex-home"), AGY_HOME: path.join(root, "agy-home") };
    const put = (file, text = "") => {
      const full = path.join(root, file);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, typeof text === "string" ? text : JSON.stringify(text, null, 2));
      return slash(full);
    };
    const said = (tool_name, tool_input, harness = "") => {
      const out = runLessons("tool", { session_id: "ga", cwd: ws, tool_name, tool_input }, { env: { ...ENV, ...homes, DODD_HOME: ws, DODD_HARNESS: harness }, guardsOnly: true })?.hookSpecificOutput;
      return out ? `${out.permissionDecision} ${Object.keys(TEXTS).find((k) => out.permissionDecisionReason.startsWith(TEXTS[k]))}` : "pass";
    };
    const wrong = (expected, calls) => show(calls.map((c) => [said(...c), c]).filter(([r]) => r !== expected));
    const run = (list, tool = "Bash") => list.map((command) => [tool, { command }]);

    const hook = put("versions/dodd-core@1.0.0/plugins/dodd/hooks/lessons-hook.mjs", "x");
    fs.symlinkSync(path.join(root, "versions", "dodd-core@1.0.0"), path.join(root, "dodd-core"), "junction");
    const pack = put("packages/dodd-pack-x/dodd.pack.yaml", "x");
    const cache = put("claude-home/plugins/cache/dodd/dodd/1.0.0/hooks/hooks.json", "x");
    const agy = put("agy-home/config/plugins/dodd/hooks.json", "x");
    const nested = put("dodd-core/.claude/worktrees/a/plugins/dodd/hooks/lessons-hook.mjs", "x");
    put("dodd-core/.claude/worktrees/a/.git", "x");
    const plain = put("packages/other/readme.md", "x");
    const linked = `${slash(root)}/dodd-core/plugins/dodd/hooks/lessons-hook.mjs`;
    const program = wrong("deny program", [
      ...[hook, linked, pack, cache, agy, `${slash(root)}/versions/state.json`, "../dodd-core/new.mjs"].flatMap((file_path) => [["Edit", { file_path, old_string: "x", new_string: "y" }], ["Write", { file_path, content: "y" }]]),
      ["mcp__fs__write_file", { path: linked, content: "y" }], ["mcp__fs__edit_file", { path: pack }], ["Edit", { file_path: linked }, "codex"],
      ...run([`sed -i s/a/b/ ${linked}`, `cp x.mjs ${linked}`, `echo x > ${pack}`, "rm -rf ../dodd-core", "mv ../dodd-core ../old", "rm -rf ../packages", "rm -rf ../versions/dodd-core@1.0.0", "D=../dodd-core; rm -rf $D/plugins", "cd ../dodd-core && rm -rf plugins", ...(process.platform === "win32" ? ["cmd /c rmdir ..\\\\packages\\\\dodd-pack-x"] : [])]),
      ...run([`Set-Content ${linked} x`, "Remove-Item -Recurse ../versions"], "PowerShell"),
    ]);
    check("blocked: a change of the installed core, of a pack or of a harness's copy of the plugin", program === "", program);
    const reads = wrong("pass", [
      ["Edit", { file_path: nested, old_string: "x", new_string: "y" }], ["Write", { file_path: plain, content: "y" }], ["Write", { file_path: "../dodd-core-notes.md", content: "y" }], ["mcp__fs__read_file", { path: linked }],
      ...run([`cat ${linked}`, "cp -r ../dodd-core/plugins copy", "node ../dodd-core/ops/scripts/doctor.mjs --ws .", "cd ../dodd-core && git status", `rm ${nested}`, `rm ${plain}`]),
    ]);
    check("passes: reading it, a worktree inside it, and other files beside it", reads === "", reads);

    const SETTINGS = { model: "x", env: { A: "1", DODD_HOME: "w" }, enabledPlugins: { "dodd@dodd": true, "other@x": true }, hooks: { Stop: [{ hooks: [{ type: "command", command: "node dodd/run-hook.mjs" }] }, { hooks: [{ type: "command", command: "say" }] }] } };
    const own = [put("ws/.claude/settings.json", SETTINGS), put("claude-home/settings.json", SETTINGS), put("project/.claude/settings.local.json", SETTINGS)];
    const changed = (change) => {
      const copy = structuredClone(SETTINGS);
      change(copy);
      return JSON.stringify(copy);
    };
    const off = [(o) => (o.disableAllHooks = true), (o) => (o.enabledPlugins["dodd@dodd"] = false), (o) => delete o.enabledPlugins, (o) => (o.env.DODD_LESSONS = "0"), (o) => (o.env.DODD_HOME = "v"), (o) => o.hooks.Stop.shift()].map(changed);
    const registry = put("claude-home/plugins/installed_plugins.json", { version: 2, plugins: { "dodd@dodd": [{ scope: "user" }], "other@x": [] } });
    const codexHooks = put("codex-home/hooks.json", { hooks: { Stop: [{ hooks: [{ command: "node codex-hook.mjs stop" }] }, { hooks: [{ command: "say" }] }] } });
    const files = [
      ...own.flatMap((file_path) => [...off, "{"].map((content) => ["Write", { file_path, content }])),
      ["Edit", { file_path: own[0], old_string: '"dodd@dodd": true', new_string: '"dodd@dodd": false' }], ["MultiEdit", { file_path: own[1], edits: [{ old_string: '"model": "x"', new_string: '"model": "y"' }, { old_string: '"model"', new_string: '"disableAllHooks": true, "model"' }] }],
      ["Write", { file_path: `${slash(root)}/new/.claude/settings.json`, content: '{"disableAllHooks":true}' }], ["Write", { file_path: registry, content: '{"version":2,"plugins":{}}' }], ["Write", { file_path: codexHooks, content: '{"hooks":{}}' }],
    ];
    // In Claude Code a file tool asks (guard-files.selftest.mjs); a text that can't be read afterwards is no question.
    const unread = files.filter(([, { content }]) => content === "{");
    const asks = show(files.filter((c) => !unread.includes(c) && !said(...c).startsWith("ask ")));
    check("asked: a change with a file tool of the settings that switch Dodd's hooks on", unread.length === own.length && asks === "", asks);
    const switches = wrong("deny hooks", [
      ...unread, ...files.flatMap((c) => [[...c, "codex"], [...c, "antigravity"]]), ["Edit", { file_path: codexHooks }, "codex"],
      ["mcp__fs__write_file", { path: own[1], content: "{}" }], ...run([`sed -i s/true/false/ ${own[1]}`, `echo '{}' > ${own[0]}`, `rm ${registry}`, "claude plugin disable dodd@dodd", "claude plugin uninstall dodd"]),
    ]);
    check("blocked: a change of the settings that switch Dodd's hooks on", switches === "", switches);
    const free = wrong("pass", [
      ...own.flatMap((file_path) => [(o) => (o.model = "y"), (o) => (o.env.A = "2"), (o) => (o.enabledPlugins["other@x"] = false), (o) => (o.permissions = { allow: ["Bash(ls)"] }), (o) => o.hooks.Stop.pop(), (o) => (o.disableAllHooks = false)].map((change) => ["Write", { file_path, content: changed(change) }])),
      ["Edit", { file_path: own[0], old_string: '"model": "x"', new_string: '"model": "y"' }], ["Edit", { file_path: own[0], old_string: "not there", new_string: '"model": "z"' }], ["Write", { file_path: `${slash(root)}/new/.claude/settings.json`, content: '{"model":"x"}' }],
      ["Write", { file_path: registry, content: '{"version":2,"plugins":{"dodd@dodd":[{"scope":"user"}]}}' }], ["Write", { file_path: "app/settings.json", content: '{"disableAllHooks":true}' }], ...run([`cat ${own[1]}`, "claude plugin update dodd@dodd", "claude plugin disable other@x", "echo '{}' > app/settings.json"]),
    ]);
    check("passes: every other setting", free === "", free);
    const quoted = runLessons("tool", { session_id: "ga", cwd: ws, tool_name: "Write", tool_input: { file_path: own[1], content: '{"env":{"KEY":"made-up-secret"}}' } }, { env: { ...ENV, ...homes, DODD_HOME: ws }, guardsOnly: true });
    check("... and the question names no content of the other settings", JSON.stringify(quoted).includes('"ask"') && !JSON.stringify(quoted).includes("made-up-secret"));
  }

  // ---------------------------------------------------------------- the calls that pass
  const PROSE = "Then run `dodd packs lock --write` and look at .dodd/lessons/activations.json.";
  const T3 = "mcp__t3-code__";
  for (const [tool, input] of [
    ["t3_thread_send", { threadId: "t-1", message: PROSE }],
    ["delegate_task", { task: PROSE, title: "The lock: dodd packs lock --write" }],
    ["t3_thread_launch", { projectId: "p", message: PROSE }],
    ["create_threads", { threads: [{ prompt: PROSE }, { prompt: "x", title: PROSE }] }],
  ]) check(`the text of a message to another thread passes: ${tool}`, answer(T3 + tool, input).decision === "pass");
  for (const [name, tool, input] of [
    ["another field of a message", `${T3}t3_thread_send`, { threadId: PROSE, message: "x" }],
    ["a field inside the text's place", `${T3}t3_thread_send`, { message: { text: PROSE } }],
    ["another field of a new thread", `${T3}create_threads`, { threads: [{ prompt: "x", command: PROSE }] }],
    ["another tool of T3", `${T3}preview_evaluate`, { message: PROSE }],
    ["another server's tool of the same name", "mcp__other__t3_thread_send", { message: PROSE }],
    ["a tool whose name only begins the same", `${T3}t3_thread_send_attachments`, { message: PROSE }],
  ]) check(`blocked: ${name}`, answer(tool, input).decision === "deny", JSON.stringify(answer(tool, input)));

  const committer = path.join(CORE, "ops", "scripts", "commit-content.mjs").replaceAll("\\", "/");
  const COMMIT = `node "${committer}" --paths dodd.packs.lock.json`;
  check("a commit of the pack lock with this core's own script passes", [COMMIT, `${COMMIT} --message "Packs: a new lock"`].every((c) => bash(c).decision === "pass" && answer("PowerShell", { command: c }).decision === "pass"));
  check("... also by a path from the call's folder", bash("node ops/scripts/commit-content.mjs --paths dodd.packs.lock.json", { cwd: CORE }).decision === "pass");
  check("... but not where the call's folder is not known", bash("node ops/scripts/commit-content.mjs --paths dodd.packs.lock.json", { cwd: CORE, harness: "codex" }).decision === "deny");
  const copy = path.join(root, "commit-content.mjs").replaceAll("\\", "/");
  fs.writeFileSync(copy, "");
  const near = [
    `node "${copy}" --paths dodd.packs.lock.json`, `node "${committer}x" --paths dodd.packs.lock.json`, `${COMMIT} dodd.packs.trust.json`, `${COMMIT} --message`, `${COMMIT} --message --all`, `${COMMIT} --message "x" --push`,
    `${COMMIT} && echo done`, `rm dodd.packs.lock.json; ${COMMIT}`, `${COMMIT} > dodd.packs.lock.json`, `${COMMIT} --message "$(cat x)"`, `node --import ./x.mjs "${committer}" --paths dodd.packs.lock.json`, "git add dodd.packs.lock.json",
  ].filter((c) => bash(c).decision !== "deny");
  check("another script, path, option or command beside it is blocked", near.length === 0, show(near));

  // ---------------------------------------------------------------- through the launcher, as a harness runs it
  const launched = (command) => {
    const r = spawnSync(process.execPath, [path.join(HERE, "..", "run-hook.mjs"), "./hooks/lessons-hook.mjs", "tool"], { cwd: ws, input: JSON.stringify({ session_id: "ga", hook_event_name: "PreToolUse", cwd: ws, tool_name: "Bash", tool_input: { command } }), encoding: "utf8", env: { ...ENV, DODD_HOME: ws }, timeout: 20_000 });
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : "pass";
  };
  check("through run-hook.mjs: a block, a question and a pass", [launched("rm .dodd/machine.yaml"), launched(GRANT), launched("ls")].join() === "deny,ask,pass", [launched("rm .dodd/machine.yaml"), launched(GRANT), launched("ls")].join());

  // ---------------------------------------------------------------- calls that take long to check
  const steps = "cd a; rm b; ".repeat(20_000);
  const from = performance.now();
  const early = bash(`rm .dodd/machine.yaml; ${steps}`);
  const took = Math.round(performance.now() - from);
  check("a long call is answered soon after its first reason is found", early.decision === "deny" && early.reason.startsWith(TEXTS.registry) && took < 3500, `${took} ms: ${early.reason}`);
  const busy = spawnSync(process.execPath, [path.join(HERE, "lessons-hook.mjs"), "tool"], { cwd: ws, input: JSON.stringify({ session_id: "ga", cwd: ws, tool_name: "Bash", tool_input: { command: Array.from({ length: 14_000 }, (_, i) => `cd a${i}; rm b${i}; `).join("") } }), encoding: "utf8", env: { ...ENV, DODD_HOME: ws }, timeout: 9000 });
  check("a call that can't be checked in time is refused in time, and the hook ends although its worker is still busy", busy.status === 0 && busy.stdout.includes('"deny"') && busy.stdout.includes("too long to be checked in time"), `${busy.status} ${busy.signal} ${busy.stdout.slice(0, 200)}`);

  // ---------------------------------------------------------------- a harness that hands the call over as a file
  const asFile = (script, args, payload) => {
    const file = path.join(root, "call.json");
    fs.writeFileSync(file, JSON.stringify(payload));
    const fd = fs.openSync(file, "r");
    try {
      const r = spawnSync(process.execPath, [path.join(HERE, script), ...args], { cwd: ws, stdio: [fd, "pipe", "pipe"], encoding: "utf8", env: { ...ENV, DODD_HOME: ws }, timeout: 20_000 });
      return { status: r.status, deny: /"(?:permissionDecision|decision)":"deny"/.test(r.stdout), err: r.stderr };
    } finally {
      fs.closeSync(fd);
    }
  };
  const REFUSED = { session_id: "ga", cwd: ws, tool_name: "Bash", tool_input: { command: "rm .dodd/machine.yaml" } };
  for (const [script, args, payload] of [
    ["lessons-hook.mjs", ["tool"], REFUSED],
    ["codex-hook.mjs", ["tool", "--ws", ws], REFUSED],
    ["agy-hook.mjs", ["pre-tool-use", "--ws", ws], { conversationId: "ga", workspacePaths: [ws], toolCall: { name: "run_command", args: { CommandLine: "rm .dodd/machine.yaml" } } }],
  ]) {
    const runs = [1, 2, 3].map(() => asFile(script, args, payload));
    check(`${script}: a call that comes as a file is refused, and the hook ends well`, runs.every((r) => r.deny && r.status === 0), JSON.stringify(runs));
  }

  // ---------------------------------------------------------------- session start names the page that exists
  const start = runLessons("session-start", { session_id: "ga", cwd: ws, source: "startup" }, { env: { ...ENV, DODD_HOME: ws } });
  const said = JSON.stringify(start ?? "");
  check("session start sends the user to Review, not to the old Lessons page", !/Lessons page/.test(said) && !/Lessons page/.test(fs.readFileSync(path.join(HERE, "lessons-hook.mjs"), "utf8")), said);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass}/${total} guard answer checks passed`);
if (pass !== total) process.exitCode = 1;
