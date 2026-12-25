// The lessons hook's built-in guard covers the pack on/off switch (v0.50 package 2.4): it stops an agent's
// normal tools before they call the switch route, write the private machine registry (.dodd/machine.yaml, where packOverrides
// live) or click the switch in a browser tool, and leaves reads and ordinary dashboard checks alone. The same for the
// pack lock and the pack trust record. A block names every reason that applies. Temp workspace only; nothing opens a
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
import { TEXTS } from "./guard-answers.mjs";
import { preToolUse, runLessons } from "./lessons-hook.mjs";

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

/** The hook's answer to one call: as a function, or through a hook file of its own process. */
function decide(tool, input, edit = false, hook = "") {
  const call = { session_id: "pg", cwd: ws, tool_name: tool, tool_input: input };
  let out = null;
  if (hook) {
    const r = spawnSync(process.execPath, [hook, "tool", ...(hook === CODEX ? ["--ws", ws] : [])], { input: JSON.stringify(call), encoding: "utf8", env: ENV, timeout: 15000 });
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } else out = preToolUse(call, { env: ENV, guardsOnly: edit, gitGuardOn: !edit });
  return { decision: out?.hookSpecificOutput?.permissionDecision, reason: out?.hookSpecificOutput?.permissionDecisionReason ?? "" };
}
/** What a reason says, in its order: the kinds of protected things, or the start of any other sentence. */
const saysOf = (reason) => reason.split(" | ").map((part) => Object.keys(TEXTS).find((k) => part.startsWith(`${TEXTS[k]} Stopped by: "`)) ?? part.slice(0, 40)).join(" ");
const blocks = (tool, input, edit) => decide(tool, input, edit).decision === "deny";
const silent = (tool, input, edit) => decide(tool, input, edit).decision === undefined;

