// The lessons hook's guard covers project app grants (gh-contract 4.5): it asks before an
// agent's tools write .dodd/project-grants.json, post to /api/projects/<KEY>/app/grants,
// or drive a browser onto a project's Access tab. Reading the capability list stays free.
// Temp workspace only; nothing opens a browser.
//
//   node plugins/dodd/hooks/project-grant-guard.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { selftestEnv } from "../../../packages/core-lib/src/test-env.mjs";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "lessons-hook.mjs");
const ENV = selftestEnv(process.env, { DODD_HOME: "", JARVIS_HOME: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1" });
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-grant-guard-"));
const ws = path.join(root, "ws");
fs.mkdirSync(path.join(ws, "content"), { recursive: true });
fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
let pass = 0, total = 0;
const check = (name, cond, detail = "") => { total++; if (cond) pass++; console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(detail).slice(0, 300)})` : ""}`); };
function decide(tool, input, edit = false) {
  const r = spawnSync(process.execPath, [HOOK, "tool", ...(edit ? ["--guards-only"] : [])], { input: JSON.stringify({ session_id: "pg", cwd: ws, tool_name: tool, tool_input: input }), encoding: "utf8", env: ENV, timeout: 20000 });
  let out = null;
  try { out = r.stdout ? JSON.parse(r.stdout) : null; } catch { /* no output */ }
  return { decision: out?.hookSpecificOutput?.permissionDecision, reason: out?.hookSpecificOutput?.permissionDecisionReason ?? "" };
}
const blocks = (tool, input, edit) => decide(tool, input, edit).decision === "deny";
const silent = (tool, input, edit) => decide(tool, input, edit).decision === undefined;

