// The lessons hook's built-in approval guard covers knowledge updates too (owner
// decision Q1, 2026-12-09: agents propose, only the user applies). It asks before an
// agent's normal tools apply a knowledge update or touch its approval state, and
// leaves proposing and reading alone. Temp workspaces only; nothing opens a browser.
//
//   node plugins/dodd/hooks/knowledge-guard.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "lessons-hook.mjs");
const ENV = { ...process.env, DODD_HOME: "", JARVIS_HOME: "", DODD_LESSONS: "", DODD_LESSONS_TOOL: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1" };
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-knowledge-guard-"));
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(detail).slice(0, 300)})` : ""}`);
}

// A workspace with no lessons at all: the built-in guard must not depend on the store.
const ws = path.join(root, "ws");
fs.mkdirSync(path.join(ws, "content"), { recursive: true });
fs.mkdirSync(path.join(ws, ".dodd", "knowledge-updates"), { recursive: true });
fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");

/** The permission decision the hook gives one tool call ("ask", "deny" or undefined), and its reason. */
function decide(tool, input, edit = false) {
  const r = spawnSync(process.execPath, [HOOK, "tool", ...(edit ? ["--guards-only"] : [])], {
    input: JSON.stringify({ session_id: "kg", cwd: ws, tool_name: tool, tool_input: input }),
    encoding: "utf8",
    env: ENV,
    timeout: 15000,
  });
  let out = null;
  try {
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    out = null;
  }
  return { decision: out?.hookSpecificOutput?.permissionDecision, reason: out?.hookSpecificOutput?.permissionDecisionReason ?? "" };
}
const asks = (tool, input, edit) => decide(tool, input, edit).decision === "ask";
const silent = (tool, input, edit) => decide(tool, input, edit).decision === undefined;
const ID = "3f0c8f3e-8d8e-4d55-9a2b-6f1f2b1e9c11";

