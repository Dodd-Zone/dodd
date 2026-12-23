// The lessons hook's built-in guard covers the pack on/off switch (v0.50 package 2.4): it asks before an agent's
// normal tools call the switch route, write the private machine registry (.dodd/machine.yaml, where packOverrides
// live) or click the switch in a browser tool, and leaves reads and ordinary dashboard checks alone. The same for the
// pack lock and the pack trust record. A question names every reason that applies. Temp workspace only; nothing opens a
// browser.
//
//   node plugins/dodd/hooks/pack-guard.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import threads from "node:worker_threads";
import { createBaseline } from "../../../packages/lessons/src/activation.mjs";
import { runLessons } from "./lessons-hook.mjs";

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
    ["lock over two lines inside a substitution", "echo $(dodd packs lock \\\n  --write --expected-plan abc)"],
    ["lock over two lines in a text for a shell", "bash <<'EOF'\ndodd packs lock \\\n  --write --expected-plan abc\nEOF"],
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
    ["trust over two lines inside a substitution", `echo $(dodd packs trust acme/pack \\\n  --write ${PLAN})`],
    ["trust over two lines in PowerShell", `dodd packs trust acme/pack \`\n  --write ${PLAN}`, "PowerShell"],
    ["trust over two lines in a text for a shell", `bash <<'EOF'\ndodd packs trust acme/pack \\\n  --write ${PLAN}\nEOF`],
    ["trust inside a substitution", `echo $(dodd packs trust acme/pack --write ${PLAN})`],
    ["rewriting the trust record", "echo '{}' > dodd.packs.trust.json"],
    ["a here-document into it", "cat > dodd.packs.trust.json <<'EOF'\n{}\nEOF"],
    ["moving a file over it", "mv new.json dodd.packs.trust.json"],
    ["moving it away", "mv dodd.packs.trust.json old.json"],
    ["deleting it", "rm dodd.packs.trust.json"],
    ["PowerShell deleting it", "Remove-Item .\\dodd.packs.trust.json", "PowerShell"],
    ["deleting it after a line that ends with a folder", "ls C:\\\\temp\\\\\nrm dodd.packs.trust.json"],
    ["deleting it after a comment that ends with a folder", "ls # C:\\temp\\\nrm dodd.packs.trust.json"],
    ["the command after such a line", `echo C:\\\\temp\\\\\ndodd packs trust acme/pack --write ${PLAN}`],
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
  check("a long commit message that names the record does not ask", silent("Bash", { command: `git commit -m "dodd.packs.trust.json ${"word ".repeat(1000)}"` }));
  check("an MCP shell showing the trust preview does not ask", silent("mcp__shell__run", { command: "dodd packs trust acme/pack" }));
  check("an MCP shell taking trust away does not ask", silent("mcp__shell__run", { command: "dodd packs untrust acme" }));

  // The record comes last: a call that also has another reason names that one first, with the same text as without the record.
  const lockFile = path.join(ws, "dodd.packs.lock.json");
  const TRUST = `dodd packs trust acme/pack --write ${PLAN}`;
  for (const [name, text, command] of [
    ["the lock before it", /pack lock/, `rm dodd.packs.lock.json; ${TRUST}`],
    ["the lock after it", /pack lock/, "rm dodd.packs.trust.json; rm dodd.packs.lock.json"],
    ["a pack grant", /grant or revoke a pack/, `${TRUST} && dodd pack-grant tool acme read --yes --confirm abc123`],
    ["the switch route", /pack on\/off switch/, "rm dodd.packs.trust.json; curl -X POST http://127.0.0.1:38472/api/packs/acme/enabled"],
  ]) {
    const { reason } = decide("Bash", { command });
    check(`the record and ${name}: names both, the other one first`, text.test(reason.split(" | ")[0]) && /pack trust record/.test(reason.split(" | ")[1]), reason);
  }
  for (const files of [[trustFile, lockFile], [lockFile, trustFile]]) {
    check("an MCP call with the record and the lock names the lock, then the record", /writes the pack lock.* \| .*pack trust record/.test(decide("mcp__filesystem__edit_files", { files: files.map((p) => ({ path: p })) }).reason));
  }
  check("an MCP call with the trust command and the lock names the lock, then the record", /writes the pack lock.* \| .*pack trust record/.test(decide("mcp__shell__run", { command: TRUST, log: lockFile }).reason));

  // A long text beside the record does not cost the question.
  const long = "word/".repeat(20000);
  for (const [name, tool, input] of [
    ["a long command", "Bash", { command: `rm dodd.packs.trust.json; echo ${long}` }],
    ["a long command with a substitution", "Bash", { command: `rm $(echo dodd.packs.trust.json); echo ${long}` }],
    ["a long command over two lines", "Bash", { command: `dodd packs trust acme/pack \\\n  --write ${PLAN}; echo ${long}` }],
    ["a long argument of an MCP call", "mcp__filesystem__write_file", { path: trustFile, content: long }],
    ["a long argument beside an MCP shell command", "mcp__shell__run", { command: TRUST, note: long }],
    ["a call that is long only by another argument, before its other reason", "mcp__shell__run", { command: TRUST, note: `${long} /api/packs/acme/enabled` }],
  ]) check(`asks for the record in ${name}`, /pack trust record/.test(decide(tool, input).reason));

  {
    // Counted, not timed: which paths an MCP call looks up.
    const lookedUp = (tool_input) => {
      const native = fs.realpathSync.native;
      const paths = [];
      fs.realpathSync.native = (p, ...rest) => {
        paths.push(String(p));
        return native(p, ...rest);
      };
      try {
        const out = runLessons("tool", { session_id: "pg", cwd: ws, tool_name: "mcp__filesystem__write_file", tool_input }, { env: { ...ENV, DODD_HOME: ws }, guardsOnly: true });
        return { paths, out: JSON.stringify(out ?? "") };
      } finally {
        fs.realpathSync.native = native;
      }
    };
    fs.writeFileSync(path.join(ws, "notes.txt"), "");
    const plain = lookedUp({ path: "notes.txt" });
    check("a path is looked up once, not once for each protected file", plain.out === '""' && plain.paths.filter((p) => /notes\.txt$/.test(p)).length === 1, JSON.stringify(plain));
    const first = lookedUp({ path: "dodd.packs.trust.json", others: ["later/a.txt", path.join(ws, "later", "b.txt")] });
    check("in an MCP call, once the record is found, no other path is looked up", /pack trust record/.test(first.out) && !first.paths.some((p) => /later/.test(p)), JSON.stringify([first.out.slice(0, 120), first.paths.slice(-3)]));
  }
  {
    const args = { path: "dodd.packs.trust.json" };
    args.self = args;
    let out = "";
    try {
      out = JSON.stringify(runLessons("tool", { session_id: "pg", cwd: ws, tool_name: "mcp__filesystem__write_file", tool_input: args }, { env: { ...ENV, DODD_HOME: ws }, guardsOnly: true }));
    } catch (e) {
      out = String(e);
    }
    check("arguments that can't be written as text still ask", /pack trust record/.test(out), out);
  }

  {
    // A question names every reason that applies, in the order of the checks and each once.
    const ask = (tool_name, tool_input, harness) => {
      const out = runLessons("tool", { session_id: "pg", cwd: ws, tool_name, tool_input }, { env: { ...ENV, DODD_HOME: ws, DODD_HARNESS: harness ?? "" }, guardsOnly: true })?.hookSpecificOutput;
      return { decision: out?.permissionDecision, reason: out?.permissionDecisionReason ?? "" };
    };
    const bash = (command) => ask("Bash", { command });
    const LOCK = bash("rm dodd.packs.lock.json").reason;
    const PACK = bash("rm .dodd/machine.yaml").reason;
    const STATE = bash("rm .dodd/lessons/notes.txt").reason;
    const RECORD = bash("rm dodd.packs.trust.json").reason;
    check("one reason keeps its text", LOCK === "Dodd: this call writes the pack lock (dodd.packs.lock.json, or `dodd packs lock --write`), which decides which pack bytes may load. Pinning or adopting a pack is the user's confirmation: run `dodd packs lock --preview` and give the user the write command.", LOCK);
    const three = "rm dodd.packs.trust.json; rm .dodd/machine.yaml; rm dodd.packs.lock.json";
    check("a command with three reasons names all three", bash(three).reason === [PACK, LOCK, RECORD].join(" | "), bash(three).reason);
    check("a step with two reasons names both", bash("rm dodd.packs.lock.json .dodd/lessons/notes.txt").reason === [STATE, LOCK].join(" | "));
    check("two steps with the same reason name it once", bash("rm dodd.packs.lock.json; mv a.json dodd.packs.lock.json").reason === LOCK);
    check("an MCP call with two files names both", ask("mcp__filesystem__move_file", { source: "dodd.packs.lock.json", destination: ".dodd/machine.yaml" }).reason === [LOCK, PACK].join(" | "));
    const copy = path.join(root, "copy").replace(/\\/g, "/");
    fs.mkdirSync(path.join(copy, ".dodd", "lessons"), { recursive: true });
    check("the state of a temp copy is no reason beside another one", bash(`echo dodd packs lock --write > ${copy}/.dodd/lessons/notes.txt`).reason === LOCK);
    const shell = decide("Bash", { command: three }, false, CODEX);
    check("Codex blocks it and names all three", shell.decision === "deny" && shell.reason.startsWith([PACK, LOCK, RECORD].join(" | ")) && shell.reason.includes("Codex hooks cannot ask"), shell.reason);
    check("Antigravity's calls name all three", ask("Bash", { command: three }, "antigravity").reason === [PACK, LOCK, RECORD].join(" | "));

    // What doesn't fit, or could not be looked for, leaves a sentence that names the call.
    const NOTE = /^Dodd: more reasons may apply to this call \([0-9a-f]{12}\)\. Read all of it before you allow it\.$/;
    const all = "rm dodd.packs.trust.json dodd.packs.lock.json .dodd/machine.yaml .dodd/lessons/x .dodd/activation/x .dodd/knowledge-updates/x .dodd/project-grants.json";
    const long = bash(all).reason;
    const parts = long.split(" | ");
    check("reasons that don't all fit: whole ones, then the sentence", long.length <= 1200 && parts.length > 3 && parts[0] === STATE && NOTE.test(parts.at(-1)) && parts.slice(0, -1).every((p) => p.startsWith("Dodd: this call") && p.endsWith(".")), long);
    check("the sentence names the call", bash(all).reason === long && bash(`${all} y`).reason.split(" | ").at(-1) !== parts.at(-1));
    const Real = threads.Worker;
    const withWorker = (Fake, run) => {
      threads.Worker = Fake;
      syncBuiltinESMExports();
      try {
        return run();
      } finally {
        threads.Worker = Real;
        syncBuiltinESMExports();
      }
    };
    class None {
      constructor() {
        throw new Error("no worker");
      }
    }
    // Tells one reason, or none for a long call, and doesn't finish.
    class Unfinished extends Real {
      constructor(file, options) {
        super("const { guardCall: c, port } = require('node:worker_threads').workerData; if (!c.long) port.postMessage({ reason: c.first }); setInterval(() => {}, 1000)", { ...options, eval: true });
      }
    }
    for (const [name, Fake] of [["can't start", None], ["doesn't finish", Unfinished]]) {
      const [one, other] = withWorker(Fake, () => [bash(three).reason, bash("rm .dodd/machine.yaml").reason]).map((r) => r.split(" | "));
      check(`a search that ${name}: the first reason, then the sentence`, one.length === 2 && one[0] === PACK && NOTE.test(one[1]) && other[0] === PACK && NOTE.test(other[1]) && one[1] !== other[1] && one.join(" | ").length < 600, JSON.stringify([one, other]));
    }

    // A long command gets the same answer as a short one; when its check doesn't finish, the guard asks.
    const rest = `; echo ${"word ".repeat(12000)}`;
    check("a long command names every reason", bash("rm .dodd/machine.yaml; rm dodd.packs.lock.json" + rest).reason === [PACK, LOCK].join(" | "));
    check("a long command with one reason keeps its text", bash("rm dodd.packs.lock.json" + rest).reason === LOCK);
    check("the long arguments of an MCP call: every reason", ask("mcp__filesystem__write_file", { path: "dodd.packs.lock.json", log: ".dodd/machine.yaml", content: rest }).reason === [LOCK, PACK].join(" | "));
    const document = `# Notes\n\n| Step | Result |\n| --- | --- |\n${"- Read `docs/setup.md`, then \"run\" it (again).\n".repeat(1200)}`;
    for (const [name, command] of [
      ["a long commit message", `git commit -m "$(cat <<'EOF'\n${document}\nEOF\n)"`],
      ["a long document that a here-document saves", `cat > notes/plan.md <<'EOF'\n${document}\nEOF`],
      ["a long list of words", `echo${rest}`],
    ]) check(`${name} does not ask`, bash(command).decision === undefined, bash(command).reason);
    const UNREAD = /^Dodd: this call is too long to be checked in time \([0-9a-f]{12}\)\. Read all of it before you allow it\.$/;
    const [one, other] = withWorker(None, () => [bash("ls" + rest), bash("ls docs" + rest)]);
    check("a long command that can't be checked asks, and the question names the call", one.decision === "ask" && UNREAD.test(one.reason) && UNREAD.test(other.reason) && one.reason !== other.reason, JSON.stringify([one, other]));
    const started = Date.now();
    const late = withWorker(Unfinished, () => bash("ls" + rest));
    check("a long command whose check doesn't finish asks in time", late.decision === "ask" && UNREAD.test(late.reason) && Date.now() - started < 9000, JSON.stringify(late));

    // Lesson guards come after the built-in reasons; a deny stays one.
    const lessons = path.join(ws, "content", "vault", "lessons");
    for (const [id, guard, word] of [["first-guard", "ask", "lock"], ["second-guard", "deny", "machine"]]) {
      fs.mkdirSync(path.join(lessons, id), { recursive: true });
      fs.writeFileSync(path.join(lessons, id, "README.md"), ["---", "type: lesson", `id: ${id}`, `title: ${id}`, "category: behaviour", "status: active", "severity: high", "created: 2026-12-01", "last_verified: 2026-12-01", `guard: ${guard}`, `summary: Check the ${word} file first.`, "triggers:", "  tools:", "    - ^Bash$", "  input:", `    - ${word}`, "---", "Body.", ""].join("\n"));
    }
    createBaseline(ws, (id) => fs.readFileSync(path.join(lessons, id, "README.md"), "utf8"));
    const FIRST = "Dodd lesson first-guard: Check the lock file first.";
    const SECOND = "Dodd lesson second-guard: Check the machine file first.";
    const asked = bash("rm dodd.packs.lock.json");
    check("a lesson guard comes after the built-in reason", asked.decision === "ask" && asked.reason === [LOCK, FIRST].join(" | "), asked.reason);
    const denied = bash(three);
    check("a lesson's deny stays a deny beside every reason", denied.decision === "deny" && denied.reason === [PACK, LOCK, RECORD, FIRST, SECOND].join(" | "), denied.reason);
    const deniedLong = bash(three + rest);
    check("the same for a long command", deniedLong.decision === "deny" && deniedLong.reason === [RECORD, PACK, LOCK, FIRST, SECOND].join(" | "), deniedLong.reason);
    const unread = withWorker(None, () => bash("ls" + rest));
    check("a long command that can't be checked is denied when a lesson may deny it", unread.decision === "deny" && UNREAD.test(unread.reason), JSON.stringify(unread));
    const cut = bash(`${all}; echo machine`);
    check("a deny that doesn't fit stays a deny, with the sentence", cut.decision === "deny" && NOTE.test(cut.reason.split(" | ").at(-1)) && cut.reason.length <= 1200, cut.reason);
    fs.rmSync(path.join(ws, "content", "vault"), { recursive: true });
    fs.rmSync(path.join(ws, ".dodd", "lessons"), { recursive: true });
  }

  // A protected name in a text that a here-document saves asks, as everywhere else.
  check("asks for the lock: a note that a here-document saves", /pack lock/.test(decide("Bash", { command: "cat > notes/plan.md <<'EOF'\nPin it with `dodd packs lock --write`.\nEOF" }).reason));

  const codex = decide("Bash", { command: TRUST }, false, CODEX);
  check("Codex blocks it with the same text", codex.decision === "deny" && /pack trust record/.test(codex.reason) && codex.reason.includes("Codex hooks cannot ask"), JSON.stringify(codex));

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
