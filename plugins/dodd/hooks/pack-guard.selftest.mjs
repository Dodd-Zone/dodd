// The lessons hook's built-in guard covers the pack on/off switch (v0.50 package 2.4): it asks before an agent's
// normal tools call the switch route, write the private machine registry (.dodd/machine.yaml, where packOverrides
// live) or click the switch in a browser tool, and leaves reads and ordinary dashboard checks alone. Temp workspace
// only; nothing opens a browser.
//
//   node plugins/dodd/hooks/pack-guard.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "lessons-hook.mjs");
const ENV = { ...process.env, DODD_HOME: "", JARVIS_HOME: "", DODD_LESSONS: "", DODD_LESSONS_TOOL: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1" };
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-guard-"));
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(detail).slice(0, 300)})` : ""}`);
}

const ws = path.join(root, "ws");
fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
fs.mkdirSync(path.join(ws, "content"), { recursive: true });
fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");

function decide(tool, input, edit = false) {
  const r = spawnSync(process.execPath, [HOOK, "tool", ...(edit ? ["--guards-only"] : [])], {
    input: JSON.stringify({ session_id: "pg", cwd: ws, tool_name: tool, tool_input: input }),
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

try {
  for (const [name, command] of [
    ["curl with forged browser headers", `curl -X POST -H "Origin: http://127.0.0.1:38472" -H "Sec-Fetch-Site: same-origin" -d '{"enabled":false}' http://127.0.0.1:38472/api/packs/acme/enabled`],
    ["PowerShell posting to the switch", "Invoke-RestMethod -Method Post -Uri http://localhost:38472/api/packs/acme/enabled -Body '{\"enabled\":true}'"],
    ["a node fetch to the switch", `node -e "fetch('http://127.0.0.1:38472/api/packs/acme/enabled', {method:'POST'})"`],
  ]) {
    const r = decide("Bash", { command });
    check(`asks before ${name}`, r.decision === "ask" && /pack on\/off switch/.test(r.reason), JSON.stringify(r));
  }
  for (const [name, command] of [
    ["rewriting the machine registry", "echo 'packOverrides: {}' > .dodd/machine.yaml"],
    ["deleting it", "rm .dodd/machine.yaml"],
    ["PowerShell setting its content", "Set-Content .dodd\\machine.yaml 'version: 1'"],
    ["a glob for it", "rm .dodd/mach*"],
  ]) {
    const r = decide("Bash", { command });
    check(`asks before ${name}`, r.decision === "ask" && /machine registry/.test(r.reason), JSON.stringify(r));
  }
  check("asks before a file edit of .dodd/machine.yaml", asks("Write", { file_path: path.join(ws, ".dodd", "machine.yaml"), content: "version: 1\n" }, true));
  check("asks before an Edit of it by a relative path", asks("Edit", { file_path: ".dodd/machine.yaml", old_string: "true", new_string: "false" }, true));
  check("asks before an MCP fetch to the switch", asks("mcp__fetch__fetch", { url: "http://localhost:38472/api/packs/acme/enabled", method: "POST" }));
  check("asks before a browser tool clicking the switch", asks("mcp__plugin_playwright_playwright__browser_click", { element: "Turn off acme-feed", ref: "e12" }));
  // The real button's accessible name is just "Turn off" / "Turn on".
  const submit = "mcp__stitch-orchestrator__browser_submit_prompt";
  const design = { projectId: "sample", prompt: 'Draw a row with a "Turn off" button' };
  check("design copy is not a click", silent(submit, design));
  check("adapter spelling of the same tool", silent(submit.replace("-", "_"), design));
  check("another browser tool still asks", asks("mcp__other__browser_submit_prompt", design));
  check("a locator beside the prompt still asks", asks(submit, { ...design, locator: "Turn off" }));
  check("a switch route inside a prompt still asks", asks(submit, { ...design, prompt: "/api/packs/example/enabled" }));
  check("a review page inside a prompt still asks", asks(submit, { ...design, prompt: "/review//activation" }));
  check("asks before a browser click described as the bare label", asks("mcp__plugin_playwright_playwright__browser_click", { element: "Turn off", ref: "e12" }));
  check("asks before a browser click described as Turn on", asks("mcp__plugin_playwright_playwright__browser_click", { element: "Turn on", ref: "e12" }));
  check('asks before a browser click described as button "Turn off"', asks("mcp__plugin_playwright_playwright__browser_click", { element: 'button "Turn off"', ref: "e12" }));
  check("asks before a T3 preview click on a locator naming Turn off", asks("mcp__t3-code__preview_act", { action: "click", locator: 'role=button[name="Turn off"]' }));
  check("asks before a T3 preview click on a text selector", asks("mcp__t3-code__preview_act", { action: "click", selector: "text=Turn on" }));
  check("a browser click on another button does not ask", silent("mcp__plugin_playwright_playwright__browser_click", { element: "Return on investment", ref: "e3" }));
  check("a T3 preview click on another locator does not ask", silent("mcp__t3-code__preview_act", { action: "click", locator: 'role=button[name="Save"]' }));
  check("asks before a browser tool posting to the switch", asks("mcp__t3-code__preview_evaluate", { expression: "fetch('/api/packs/acme/enabled', {method:'POST'})" }));

  // The pack lock (Q70): writing it is the owner's confirmation.
  for (const [name, command] of [
    ["dodd packs lock --write", "node ops/scripts/dodd.mjs packs lock --write --expected-plan abc --adopt mine --ws ."],
    ["packs.mjs lock --write", "node ops/scripts/packs.mjs lock --write --expected-plan abc"],
    ["rewriting the lock file", "echo '{}' > dodd.packs.lock.json"],
    ["deleting the lock file", "rm dodd.packs.lock.json"],
  ]) {
    const r = decide("Bash", { command });
    check(`asks before ${name}`, r.decision === "ask" && /pack lock/.test(r.reason), JSON.stringify(r));
  }
  check("asks before a file edit of dodd.packs.lock.json", asks("Write", { file_path: path.join(ws, "dodd.packs.lock.json"), content: "{}\n" }, true));
  check("asks before an MCP shell running the lock write", asks("mcp__shell__run", { command: "dodd packs lock --write --expected-plan abc" }));
  check("the lock preview does not ask", silent("Bash", { command: "node ops/scripts/dodd.mjs packs lock --preview --adopt mine --ws ." }));
  check("reading the lock does not ask", silent("Bash", { command: "cat dodd.packs.lock.json" }));

  // Reads and ordinary checks do not ask.
  check("reading the machine registry does not ask", silent("Bash", { command: "cat .dodd/machine.yaml" }));
  check("grep in it does not ask", silent("Bash", { command: "grep packOverrides .dodd/machine.yaml" }));
  check("opening Dodd status in a headless browser does not ask", silent("mcp__plugin_playwright_playwright__browser_navigate", { url: "http://127.0.0.1:38611/status" }));
  check("an unrelated command does not ask", silent("Bash", { command: "node ops/scripts/pack-services.mjs list --ws ." }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass}/${total} pack guard checks passed`);
if (pass !== total) process.exitCode = 1;
