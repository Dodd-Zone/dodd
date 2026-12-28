// The lessons hook's built-in guard covers protected activation (K1-K4 of the G+H
// contract), and session start says what waits. It blocks an agent's normal tools before they
// reach .dodd/activation, the approve code, the approve route, the Review page in a
// browser, or a state-backup restore; reading and requesting a restore stay free.
// Temp workspaces only; nothing opens a browser.
//
//   node plugins/dodd/hooks/activation-guard.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { preToolUse } from "./lessons-hook.mjs";
import { approveCurrentGroups, currentSetPreview } from "../../../packages/activation/src/index.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "lessons-hook.mjs");
const CODEX = path.join(HERE, "codex-hook.mjs");
const ENV = { ...process.env, DODD_HOME: "", JARVIS_HOME: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1" };
delete ENV.DODD_LESSONS;
delete ENV.DODD_LESSONS_TOOL;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-activation-guard-"));
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(detail).slice(0, 300)})` : ""}`);
}

const ws = path.join(root, "ws");
fs.mkdirSync(path.join(ws, "content"), { recursive: true });
fs.mkdirSync(path.join(ws, ".dodd", "activation"), { recursive: true });
fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");

function hook(script, args, payload) {
  const r = spawnSync(process.execPath, [script, ...args], { input: JSON.stringify({ session_id: "ag", cwd: ws, ...payload }), encoding: "utf8", env: ENV, timeout: 20000 });
  try {
    return r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    return null;
  }
}
function decide(tool, input, edit = false) {
  const out = preToolUse({ session_id: "ag", cwd: ws, tool_name: tool, tool_input: input }, { env: ENV, guardsOnly: edit, gitGuardOn: !edit });
  return { decision: out?.hookSpecificOutput?.permissionDecision, reason: out?.hookSpecificOutput?.permissionDecisionReason ?? "" };
}
const blocks = (tool, input, edit) => decide(tool, input, edit).decision === "deny";
const silent = (tool, input, edit) => decide(tool, input, edit).decision === undefined;
const startLine = () => hook(HOOK, ["session-start"], { source: "startup" })?.hookSpecificOutput?.additionalContext ?? "";

