// The lessons hook's built-in guard covers the pack on/off switch (v0.50 package 2.4): it asks before an agent's
// normal tools call the switch route, write the private machine registry (.dodd/machine.yaml, where packOverrides
// live) or click the switch in a browser tool, and leaves reads and ordinary dashboard checks alone. The same for the
// pack lock and the pack trust record. A question names every reason that applies, for each kind of call. Temp
// workspace only; nothing opens a browser.
//
//   node plugins/dodd/hooks/pack-guard.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as hookModule from "./lessons-hook.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "lessons-hook.mjs");
const CODEX = path.join(HERE, "codex-hook.mjs");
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

function decide(tool, input, edit = false, hook = HOOK) {
  const mode = hook === CODEX ? ["--ws", ws] : edit ? ["--guards-only"] : [];
  const r = spawnSync(process.execPath, [hook, "tool", ...mode], {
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

  // `dodd` takes --ws and --core out wherever they stand, and a long command may go over two lines.
  for (const [name, command] of [
    ["--ws before lock", 'dodd packs --ws "C:/My files/ws" lock --write --expected-plan abc'],
    ["lock over two lines", "dodd packs lock --adopt mine@abc \\\n  --write --expected-plan abc"],
  ]) check(`asks before ${name}`, /pack lock/.test(decide("Bash", { command }).reason), command);

  // The pack trust record: writing it records trust in a repository, which is the owner's decision.
  const PLAN = "--expected-plan abc";
  for (const [name, command, tool = "Bash"] of [
    ["dodd packs trust --write", `dodd packs trust acme/pack --write ${PLAN}`],
    ["--write before the repository", `node ops/scripts/dodd.mjs packs trust --write ${PLAN} acme/pack`],
    ["--write at the end", `dodd packs trust --json acme/pack --url https://example.test/pack.git ${PLAN} --write`],
    ["--ws before trust", `dodd packs --ws "C:/My files/ws" trust acme/pack --write ${PLAN}`],
    ["--core and --ws before trust", `dodd packs --core /opt/core --ws . trust acme/pack ${PLAN} --write`],
    ["options before packs", `dodd --ws . --core /opt/core packs trust acme/pack --write ${PLAN}`],
    ["packs.mjs trust --write", `node ops/scripts/packs.mjs trust acme/pack ${PLAN} --write`],
    ["trust over two lines", `dodd packs trust acme/pack \\\n  --write ${PLAN}`],
    ["trust over two lines in PowerShell", `dodd packs trust acme/pack \`\n  --write ${PLAN}`, "PowerShell"],
    ["trust inside a substitution", `echo $(dodd packs trust acme/pack --write ${PLAN})`],
    ["rewriting the trust record", "echo '{}' > dodd.packs.trust.json"],
    ["a here-document into it", "cat > dodd.packs.trust.json <<'EOF'\n{}\nEOF"],
    ["moving a file over it", "mv new.json dodd.packs.trust.json"],
    ["moving it away", "mv dodd.packs.trust.json old.json"],
    ["deleting it", "rm dodd.packs.trust.json"],
    ["PowerShell deleting it", "Remove-Item .\\dodd.packs.trust.json", "PowerShell"],
  ]) {
    const r = decide(tool, { command });
    check(`asks before ${name}`, r.decision === "ask" && /pack trust record/.test(r.reason) && !/ \| /.test(r.reason), JSON.stringify(r));
  }
  const trustFile = path.join(ws, "dodd.packs.trust.json");
  const trust = decide("Write", { file_path: trustFile, content: "{}\n" }, true);
  check("asks before a file edit of dodd.packs.trust.json", trust.decision === "ask" && /pack trust record/.test(trust.reason), JSON.stringify(trust));
  check("asks before an Edit of it by a relative path", asks("Edit", { file_path: "./content/../dodd.packs.trust.json", old_string: "a", new_string: "b" }, true));
  check("asks before an MCP call naming the trust record", /pack trust record/.test(decide("mcp__filesystem__move_file", { source: "new.json", destination: trustFile }).reason));
  for (const command of [`dodd packs trust acme/pack --write ${PLAN}`, `dodd packs --ws . trust ${PLAN} acme/pack --write`]) {
    check("asks before an MCP shell recording trust", /pack trust record/.test(decide("mcp__shell__run", { command }).reason), command);
  }
  check("the trust question says whose decision it is and what to do instead", /user's decision/.test(trust.reason) && /preview/.test(trust.reason) && /give the user the command/.test(trust.reason), trust.reason);
  for (const [name, command] of [
    ["the trust preview", "dodd packs trust acme/pack --url https://example.test/pack.git --json"],
    ["the trust preview with --ws first", "dodd packs --ws . trust acme/pack"],
    ["a trust preview before another command's --write", "dodd packs trust acme/pack && npx prettier --write docs"],
    ["a trust preview in a script with another --write", "dodd packs trust acme/pack\necho $(npx prettier --write docs)"],
    ["reading the trust record", "cat dodd.packs.trust.json"],
    ["its history", "git log -p dodd.packs.trust.json"],
    ["dodd packs untrust", "dodd packs untrust acme --stop"],
    ["a search for the command", 'grep -rn "packs trust acme/pack --write" docs'],
  ]) check(`${name} does not ask`, silent("Bash", { command }), command);
  check("an MCP shell showing the trust preview does not ask", silent("mcp__shell__run", { command: "dodd packs trust acme/pack" }));
  check("an MCP shell taking trust away does not ask", silent("mcp__shell__run", { command: "dodd packs untrust acme" }));

  // A question names every reason that applies, each once, in the order of the checks.
  const WORDS = {
    browser: "opens the user's browser", lessons: "lesson approval state", knowledge: "knowledge update approval", activation: "activation approval state",
    registry: "private machine registry", lock: "the pack lock", trust: "the pack trust record", store: "pack grant store", projects: "project app's grants",
    cleanup: "relative state cleanup", grant: "grant or revoke a pack", approve: "lessons approve route", approveSkill: "an approval to /api/activation",
    backup: "private state backup", apply: "apply a knowledge update", switch: "pack on/off switch", actions: "project app's actions",
    lessonsPage: "dashboard's lessons page", updatesPage: "update review page", activationPage: "activation Review page",
  };
  const named = (reason) => reason.split(" | ").map((r) => Object.keys(WORDS).filter((k) => r.includes(WORDS[k])).join("+") || r);
  const names = (name, expected, tool, input, edit, hook) => {
    const r = decide(tool, input, edit, hook);
    check(`names ${name}`, r.decision === (hook ? "deny" : "ask") && named(r.reason).join() === expected.join(), `${r.decision}: ${named(r.reason)}`);
    return r;
  };
  const GRANT = "dodd pack-grant tool acme read --yes --confirm abc123";
  const LOCK = `dodd packs lock --write ${PLAN}`;
  const post = (route, body = "") => `curl -X POST http://127.0.0.1:38472/api/${route} -d '${body}'`;
  for (const [name, expected, command] of [
    ["the pack lock and the pack grant", ["lock", "grant"], `${LOCK} && ${GRANT}`],
    ["the same for the other order", ["lock", "grant"], `${GRANT} && ${LOCK}`],
    ["one reason once", ["lock"], `${LOCK}; rm dodd.packs.lock.json`],
    ["the files of every segment", ["registry", "lock", "trust"], "rm dodd.packs.trust.json; ls; rm dodd.packs.lock.json\nrm .dodd/machine.yaml"],
    ["several files in one segment", ["lessons", "registry", "store"], "rm .dodd/pack-grants.json .dodd/machine.yaml .dodd/lessons/activations.json"],
    ["a folder changed into and a file", ["knowledge", "projects"], "cd .dodd/knowledge-updates && rm x.json ../project-grants.json"],
    ["everything a substitution names", ["activation", "lock", "grant"], `rm $(echo x) dodd.packs.lock.json .dodd/activation/state.json; ${GRANT}`],
    ["a cleanup and a file", ["cleanup", "registry"], "cd /srv/fixture; rm -rf .dodd; rm /srv/ws/.dodd/machine.yaml"],
    ["the browser and a file", ["browser", "registry"], "rm .dodd/machine.yaml; dodd open"],
    ["both approve routes", ["approve", "approveSkill"], `${post("activation", '{"action":"approve"}')}; ${post("lessons", '{"action":"approve"}')}`],
    ["the other routes and the backup", ["backup", "apply", "switch", "projects", "actions"],
      [post("projects/AA/app/actions"), post("projects/AA/app/grants"), post("packs/acme/enabled"), post("knowledge-updates", '{"action":"apply"}'), "node ops/scripts/state-backup.mjs restore --from D:/b"].join("; ")],
  ]) names(name, expected, "Bash", { command });
  names("the reasons in PowerShell", ["registry", "trust"], "PowerShell", { command: "Remove-Item dodd.packs.trust.json; Set-Content .dodd\\machine.yaml 'version: 1'" });
  const registryFile = path.join(ws, ".dodd", "machine.yaml");
  const mcp = names("every file an MCP call holds", ["registry", "trust"], "mcp__filesystem__edit_files", { files: [{ path: trustFile }, { path: registryFile }, { path: trustFile }] });
  check("the order of the arguments does not change the text", decide("mcp__filesystem__edit_files", { files: [{ path: registryFile }, { path: trustFile }] }).reason === mcp.reason);
  const long = "0123456789/".repeat(10000);
  names("the file beside a very long argument", ["lock"], "mcp__filesystem__write_file", { path: path.join(ws, "dodd.packs.lock.json"), content: long });
  names("the folder of a path longer than any file system takes", ["lessons"], "mcp__filesystem__write_file", { path: path.join(ws, ".dodd", "lessons", long) });
  {
    // Counted, not timed: which paths an MCP call looks up. A network path is noted and never opened.
    // `slow`: by the clock of the test, each lookup of notes.txt takes this many milliseconds.
    const lookedUp = (tool_input, slow = 0) => {
      const native = fs.realpathSync.native;
      const { now } = Date;
      let waited = 0;
      Date.now = () => now() + waited;
      const paths = [];
      fs.realpathSync.native = (p, ...rest) => {
        paths.push(String(p));
        if (/notes\.txt$/.test(p)) waited += slow;
        if (/^\\\\(?![?.]\\[a-z]:)/i.test(p)) throw Object.assign(new Error("a network path in a test"), { code: "UNKNOWN" });
        return native(p, ...rest);
      };
      try {
        const out = hookModule.runLessons("tool", { session_id: "pg", cwd: ws, tool_name: "mcp__filesystem__write_file", tool_input }, { env: { ...ENV, DODD_HOME: ws }, guardsOnly: true });
        return { paths, out: JSON.stringify(out ?? "") };
      } finally {
        fs.realpathSync.native = native;
        Date.now = now;
      }
    };
    const names16k = "a/".repeat(16000);
    const many = lookedUp({ path: "dodd.packs.lock.json", other: [names16k, names16k, names16k, names16k] });
    check("the lock beside four arguments of 16,000 names each", many.out.includes("writes the pack lock"), many.out);
    check("few lookups for them", many.paths.length > 0 && many.paths.length < 500, many.paths.length);
    // In Windows such a text is a path on another machine; elsewhere it is a folder of this one.
    const shares = ["//host.invalid/x/app.js", "\\\\host.invalid\\x\\app.js", "\\\\?\\UNC\\host.invalid\\x\\app.js", "//./unc/host.invalid/x/app.js", `//# ${"a/".repeat(400)}`];
    for (const file of ["dodd.packs.lock.json", ".dodd/lessons/activations.json"]) {
      const beside = lookedUp({ path: file, edits: shares });
      check(`${file} beside texts that name another machine: asks, without a lookup there`, /"ask"/.test(beside.out) && beside.paths.length > 0 && beside.paths.every((p) => !/host\.invalid|^\\\\#/.test(p) || process.platform !== "win32"), JSON.stringify([beside.out, beside.paths.slice(-3)]));
    }
    const alone = lookedUp({ path: "notes.txt", edits: shares });
    check("such texts alone ask nothing", alone.out === '""', alone.out);
    const notes = Array.from({ length: 40 }, (_, i) => `n${i}/notes.txt`);
    const inTime = lookedUp({ paths: notes }, 10);
    check("forty paths looked up in time ask nothing", inTime.out === '""' && inTime.paths.filter((p) => p.endsWith("notes.txt")).length === 40, inTime.out);
    // Once a protected file is found, no other path is looked up: such a lookup could hang until the hook is stopped.
    for (const [file, all] of Object.entries({
      ".dodd/lessons/activations.json": ["lessons", "registry"], ".dodd/machine.yaml": ["registry"], "dodd.packs.lock.json": ["registry", "lock"], "dodd.packs.trust.json": ["registry", "trust"], ".dodd/project-grants.json": ["registry", "projects"],
    })) {
      const first = lookedUp({ path: file, others: ["hangs/a.txt", path.join(ws, "hangs", "b.txt"), ".dodd/machine.yaml"] });
      check(`${file} first: asks and looks up nothing after it`, /"ask"/.test(first.out) && !first.paths.some((p) => /hangs/.test(p)), JSON.stringify([first.out.slice(0, 120), first.paths.slice(-3)]));
      check(`${file} first: the text of the other paths still names their reasons`, all.every((key) => first.out.includes(WORDS[key])), first.out);
    }
    const last = lookedUp({ others: ["hangs/a.txt"], path: ".dodd/machine.yaml" });
    check("a path before the protected file is looked up, as ever", /"ask"/.test(last.out) && last.paths.some((p) => /hangs/.test(p)), last.out.slice(0, 120));
    for (const [name, paths] of [["", notes], [", the protected file last", [...notes, ".dodd/lessons/activations.json"]]]) {
      const late = lookedUp({ paths }, 1000);
      check(`time is up before every path is looked up${name}: asks and looks no further`, /"ask"/.test(late.out) && late.paths.filter((p) => p.endsWith("notes.txt")).length <= 4, JSON.stringify([late.out.slice(0, 120), late.paths.length]));
    }
    if (process.platform === "win32") {
      const device = lookedUp({ path: `\\\\?\\${path.join(ws, ".dodd", "lessons", "activations.json")}` });
      check("a device path of a drive is still looked up", /"ask"/.test(device.out), device.out);
    }
  }
  names("the commands of an MCP shell", ["grant", "lock", "trust"], "mcp__shell__run", { command: `${LOCK} && dodd packs trust acme/pack --write ${PLAN} && ${GRANT}` });
  names("the page, the switch and the file of a browser tool", ["lessonsPage", "activationPage", "switch", "lock"], "mcp__playwright__browser_run", { url: "http://localhost:38472/review/lessons", next: "/review/activation", element: "Turn off", save: path.join(ws, "dodd.packs.lock.json") });
  names("the routes of an MCP fetch", ["approve", "approveSkill", "apply"], "mcp__fetch__fetch", { urls: ["http://localhost:38472/api/knowledge-updates", "http://localhost:38472/api/activation", "http://localhost:38472/api/lessons"], body: '{"action":"apply","then":"approve"}' });
  names("one reason for a file edit", ["lock"], "Write", { file_path: path.join(ws, "dodd.packs.lock.json"), content: "dodd.packs.trust.json" }, true);
  const codex = names("both reasons in Codex, as a deny", ["lock", "grant"], "Bash", { command: `${LOCK} && ${GRANT}` }, false, CODEX);
  check("Codex says why it is blocked", codex.reason.includes("Codex hooks cannot ask"), codex.reason);

  // The length limit: long reasons get shorter together, and none goes without a trace.
  const files = [".dodd/lessons/a", ".dodd/knowledge-updates/a", ".dodd/activation/a", ".dodd/machine.yaml", "dodd.packs.lock.json", "dodd.packs.trust.json", ".dodd/pack-grants.json", ".dodd/project-grants.json"];
  const all = names("sixteen reasons in one command", ["browser", "lessons", "knowledge", "activation", "registry", "lock", "trust", "store", "projects", "grant", "approve", "approveSkill", "backup", "apply", "switch", "actions"], "Bash", {
    command: [`rm ${files.join(" ")}`, GRANT, post("lessons", "approve"), post("activation"), post("knowledge-updates", "action=apply"), post("packs/acme/enabled"), post("projects/AA/app/actions"), "node ops/scripts/state-backup.mjs restore", "dodd open"].join("; "),
  });
  check("the question stays within 1200 characters", all.reason.length <= 1200, all.reason.length);
  const { joinReasons = () => "" } = hookModule;
  check("two reasons within the limit are not shortened", joinReasons(["a".repeat(600), "b".repeat(597)]) === `${"a".repeat(600)} | ${"b".repeat(597)}`);
  check("one reason is cut at the limit, as before", joinReasons(["a".repeat(1300)]) === "a".repeat(1200));
  const uneven = joinReasons(["short", "b".repeat(1190), "c".repeat(1190)]);
  check("a short reason stays whole beside long ones", uneven.startsWith("short | b") && uneven.length <= 1200 && uneven.length > 1100 && uneven.endsWith("c..."), uneven.length);
  const many = joinReasons(Array.from({ length: 40 }, (_, i) => `Dodd lesson number-${i}: ${"x".repeat(200)}`));
  const shown = many.split(" | ").length - 1;
  check("more reasons than fit are counted", many.length <= 1200 && shown >= 15 && many.endsWith(` | and ${40 - shown} more reasons apply`), many.slice(-60));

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