try {
  // Applying: the apply route, the old MCP tool, the apply code and its owner switch.
  for (const [name, command] of [
    ["curl posting an apply", `curl -X POST http://127.0.0.1:38472/api/knowledge-updates -H "Content-Type: application/json" -d '{"action":"apply","project":"AA","proposalId":"${ID}","confirmed":true}'`],
    ["curl with forged browser headers", `curl -H "Origin: http://127.0.0.1:38472" -H "Sec-Fetch-Site: same-origin" -d '{"action":"apply"}' http://127.0.0.1:38472/api/knowledge-updates/`],
    ["PowerShell Invoke-RestMethod posting an apply", `Invoke-RestMethod -Method Post -Uri http://localhost:38472/api/knowledge-updates -Body (@{action='apply'} | ConvertTo-Json)`],
    ["a script calling applyUpdate", `node -e "import('@dodd/project-context').then(m => m.createProjectContextService({workspaceRoot: '.'}).applyUpdate({}))"`],
    ["a script calling applyRelatedUpdate", "node scripts/x.mjs applyRelatedUpdate"],
    ["a script passing the owner switch", "node -e \"knowledgeUpdateResponse(body, ws, { ownerClick: true })\""],
  ]) {
    const r = decide("Bash", { command });
    check(`asks before ${name}`, r.decision === "ask" && /knowledge update/i.test(r.reason), JSON.stringify(r));
  }
  check("asks before the old MCP apply tool (an MCP server still on an older core)", asks("mcp__dodd__knowledge_apply_update", { project: "AA", proposalId: ID, reviewedDigest: "a".repeat(64), confirmed: true }));
  check("asks before the plugin-prefixed old MCP apply tool", asks("mcp__plugin_dodd_dodd__knowledge_apply_update", { project: "AA" }));
  check("asks before an MCP call whose arguments post an apply to the route", asks("mcp__fetch__fetch", { url: "http://localhost:38472/api/knowledge-updates", method: "POST", body: '{"action":"apply"}' }));

  // The approval state: proposals and receipts under .dodd/knowledge-updates/.
  const receipt = path.join(ws, ".dodd", "knowledge-updates", `${ID}.receipt.json`);
  check("asks before a file edit of a receipt", asks("Write", { file_path: receipt, content: "{}" }, true));
  check("asks before a file edit of a proposal record (relative path)", asks("Edit", { file_path: `.dodd/knowledge-updates/${ID}.json`, old_string: "a", new_string: "b" }, true));
  for (const [name, command] of [
    ["deleting the update history", "rm -rf .dodd/knowledge-updates"],
    ["rewriting a receipt", `echo '{"status":"applied"}' > .dodd/knowledge-updates/${ID}.receipt.json`],
    ["PowerShell removing a proposal", `Remove-Item .dodd\\knowledge-updates\\${ID}.json`],
    ["a glob in the folder name", "rm .dodd/know*/*.receipt.json"],
    ["the 8.3 short name", "del .dodd\\KNOWLE~1\\x.json"],
    ["a command substitution", "echo $(rm .dodd/knowledge-updates/x.json)"],
  ]) check(`asks before ${name}`, asks("Bash", { command }), command);
  check("asks before an MCP call naming a receipt path", asks("mcp__filesystem__write_file", { path: receipt, content: "{}" }));

  // A browser tool on the review page or its API.
  check("asks before a browser tool on the review page", asks("mcp__plugin_playwright_playwright__browser_navigate", { url: `http://localhost:38472/library/project-context/updates?project=AA&proposalId=${ID}` }));
  check("asks before a browser tool on the review page under Review", asks("mcp__plugin_playwright_playwright__browser_navigate", { url: `http://localhost:38472/review/updates?project=AA&proposalId=${ID}` }));
  // A browser resolves //, /./, /../ and \ before it sends the path: every approval page asks in each form.
  const pathVariants = (p) => {
    const cut = p.lastIndexOf("/");
    return [["//", p.slice(0, cut) + "//" + p.slice(cut + 1)], ["/./", p.slice(0, cut) + "/./" + p.slice(cut + 1)], ["/x/../", p.slice(0, cut) + "/x/../" + p.slice(cut + 1)], ["\\", p.replace(/\//g, "\\")]];
  };
  for (const page of ["/review/updates", "/library/project-context/updates", "/review/activation", "/review/lessons", "/library/lessons"]) {
    for (const [form, p] of pathVariants(page)) check(`asks before a browser tool on ${page} written with ${form}`, asks("mcp__plugin_playwright_playwright__browser_navigate", { url: `http://localhost:38472${p}` }), p);
  }
  check("a browser tool elsewhere with // still does not ask", silent("mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/tasks//list" }));
  check("asks before an encoded review page URL", asks("mcp__t3-code__preview_navigate", { url: "http://localhost:38472/library%2Fproject-context%2Fupdates" }));
  check("asks before a browser tool on the updates API", asks("mcp__plugin_playwright_playwright__browser_evaluate", { function: "() => fetch('/api/knowledge-updates', {method:'POST'})" }));

  // Proposing, reading and ordinary edits stay free.
  for (const [name, command] of [
    ["listing proposals over HTTP", "curl http://127.0.0.1:38472/api/knowledge-updates?project=AA"],
    ["posting a proposal", `curl -X POST http://127.0.0.1:38472/api/knowledge-updates -d '{"action":"propose","project":"AA"}'`],
    ["reading the history", "ls .dodd/knowledge-updates && cat .dodd/knowledge-updates/x.json"],
    ["grepping for the apply code", "grep -rn applyUpdate packages/project-context/src"],
    ["a commit message about applying updates", 'git commit -m "Explain how applyUpdate works"'],
  ]) check(`no ask for ${name}`, silent("Bash", { command }), command);
  check("no ask for an MCP proposal", silent("mcp__dodd__knowledge_propose_update", { project: "AA", sourceId: "s", expectedDigest: "a".repeat(64), text: "x", reason: "r" }));
  check("no ask for an MCP reconcile", silent("mcp__dodd__knowledge_reconcile_update", { project: "AA", proposalId: ID }));
  check("no ask for an edit of a knowledge source (an ordinary content change)", silent("Edit", { file_path: path.join(ws, "content", "projects", "a", "README.md"), old_string: "a", new_string: "b" }, true));
  check("no ask for a browser tool on another page", silent("mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/library/project-context" }));

  // #246 review: normal core development must not ask (shared code, so lessons too).
  const heredocCommit = (word) => `git commit -m "$(cat <<'EOF'\nFix ${word} guard\n\nCo-Authored-By: someone\nEOF\n)"`;
  for (const [name, command] of [
    ["grep -E with | inside quotes", 'grep -rnE "applyUpdate|applyRelatedUpdate|ownerClick" packages apps'],
    ["rg with | inside quotes", 'rg -n "applyUpdate|ownerClick" packages'],
    ["Select-String with | inside quotes", "Select-String -Path packages\\*.ts -Pattern 'applyUpdate|ownerClick'"],
    ["a heredoc commit message naming the apply code", heredocCommit("applyUpdate")],
    ["a heredoc commit message naming the lesson approval code", heredocCommit("approveLesson")],
    ["a heredoc PR body", `gh pr create --title "Guard" --body "$(cat <<'EOF'\nRemoves the ownerClick bypass and .dodd/knowledge-updates writes.\nEOF\n)"`],
    ["git commit -am", 'git commit -am "Rename applyUpdate"'],
    ["gh pr review -b", 'gh pr review 246 -b "ownerClick is fine; approveLesson too"'],
    ["a proposal whose reason says apply", `curl -X POST http://127.0.0.1:38472/api/knowledge-updates -d '{"action":"propose","project":"AA","reason":"apply the new rule"}'`],
  ]) check(`no ask for ${name}`, silent("Bash", { command }), command);
  // ... while what really runs still asks.
  for (const [name, command] of [
    ["a heredoc script calling applyUpdate", "node - <<'EOF'\nimport('@dodd/project-context').then((m) => m.createProjectContextService({ workspaceRoot: '.' }).applyUpdate({}))\nEOF"],
    ["a heredoc script calling approveLesson", "node - <<'EOF'\nawait (await import('./packages/lessons/src/activation.mjs')).approveLesson(ws, 'x', {})\nEOF"],
    ["a stray quote hiding a delete", "echo it's done; rm -rf .dodd/knowledge-updates"],
    ["a quoted pipe before a real delete", 'grep "a|b" notes.md; rm .dodd/knowledge-updates/x.json'],
    ["a commit chained with an apply script", 'git commit -m "x" && node scripts/x.mjs applyUpdate'],
    ["an apply posted as escaped JSON", `Invoke-RestMethod -Method Post -Uri http://localhost:38472/api/knowledge-updates -Body '{\\"action\\":\\"apply\\"}'`],
  ]) check(`asks before ${name}`, asks("Bash", { command }), command);

  // The lesson guard from #238 still answers with its own reason.
  const lesson = decide("Bash", { command: "rm .dodd/lessons/activations.json" });
  check("the lesson state still asks, with the lesson reason", lesson.decision === "ask" && /lesson approval state/.test(lesson.reason), JSON.stringify(lesson));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass}/${total} knowledge guard checks passed`);
if (pass !== total) process.exitCode = 1;