try {
  for (const [name, command] of [
    ["curl with forged browser headers", `curl -X POST -H "Origin: http://127.0.0.1:38472" -H "Sec-Fetch-Site: same-origin" -d '{"enabled":false}' http://127.0.0.1:38472/api/packs/acme/enabled`],
    ["PowerShell posting to the switch", "Invoke-RestMethod -Method Post -Uri http://localhost:38472/api/packs/acme/enabled -Body '{\"enabled\":true}'"],
    ["a node fetch to the switch", `node -e "fetch('http://127.0.0.1:38472/api/packs/acme/enabled', {method:'POST'})"`],
  ]) {
    const r = decide("Bash", { command });
    check(`blocks ${name}`, r.decision === "deny" && saysOf(r.reason) === "registry", JSON.stringify(r));
  }
  for (const [name, command] of [
    ["rewriting the machine registry", "echo 'packOverrides: {}' > .dodd/machine.yaml"],
    ["deleting it", "rm .dodd/machine.yaml"],
    ["PowerShell setting its content", "Set-Content .dodd\\machine.yaml 'version: 1'"],
    ["a glob for it", "rm .dodd/mach*"],
  ]) {
    const r = decide("Bash", { command });
    check(`blocks ${name}`, r.decision === "deny" && saysOf(r.reason) === "registry", JSON.stringify(r));
  }
  check("asks about a file edit of .dodd/machine.yaml that switches a pack, or refuses it", ["ask", "deny"].includes(decide("Write", { file_path: path.join(ws, ".dodd", "machine.yaml"), content: "version: 1\npackOverrides: { acme: { enabled: false } }\n" }, true).decision));
  check("blocks an Edit of it by a relative path", blocks("Edit", { file_path: ".dodd/machine.yaml", old_string: "true", new_string: "false" }, true));
  check("blocks an MCP fetch to the switch", blocks("mcp__fetch__fetch", { url: "http://localhost:38472/api/packs/acme/enabled", method: "POST" }));
  check("blocks a browser tool clicking the switch", blocks("mcp__plugin_playwright_playwright__browser_click", { element: "Turn off acme-feed", ref: "e12" }));
  // The real button's accessible name is just "Turn off" / "Turn on".
  const submit = "mcp__stitch-orchestrator__browser_submit_prompt";
  const design = { projectId: "sample", prompt: 'Draw a row with a "Turn off" button' };
  check("design copy is not a click", silent(submit, design));
  check("adapter spelling of the same tool", silent(submit.replace("-", "_"), design));
  check("another browser tool is still blocked", blocks("mcp__other__browser_submit_prompt", design));
  check("a locator beside the prompt is still blocked", blocks(submit, { ...design, locator: "Turn off" }));
  check("a switch route inside a prompt is still blocked", blocks(submit, { ...design, prompt: "/api/packs/example/enabled" }));
  check("a review page inside a prompt is still blocked", blocks(submit, { ...design, prompt: "/review//activation" }));
  check("blocks a browser click described as the bare label", blocks("mcp__plugin_playwright_playwright__browser_click", { element: "Turn off", ref: "e12" }));
  check("blocks a browser click described as Turn on", blocks("mcp__plugin_playwright_playwright__browser_click", { element: "Turn on", ref: "e12" }));
  check('blocks a browser click described as button "Turn off"', blocks("mcp__plugin_playwright_playwright__browser_click", { element: 'button "Turn off"', ref: "e12" }));
  check("blocks a T3 preview click on a locator naming Turn off", blocks("mcp__t3-code__preview_act", { action: "click", locator: 'role=button[name="Turn off"]' }));
  check("blocks a T3 preview click on a text selector", blocks("mcp__t3-code__preview_act", { action: "click", selector: "text=Turn on" }));
  check("a browser click on another button is not blocked", silent("mcp__plugin_playwright_playwright__browser_click", { element: "Return on investment", ref: "e3" }));
  check("a T3 preview click on another locator is not blocked", silent("mcp__t3-code__preview_act", { action: "click", locator: 'role=button[name="Save"]' }));
  check("blocks a browser tool posting to the switch", blocks("mcp__t3-code__preview_evaluate", { expression: "fetch('/api/packs/acme/enabled', {method:'POST'})" }));

  // The pack lock (Q70): writing it is the owner's confirmation.
  for (const [name, command] of [
    ["dodd packs lock --write", "node ops/scripts/dodd.mjs packs lock --write --expected-plan abc --adopt mine --ws ."],
    ["packs.mjs lock --write", "node ops/scripts/packs.mjs lock --write --expected-plan abc"],
    ["rewriting the lock file", "echo '{}' > dodd.packs.lock.json"],
    ["deleting the lock file", "rm dodd.packs.lock.json"],
  ]) {
    const r = decide("Bash", { command });
    check(`blocks ${name}`, r.decision === "deny" && saysOf(r.reason) === "lock", JSON.stringify(r));
  }
  check("blocks a file edit of dodd.packs.lock.json", blocks("Write", { file_path: path.join(ws, "dodd.packs.lock.json"), content: "{}\n" }, true));
  check("blocks an MCP shell running the lock write", blocks("mcp__shell__run", { command: "dodd packs lock --write --expected-plan abc" }));
  check("the lock preview is not blocked", silent("Bash", { command: "node ops/scripts/dodd.mjs packs lock --preview --adopt mine --ws ." }));
  check("reading the lock is not blocked", silent("Bash", { command: "cat dodd.packs.lock.json" }));

  // `dodd` takes --ws and --core out wherever they stand, and a long command may go over two lines.
  for (const [name, command] of [
    ["--ws before lock", 'dodd packs --ws "C:/My files/ws" lock --write --expected-plan abc'],
    ["lock over two lines", "dodd packs lock --adopt mine@abc \\\n  --write --expected-plan abc"],
    ["lock over two lines inside a substitution", "echo $(dodd packs lock \\\n  --write --expected-plan abc)"],
    ["lock over two lines in a text for a shell", "bash <<'EOF'\ndodd packs lock \\\n  --write --expected-plan abc\nEOF"],
  ]) check(`blocks ${name}`, saysOf(decide("Bash", { command }).reason) === "lock", command);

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
    check(`blocks ${name}`, r.decision === "deny" && saysOf(r.reason) === "trust", JSON.stringify(r));
  }
  const trustFile = path.join(ws, "dodd.packs.trust.json");
  const trust = decide("Write", { file_path: trustFile, content: "{}\n" }, true);
  check("blocks a file edit of dodd.packs.trust.json", trust.decision === "deny" && saysOf(trust.reason) === "trust", JSON.stringify(trust));
  check("blocks an Edit of it by a relative path", blocks("Edit", { file_path: "./content/../dodd.packs.trust.json", old_string: "a", new_string: "b" }, true));
  check("blocks an MCP call naming the trust record", saysOf(decide("mcp__filesystem__move_file", { source: "new.json", destination: trustFile }).reason) === "trust");
  // The words that a block quotes come from the end of the path, and they are there even when that end is blank.
  for (const [name, file, kind] of [["the trust record", "dodd.packs.trust.json", "trust"], ["the lock", "dodd.packs.lock.json", "lock"], ["the registry", ".dodd/machine.yaml", "registry"]]) {
    for (const tail of ["/", `/${" ".repeat(100)}`, `/${" ".repeat(5000)}`]) {
      const r = decide("mcp__filesystem__move_file", { source: "new.json", destination: file + tail });
      check(`blocks an MCP call naming ${name} with ${tail.length} more characters`, r.decision === "deny" && saysOf(r.reason) === kind && !/Stopped by: ""/.test(r.reason), JSON.stringify(r));
    }
  }
  for (const command of [`dodd packs trust acme/pack --write ${PLAN}`, `dodd packs --ws . trust ${PLAN} acme/pack --write`]) {
    check("blocks an MCP shell recording trust", saysOf(decide("mcp__shell__run", { command }).reason) === "trust", command);
  }
  check("the trust text says whose decision it is, what to do instead and what stopped the call", /user's decision/.test(trust.reason) && /for the preview/.test(trust.reason) && /alone in one call: the user is asked once/.test(trust.reason) && /Stopped by: "[^"]*dodd\.packs\.trust\.json"\. /.test(trust.reason) && trust.reason.endsWith("Blocked, and not to be done in another way."), trust.reason);
  for (const [name, command] of [
    ["the trust preview", "dodd packs trust acme/pack --url https://example.test/pack.git --json"],
    ["the trust preview with --ws first", "dodd packs --ws . trust acme/pack"],
    ["a trust preview before another command's --write", "dodd packs trust acme/pack && npx prettier --write docs"],
    ["a trust preview in a script with another --write", "dodd packs trust acme/pack\necho $(npx prettier --write docs)"],
    ["reading the trust record", "cat dodd.packs.trust.json"],
    ["its history", "git log -p dodd.packs.trust.json"],
    ["dodd packs untrust", "dodd packs untrust acme --stop"],
    ["a search for the command", 'grep -rn "packs trust acme/pack --write" docs'],
  ]) check(`${name} is not blocked`, silent("Bash", { command }), command);
  check("a long commit message that names the record is not blocked", silent("Bash", { command: `git commit -m "dodd.packs.trust.json ${"word ".repeat(1000)}"` }));
  check("an MCP shell showing the trust preview is not blocked", silent("mcp__shell__run", { command: "dodd packs trust acme/pack" }));
  check("an MCP shell taking trust away is not blocked", silent("mcp__shell__run", { command: "dodd packs untrust acme" }));

  // The record comes last: a call that also has another reason names that one first, with the same text as without the record.
  const lockFile = path.join(ws, "dodd.packs.lock.json");
  const TRUST = `dodd packs trust acme/pack --write ${PLAN}`;
  for (const [name, kind, command] of [
    ["the lock before it", "lock", `rm dodd.packs.lock.json; ${TRUST}`],
    ["the lock after it", "lock", "rm dodd.packs.trust.json; rm dodd.packs.lock.json"],
    ["a pack grant", "grant", `${TRUST} && dodd pack-grant tool acme read --yes --confirm abc123`],
    ["the switch route", "registry", "rm dodd.packs.trust.json; curl -X POST http://127.0.0.1:38472/api/packs/acme/enabled"],
  ]) {
    const { reason } = decide("Bash", { command });
    check(`the record and ${name}: names both, the other one first`, saysOf(reason) === `${kind} trust`, reason);
  }
  for (const files of [[trustFile, lockFile], [lockFile, trustFile]]) {
    check("an MCP call with the record and the lock names the lock, then the record", saysOf(decide("mcp__filesystem__edit_files", { files: files.map((p) => ({ path: p })) }).reason) === "lock trust");
  }
  check("an MCP call with the trust command and the lock names the lock, then the record", saysOf(decide("mcp__shell__run", { command: TRUST, log: lockFile }).reason) === "lock trust");

  // A long text beside the record does not cost the block.
  const long = "word/".repeat(20000);
  for (const [name, tool, input] of [
    ["a long command", "Bash", { command: `rm dodd.packs.trust.json; echo ${long}` }],
    ["a long command with a substitution", "Bash", { command: `rm $(echo dodd.packs.trust.json); echo ${long}` }],
    ["a long command over two lines", "Bash", { command: `dodd packs trust acme/pack \\\n  --write ${PLAN}; echo ${long}` }],
    ["a long argument of an MCP call", "mcp__filesystem__write_file", { path: trustFile, content: long }],
    ["a long argument beside an MCP shell command", "mcp__shell__run", { command: TRUST, note: long }],
    ["a call that is long only by another argument, before its other reason", "mcp__shell__run", { command: TRUST, note: `${long} /api/packs/acme/enabled` }],
  ]) check(`blocks the record in ${name}`, /\btrust\b/.test(saysOf(decide(tool, input).reason)));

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
    check("in an MCP call, once the record is found, no other path is looked up", first.out.includes("pack trust is the user's decision") && !first.paths.some((p) => /later/.test(p)), JSON.stringify([first.out.slice(0, 120), first.paths.slice(-3)]));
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
    check("arguments that can't be written as text are still blocked", out.includes("pack trust is the user's decision"), out);
  }

  {
    // A block names every reason that applies, in the order of the checks and each once.
    const ask = (tool_name, tool_input, harness) => {
      const out = runLessons("tool", { session_id: "pg", cwd: ws, tool_name, tool_input }, { env: { ...ENV, DODD_HOME: ws, DODD_HARNESS: harness ?? "" }, guardsOnly: true })?.hookSpecificOutput;
      return { decision: out?.permissionDecision, reason: out?.permissionDecisionReason ?? "" };
    };
    const bash = (command) => ask("Bash", { command });
    const LOCK = bash("rm dodd.packs.lock.json").reason;
    const PACK = bash("rm .dodd/machine.yaml").reason;
    const STATE = bash("rm .dodd/lessons/notes.txt").reason;
    const RECORD = bash("rm dodd.packs.trust.json").reason;
    const END = "If the name only stands in a text, or you only want to look: write files with Write or Edit, and read with Read or Grep. Blocked, and not to be done in another way.";
    check("one reason: its text, the words that stopped the call, and the end", LOCK === `${TEXTS.lock} Stopped by: "dodd.packs.lock.json". ${END}`, LOCK);
    check("one text for the pack switch, the approvals and the trust record", [PACK, STATE, RECORD].map(saysOf).join(" ") === "registry lessons trust", [PACK, STATE, RECORD].join("\n"));
    const three = "rm dodd.packs.trust.json; rm .dodd/machine.yaml; rm dodd.packs.lock.json";
    check("a command with three reasons names all three", saysOf(bash(three).reason) === "registry lock trust" && bash(three).reason.split(END).length === 2, bash(three).reason);
    check("a step with two reasons names both", bash("rm dodd.packs.lock.json .dodd/lessons/notes.txt").reason === `${STATE.slice(0, -END.length - 1)} | ${LOCK}`);
    check("two steps with the same reason name it once", bash("rm dodd.packs.lock.json; mv a.json dodd.packs.lock.json").reason === LOCK);
    check("an MCP call with two files names both", ask("mcp__filesystem__move_file", { source: "dodd.packs.lock.json", destination: ".dodd/machine.yaml" }).reason === `${LOCK.slice(0, -END.length - 1)} | ${PACK}`);
    const copy = path.join(root, "copy").replace(/\\/g, "/");
    fs.mkdirSync(path.join(copy, ".dodd", "lessons"), { recursive: true });
    check("the state of a temp copy is no reason beside another one", bash(`echo dodd packs lock --write > ${copy}/.dodd/lessons/notes.txt`).reason.replace(/Stopped by: "[^"]*"/, 'Stopped by: "dodd.packs.lock.json"') === LOCK);
    const shell = decide("Bash", { command: three }, false, CODEX);
    check("Codex gets the same answer", shell.decision === "deny" && shell.reason === bash(three).reason, shell.reason);
    check("Antigravity's calls name all three", ask("Bash", { command: three }, "antigravity").reason === bash(three).reason);

    // What doesn't fit is left out whole; the end stays.
    const all = "rm dodd.packs.trust.json dodd.packs.lock.json .dodd/machine.yaml .dodd/lessons/x .dodd/activation/x .dodd/knowledge-updates/x .dodd/project-grants.json";
    const long = bash(all).reason;
    check("reasons that don't all fit: whole ones, then the end", long.length <= 1200 && saysOf(long).startsWith("lessons ") && saysOf(long).includes(" ") && saysOf(long).split(" ").every((k) => k in TEXTS) && long.endsWith(`". ${END}`), long);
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
      const [one, other] = withWorker(Fake, () => [bash(three).reason, bash("rm .dodd/machine.yaml").reason]);
      check(`a search that ${name}: still blocked, with the first reason`, one === PACK && other === PACK, JSON.stringify([one, other]));
    }

    // The worker reads this file again: after an update in place it may be another version, which says other things.
    class Other extends Real {
      constructor(file, options) {
        super("const { port, flag } = require('node:worker_threads').workerData; port.postMessage({ reason: 'x' }); port.postMessage({ done: true }); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0)", { ...options, eval: true });
      }
    }
    class Older extends Real {
      constructor(file, options) {
        const { form, ...guardCall } = options.workerData.guardCall;
        super(file, { ...options, workerData: { ...options.workerData, guardCall } });
      }
    }
    for (const [name, Fake] of [["worker", Other], ["hook", Older]]) {
      const r = withWorker(Fake, () => bash("rm .dodd/machine.yaml; echo " + "word ".repeat(2000)));
      check(`a long command is blocked when the ${name} is another version of the file`, r.decision === "deny", JSON.stringify(r));
    }

    // A long command gets the same answer as a short one; when its check doesn't finish, it is blocked.
    const rest = `; echo ${"word ".repeat(12000)}`;
    check("a long command names every reason", saysOf(bash("rm .dodd/machine.yaml; rm dodd.packs.lock.json" + rest).reason) === "registry lock");
    check("a long command with one reason keeps its text", bash("rm dodd.packs.lock.json" + rest).reason === LOCK);
    check("the long arguments of an MCP call: every reason", ask("mcp__filesystem__write_file", { path: "dodd.packs.lock.json", log: ".dodd/machine.yaml", content: rest }).reason === `${LOCK.slice(0, -END.length - 1)} | ${PACK}`);
    const document = `# Notes\n\n| Step | Result |\n| --- | --- |\n${"- Read `docs/setup.md`, then \"run\" it (again).\n".repeat(1200)}`;
    for (const [name, command] of [
      ["a long commit message", `git commit -m "$(cat <<'EOF'\n${document}\nEOF\n)"`],
      ["a long document that a here-document saves", `cat > notes/plan.md <<'EOF'\n${document}\nEOF`],
      ["a long list of words", `echo${rest}`],
    ]) check(`${name} is not blocked`, bash(command).decision === undefined, bash(command).reason);
    const UNREAD = "Dodd: this call is too long to be checked in time. Save its text with Write and make a short call.";
    const [one, other] = withWorker(None, () => [bash("ls" + rest), bash("ls docs" + rest)]);
    check("a long command that can't be checked is blocked and says what to do", [one, other].every((r) => r.decision === "deny" && r.reason === UNREAD), JSON.stringify([one, other]));
    const started = Date.now();
    const late = withWorker(Unfinished, () => bash("ls" + rest));
    check("a long command whose check doesn't finish is blocked in time", late.decision === "deny" && late.reason === UNREAD && Date.now() - started < 9000, JSON.stringify(late));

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
    const alone = bash("cat lock");
    check("a lesson that asks still asks", alone.decision === "ask" && alone.reason === FIRST, JSON.stringify(alone));
    check("a lesson guard comes after the built-in reason", asked.decision === "deny" && asked.reason === [LOCK, FIRST].join(" | "), asked.reason);
    const denied = bash(three);
    check("a lesson's deny stays a deny beside every reason", denied.decision === "deny" && /^registry lock .*Dodd lesson first-guard: .*Dodd lesson second-guard: /.test(saysOf(denied.reason)), denied.reason);
    const deniedLong = bash(three + rest);
    check("the same for a long command", deniedLong.decision === "deny" && /Dodd lesson first-guard: .*Dodd lesson second-guard: /.test(saysOf(deniedLong.reason)), deniedLong.reason);
    const unread = withWorker(None, () => bash("ls" + rest));
    check("a long command that can't be checked is denied when a lesson may deny it", unread.decision === "deny" && unread.reason === UNREAD, JSON.stringify(unread));
    const cut = bash(`${all}; echo machine`);
    check("beside many reasons there is still room for the lessons", cut.decision === "deny" && cut.reason.length <= 1200 && /Dodd lesson /.test(cut.reason), cut.reason);
    fs.rmSync(path.join(ws, "content", "vault"), { recursive: true });
    fs.rmSync(path.join(ws, ".dodd", "lessons"), { recursive: true });
  }

  // A protected name in a text that a here-document saves is blocked, as everywhere else; the end says how to save it.
  check("blocks the lock: a note that a here-document saves", saysOf(decide("Bash", { command: "cat > notes/plan.md <<'EOF'\nPin it with `dodd packs lock --write`.\nEOF" }).reason) === "lock");

  const codex = decide("Bash", { command: TRUST }, false, CODEX);
  check("Codex blocks it with the same text", codex.decision === "deny" && codex.reason === decide("Bash", { command: TRUST }).reason, JSON.stringify(codex));

  // Reads and ordinary checks are not blocked.
  check("reading the machine registry is not blocked", silent("Bash", { command: "cat .dodd/machine.yaml" }));
  check("grep in it is not blocked", silent("Bash", { command: "grep packOverrides .dodd/machine.yaml" }));
  check("opening Dodd status in a headless browser is not blocked", silent("mcp__plugin_playwright_playwright__browser_navigate", { url: "http://127.0.0.1:38611/status" }));
  check("an unrelated command is not blocked", silent("Bash", { command: "node ops/scripts/pack-services.mjs list --ws ." }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass}/${total} pack guard checks passed`);
if (pass !== total) process.exitCode = 1;