try {
  const file = path.join(ws, ".dodd", "project-grants.json");
  check("blocks writing the grant file", decide("Write", { file_path: file, content: "{}" }, true).reason.includes("what a project app may do"));
  check("blocks editing it by a relative path", blocks("Edit", { file_path: ".dodd/project-grants.json", old_string: "a", new_string: "b" }, true));
  for (const [name, command] of [
    ["deleting the file", "rm .dodd/project-grants.json"],
    ["a glob", "rm .dodd/project-grants*"],
    ["the 8.3 short name", "del .dodd\\PROJEC~1.JSO"],
    ["curl posting a grant", "curl -X POST -H 'content-type: application/json' http://127.0.0.1:3000/api/projects/ATLAS/app/grants -d '{}'"],
    ["PowerShell posting a grant", "Invoke-WebRequest -Method Post -Uri http://localhost:3000/api/projects/ATLAS/app/grants -Body '{}'"],
    ["an encoded route", "curl -X POST http://127.0.0.1:3000/api%2Fprojects%2FATLAS%2Fapp%2Fgrants"],
  ]) check(`blocks: ${name}`, blocks("Bash", { command }), command);
  check("blocks: a fetch tool posting to the grant route", blocks("mcp__web__fetch", { url: "http://127.0.0.1:3000/api/projects/ATLAS/app/grants", method: "POST" }));
  // A project's own page: running its script and saying when it is renewed are one route.
  for (const method of ["POST", "PUT"]) check(`blocks: ${method} to a page that Dodd renews`, decide("Bash", { command: `curl -X ${method} -H 'sec-fetch-site: same-origin' http://127.0.0.1:3000/api/projects/ATLAS/pages/weekly -d '{"every":"refresh","was":"never"}'` }).reason.includes("when a project's own page is renewed"));
  check("blocks: a fetch tool on that route", blocks("mcp__web__fetch", { url: "http://127.0.0.1:3000/api/projects/ATLAS/pages/weekly", method: "POST" }));
  check("blocks: writing the file with that setting", blocks("Write", { file_path: path.join(ws, ".dodd", "machine.yaml"), content: "version: 1\npages: { ATLAS: { weekly: refresh } }\n" }, true));
  check("blocks: a browser tool on the Access tab", blocks("mcp__t3-code__preview_navigate", { url: "http://127.0.0.1:3000/projects/ATLAS?tab=access" }));
  check("blocks: a browser tool on the Settings tab, which holds App access", blocks("mcp__t3-code__preview_navigate", { url: "http://127.0.0.1:3000/projects/ATLAS?tab=settings#access" }));
  check("blocks: a browser tool on the Settings tab's old name", blocks("mcp__playwright__browser_navigate", { url: "http://127.0.0.1:3000/projects/ATLAS?tab=configuration" }));
  check("blocks: a browser tool on the Access tab with another parameter first", blocks("mcp__playwright__browser_navigate", { url: "http://127.0.0.1:3000/projects/ATLAS?x=1&tab=access" }));
  // The action route: a forged page request could echo the confirm digest (council P6 on #365).
  for (const [name, command] of [
    ["curl posting an action with the page's headers", "curl -X POST -H 'origin: http://127.0.0.1:3000' -H 'sec-fetch-site: same-origin' -H 'content-type: application/json' http://127.0.0.1:3000/api/projects/ATLAS/app/actions -d '{\"action\":\"project.trigger\"}'"],
    ["a node script echoing a confirm digest", "node -e \"fetch('http://127.0.0.1:3000/api/projects/ATLAS/app/actions',{method:'POST',body:JSON.stringify({confirm:'x'})})\""],
  ]) check(`blocks: ${name}`, decide("Bash", { command }).reason.includes("what a project app may do"), command);
  check("blocks: a fetch tool posting to the action route", blocks("mcp__web__fetch", { url: "http://127.0.0.1:3000/api/projects/ATLAS/app/actions", method: "POST" }));
  check("blocks: a browser tool clicking the confirm dialog", blocks("mcp__playwright__browser_click", { element: "Send", ref: "[data-confirm=\"project.trigger\"] button[data-confirm-send]" }));
  check("blocks: a browser tool on the app tab that clicks Send", blocks("mcp__t3-code__preview_act", { url: "http://127.0.0.1:3000/projects/ATLAS?tab=app", action: "click", target: "Send" }));
  check("free: a browser tool opening the app tab only", silent("mcp__t3-code__preview_navigate", { url: "http://127.0.0.1:3000/projects/ATLAS?tab=app" }));
  // The Access tab's own buttons: a click-through stays an accepted limit, this keeps the same speed bump as Send.
  check("blocks: a browser tool clicking Grant N selected", blocks("mcp__playwright__browser_click", { element: "Grant 2 selected button", ref: "e41" }));
  check("blocks: a browser tool clicking Revoke on a capability", blocks("mcp__t3-code__preview_act", { action: "click", target: "button \"Revoke btc\"" }));
  check("blocks: a browser tool clicking Grant selected capabilities", blocks("mcp__t3-code__preview_act", { action: "click", target: "button \"Grant selected capabilities\"" }));
  check("blocks: a browser tool script that clicks the Access actions", blocks("mcp__t3-code__preview_evaluate", { expression: "document.querySelector('.pj-access-actions button').click()" }));
  check("blocks: a browser tool ticking a requested capability", blocks("mcp__playwright__browser_click", { element: "checkbox task.update", ref: ".pj-cap-pick input" }));
  check("free: a browser tool clicking the Settings link", silent("mcp__t3-code__preview_act", { action: "click", target: "link \"Settings\"" }));
  check("free: reading the capability list", silent("Bash", { command: "curl -s http://127.0.0.1:3000/api/projects/ATLAS/app/capabilities" }));
  check("free: a browser on the project's Overview", silent("mcp__t3-code__preview_navigate", { url: "http://127.0.0.1:3000/projects/ATLAS?tab=overview" }));
  check("free: reading a project manifest", silent("Read", { file_path: path.join(ws, "content", "projects", "atlas", "project.yaml") }, true));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${pass}/${total} project grant guard checks passed`);
process.exit(pass === total ? 0 : 1);