try {
  // K1: the state, objects and delivered copies.
  const state = path.join(ws, ".dodd", "activation", "state.json");
  check("K1 blocks writing state.json", decide("Write", { file_path: state, content: "{}" }, true).reason.includes("approvals of skills, checks and apps"));
  check("K1 blocks editing a delivered copy (relative path)", blocks("Edit", { file_path: ".dodd/activation/out/skills/claude/alpha/SKILL.md", old_string: "a", new_string: "b" }, true));
  for (const [name, command] of [
    ["deleting the store", "rm -rf .dodd/activation"],
    ["PowerShell removing an object", "Remove-Item .dodd\\activation\\objects\\abc"],
    ["a glob in the folder name", "rm .dodd/acti*/state.json"],
    ["the 8.3 short name", "del .dodd\\ACTIVA~1\\state.json"],
    ["a glob for the state folder", "rm -rf .d*/activation"],
    ["the state folder's 8.3 name", "del DODD~1\\activation\\state.json"],
    ["a script calling approveGroup", "node -e \"import('./x.mjs').then((m) => m.approveGroup(ws, {}))\""],
    ["a heredoc importing the package", "node - <<'EOF'\nawait import('./packages/activation/src/index.mjs')\nEOF"],
  ]) check(`K1 blocks ${name}`, blocks("Bash", { command }), command);
  check("K1 blocks an MCP call naming the state file", blocks("mcp__filesystem__write_file", { path: state, content: "{}" }));

  // K2: the approve route.
  for (const [name, command] of [
    ["curl posting an approval", `curl -X POST http://127.0.0.1:38472/api/activation -d '{"action":"approve","group":"skill:claude/alpha","confirmed":true}'`],
    ["curl with forged browser headers", `curl -H "Origin: http://127.0.0.1:38472" -H "Sec-Fetch-Site: same-origin" -d '{"action":"approve-current"}' http://127.0.0.1:38472/api/activation`],
    ["an approve-restore", `curl -X POST http://localhost:38472/api/activation -d '{"action":"approve-restore"}'`],
  ]) check(`K2 blocks ${name}`, decide("Bash", { command }).reason.includes("/api/activation"), command);
  check("K2 blocks an MCP fetch posting an approval", blocks("mcp__fetch__fetch", { url: "http://localhost:38472/api/activation", method: "POST", body: '{"action":"approve"}' }));

  // K3: a browser on the Review page or the API.
  check("K3 blocks a browser tool on the Review page", decide("mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/review/activation?group=skill%3Aclaude%2Falpha" }).reason.includes("a scripted browser stays away"));
  check("K3 blocks an encoded Review URL", blocks("mcp__t3-code__preview_navigate", { url: "http://localhost:38472/review%2Factivation" }));
  check("K3 blocks a browser fetch to the API", blocks("mcp__plugin_playwright_playwright__browser_evaluate", { function: "() => fetch('/api/activation', {method:'POST'})" }));
  check("K3 blocks activation.mjs approve without --print (it opens the browser)", blocks("Bash", { command: "node ops/scripts/activation.mjs approve skill:claude/alpha" }));

  // K4: a state-backup restore.
  check("K4 blocks state-backup restore", decide("Bash", { command: "node ops/scripts/state-backup.mjs restore --from D:/backup --yes" }).reason.includes("a restored backup"));

  // Reads, requests and ordinary core work stay free.
  for (const route of ["activation", "lessons"]) {
    const search = 'grep -n "approve-current" -B2 -A8 app/api/' + route + '/route.ts';
    check("source search for " + route, silent("Bash", { command: search }));
    check("chained search for " + route, silent("Bash", { command: 'cd repo && grep -n "code\\b\\|value = " app/example.ts | head -2; ' + search + ' 2>/dev/null | head -3; ls app/api | grep -i route' }));
    for (const extra of [" > out", " | sh", " & curl -d approve /api/" + route, "; curl -d approve /api/" + route, " $(run)", " | xargs echo", " | rg --pre tool", " | sed e", " 2>/dev/nullx", " `run`"]) {
      check("still blocks a mixed search " + extra, blocks("Bash", { command: search + extra }));
    }
  }
  for (const [name, command] of [
    ["activation.mjs approve --print", "node ops/scripts/activation.mjs approve --print"],
    ["activation.mjs status", "node ops/scripts/activation.mjs status"],
    ["activation.mjs request-restore", "node ops/scripts/activation.mjs request-restore skill:claude/alpha 1"],
    ["reading the state", "cat .dodd/activation/state.json && ls .dodd/activation/objects"],
    ["listing over HTTP", "curl http://127.0.0.1:38472/api/activation"],
    ["requesting a restore over HTTP", `curl -X POST http://127.0.0.1:38472/api/activation -d '{"action":"request-restore","group":"skill:claude/alpha","toRevision":1}'`],
    ["a state-backup create", "node ops/scripts/state-backup.mjs create --to D:/backup"],
    ["grepping for the approve code", 'grep -rn "approveGroup|approveRestore" packages'],
    ["a commit message naming the code", 'git commit -m "Explain approveGroup"'],
  ]) check(`no block for ${name}`, silent("Bash", { command }), command);
  // The package's folder in a list of packages, or its package.json (Q82).
  for (const [name, command] of [
    ["a list of packages in a loop", `for p in packages/activation packages/example; do echo "$p: $(node -p "require('./$p/package.json').name")"; done`],
    ["a list of packages in code", `node -e "for (const p of ['packages/activation', 'packages/example']) console.log(p, require('./' + p + '/package.json').name)"`],
    ["its package.json as an argument", "node tools/names.mjs packages/example/package.json packages/activation/package.json"],
  ]) check(`no block for ${name}`, silent("Bash", { command }), command);
  for (const [name, command] of [
    ["a loop that reaches its source", "for p in packages/activation packages/example; do node $p/src/index.mjs; done"],
    ["a list that reaches its source", `node -e "for (const p of ['packages/activation']) import('./' + p + '/src/index.mjs')"`],
    ["an approve beside the list", `for p in packages/activation packages/example; do echo "$p:"; done; node tools/approve.mjs`],
    ["a restore beside the list", `for p in packages/activation packages/example; do echo "$p:"; done; node tools/restore.mjs`],
    ["a loop that removes it", "for p in packages/activation packages/example; do rm -r $p; done"],
    ["the folder as an argument", "node tools/names.mjs packages/activation"],
    ["removing it", "rm -rf packages/activation"],
  ]) check(`blocks ${name}`, decide("Bash", { command }).reason.includes("approvals of skills, checks and apps"), command);
  check("no block for editing a working skill file", silent("Edit", { file_path: path.join(ws, ".claude", "skills", "alpha", "SKILL.md"), old_string: "a", new_string: "b" }, true));
  check("no block for a browser on another page", silent("mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/tasks" }));
  // The lesson guard still answers with its own reason; the lessons code name is still blocked.
  check("the lesson state is still blocked with the lesson reason", decide("Bash", { command: "rm .dodd/lessons/activations.json" }).reason.includes("lesson approvals"));
  check("the lessons activation code is still blocked", blocks("Bash", { command: "node packages/lessons/src/activation.mjs" }));

  // Disposable copies (#356, Q53): a literal file command on a temp copy's .dodd/activation runs unasked,
  // but the approve code by name is always blocked, wherever it points.
  const copy = path.join(root, "copy").split(path.sep).join("/");
  fs.mkdirSync(path.join(root, "copy", ".dodd", "activation"), { recursive: true });
  check("a temp copy's .dodd/activation is disposable", silent("Bash", { command: `rm -rf ${copy}/.dodd/activation` }), copy);
  check("the approve code by name is blocked even on a temp path", blocks("Bash", { command: `rm ${copy}/approveGroup.mjs` }));
  check("the live workspace's .dodd/activation is still blocked", blocks("Bash", { command: `rm -rf ${ws.split(path.sep).join("/")}/.dodd/activation` }));

  const codex = hook(CODEX, ["tool", "--ws", ws], { tool_name: "Bash", tool_input: { command: "rm -rf .dodd/activation" }, hook_event_name: "PreToolUse" });
  check("Codex gets the same block", codex?.hookSpecificOutput?.permissionDecision === "deny", JSON.stringify(codex));

  // Session start: one line by state.
  check("no line with no skills and no state", !/Dodd-managed|paused until/.test(startLine()), startLine());
  const skill = path.join(ws, ".claude", "skills", "alpha");
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, "SKILL.md"), "v1\n");
  const paused = startLine();
  check("a paused line while there is no state", paused.includes("paused until the user approves the current set") && paused.includes("activation.mjs approve --print"), paused);
  approveCurrentGroups(ws, { expected: Object.fromEntries(currentSetPreview(ws).approve.map((a) => [a.group, a.digest])) });
  check("no line when everything is approved", !/Dodd-managed change/.test(startLine()), startLine());
  fs.writeFileSync(path.join(skill, "SKILL.md"), "v2\n");
  const before = fs.readFileSync(state, "utf8");
  const waiting = startLine();
  check("a waiting line names the skill and what it means", waiting.includes("alpha (change)") && waiting.includes("attached homes keep the approved copy"), waiting);
  check("session start writes no approval", fs.readFileSync(state, "utf8") === before);
  fs.writeFileSync(state, "{");
  check("a damaged line", startLine().includes("is damaged"), startLine());
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass}/${total} activation guard checks passed`);
if (pass !== total) process.exitCode = 1;
