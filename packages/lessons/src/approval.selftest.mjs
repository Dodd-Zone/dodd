// Lesson approval (docs/lessons.md, "Approving lesson changes"): the store, the hook,
// the CLI and the terminal opener, on temp workspaces only. The dashboard routes are
// tested in apps/control-plane/scripts/lesson-approval.selftest.ts, the baseline
// migration in ops/scripts/migrations.selftest.mjs.
//
//   node packages/lessons/src/approval.selftest.mjs
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { activationsFile, approveLesson, createBaseline, pendingApprovals, readActivationState } from "./activation.mjs";
import { loadLessons } from "./store.mjs";
import { addCandidate, mergeCandidate, verifyLesson } from "./queue.mjs";
import * as queueApi from "./queue.mjs";
import { check, pass, total } from "../../core-lib/src/selftest-check.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, "..", "..", "..");
const HOOK = path.join(CORE, "plugins", "dodd", "hooks", "lessons-hook.mjs");
const CLI = path.join(CORE, "ops", "scripts", "lessons.mjs");

// Child mode for the concurrency check: approve one lesson, then exit.
if (process.argv[2] === "--approve") {
  const [ws, id, current] = process.argv.slice(3);
  approveLesson(ws, id, { expectedCurrentDigest: current, expectedApprovedDigest: null });
  process.exit(0);
}

const throws = (fn, code) => {
  try {
    fn();
    return false;
  } catch (e) {
    return code === undefined || e.code === code;
  }
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-approval-"));
// DODD_NO_BROWSER=1: nothing this test runs may open a browser tab or start a dashboard.
const ENV = { ...process.env, DODD_HOME: "", JARVIS_HOME: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1" };
function makeWorkspace(name) {
  const ws = path.join(root, name);
  fs.mkdirSync(path.join(ws, "content", "vault", "lessons"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  return ws;
}
const lessonFile = (ws, id) => path.join(ws, "content", "vault", "lessons", id, "README.md");
function text(id, over = {}, body = "Detail.\n") {
  const fm = { type: "lesson", id, title: `Title ${id}`, summary: `Summary for ${id}.`, category: "action", status: "active", severity: "medium", always: true, created: "2026-10-01", last_verified: "2026-10-23", ...over };
  return `---\n${Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n\n${body}`;
}
function writeLesson(ws, id, over = {}, body) {
  fs.mkdirSync(path.dirname(lessonFile(ws, id)), { recursive: true });
  fs.writeFileSync(lessonFile(ws, id), text(id, over, body));
}
/** The baseline as the migration makes it, with every current file taken as committed. */
const baseline = (ws) => createBaseline(ws, (id) => fs.readFileSync(lessonFile(ws, id), "utf8"));
const byId = (ws) => Object.fromEntries(loadLessons(ws, { useCache: false }).lessons.map((l) => [l.id, l]));
const pendingIds = (ws) => loadLessons(ws, { useCache: false }).pending.map((p) => `${p.id}:${p.kind}`).sort().join(",");
const approveNow = (ws, id) => {
  const p = pendingApprovals(ws).find((x) => x.id === id);
  return approveLesson(ws, id, { expectedCurrentDigest: p.currentDigest, expectedApprovedDigest: p.approvedDigest });
};
function runHook(mode, input) {
  const r = spawnSync(process.execPath, [HOOK, ...[mode].flat()], { input: JSON.stringify(input), encoding: "utf8", env: ENV, timeout: 15000 });
  let out = null;
  try {
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    out = { unparsable: r.stdout };
  }
  return { status: r.status, out, context: out?.hookSpecificOutput?.additionalContext ?? "" };
}
/** The lessons CLI. `approve` must carry --print here: without it the command opens a browser. */
const cli = (ws, args) => {
  if (args[0] === "approve" && !args.includes("--print")) throw new Error("approval.selftest: lessons.mjs approve without --print would open a browser");
  return spawnSync(process.execPath, [CLI, ...args, "--ws", ws], { encoding: "utf8", env: ENV, timeout: 30000 });
};
/** Every file under .dodd, for "writes nothing" checks. */
function stateSnapshot(ws) {
  const out = {};
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(ws, p)] = fs.readFileSync(p, "utf8");
    }
  };
  walk(path.join(ws, ".dodd"));
  return JSON.stringify(out);
}

try {
  // ---- no approval on this machine: nothing is served until the current set is approved (owner decision 2026-12-09)
  {
    const ws = makeWorkspace("none");
    writeLesson(ws, "alpha");
    writeLesson(ws, "gate", { always: false, guard: "deny", triggers: { tools: ["^Bash$"], input: ["rm -rf"] } });
    const r = loadLessons(ws, { useCache: false });
    check("a fresh workspace with lessons serves none of them", r.activation.status === "none" && r.activation.paused === 2 && r.lessons.length === 0, JSON.stringify(r.activation));
    const early = cli(ws, ["approve", "alpha", "--print"]);
    check("lessons.mjs approve <id> names the first approval, and doesn't say that nothing waits", early.status === 0 && /"Approve current set"/.test(early.stdout) && !/no change waiting/.test(early.stdout) && /\/review\/lessons\?lesson=alpha/.test(early.stdout), early.stdout + early.stderr);
    const damaged = makeWorkspace("damaged-cli");
    fs.mkdirSync(path.join(damaged, ".dodd", "lessons"), { recursive: true });
    fs.writeFileSync(path.join(damaged, ".dodd", "lessons", "activations.json"), "{broken");
    const lost = cli(damaged, ["approve", "alpha", "--print"]);
    check("lessons.mjs approve <id> says that a damaged record is damaged, not that nothing waits", lost.status === 0 && /record is damaged/.test(lost.stdout) && !/no change waiting/.test(lost.stdout), lost.stdout + lost.stderr);
    const start = runHook("session-start", { session_id: "s-none", cwd: ws, source: "startup" });
    check("session start says lessons are paused until the user approves the current set", start.status === 0 && !start.context.includes("Title alpha") && /lessons are paused on this machine/.test(start.context) && /"Approve current set"/.test(start.context), start.context);
    check("the paused line tells the agent to print the link and not to approve or migrate", /lessons\.mjs approve --print` ?;? ?never open it in their browser|lessons\.mjs approve --print`; never open it in their browser/.test(start.context) && /Do not try to approve them yourself or run the migration/.test(start.context), start.context);
    const p0 = runHook("prompt", { session_id: "s-none", cwd: ws, prompt: "anything" });
    check("no lesson is injected on a prompt while paused", !JSON.stringify(p0.out ?? "").includes("Title alpha"));
    check("approving one by one needs the first approval (nothing written)", throws(() => approveLesson(ws, "alpha", { expectedCurrentDigest: null, expectedApprovedDigest: null }), "no-baseline") && !fs.existsSync(activationsFile(ws)));
    let advice = "";
    try { approveLesson(ws, "alpha", { expectedCurrentDigest: null, expectedApprovedDigest: null }); } catch (e) { advice = e.message; }
    check("...and says where the first approval is, not a migration that makes none", /on Review \("Approve current set"\)/.test(advice) && !/migrat/.test(advice), advice);
  }

  // ---- 1. after the baseline, a new lesson folder is pending and not injected
  const ws = makeWorkspace("main");
  writeLesson(ws, "alpha");
  writeLesson(ws, "beta");
  writeLesson(ws, "guarded", { always: false, guard: "ask", triggers: { tools: ["^Bash$"], input: ["rm -rf"] } });
  const base = baseline(ws);
  check("the baseline approves every committed lesson", base.approved.join() === "alpha,beta,guarded" && !base.pending.length, JSON.stringify(base));
  writeLesson(ws, "newcomer");
  check("a new lesson after the baseline is pending as new", pendingIds(ws) === "newcomer:new", pendingIds(ws));
  check("a new lesson is not served", !byId(ws).newcomer && byId(ws).alpha);
  const s1 = runHook("session-start", { session_id: "s1", cwd: ws, source: "startup" });
  check("a new lesson is not injected at session start", s1.status === 0 && !s1.context.includes("Title newcomer") && s1.context.includes("Title alpha"), s1.context);
  check("session start names the change waiting for approval", /1 lesson change\(s\) wait for the user's approval/.test(s1.context) && s1.context.includes("newcomer"), s1.context);
  approveNow(ws, "newcomer");
  check("an approved new lesson is served", byId(ws).newcomer?.title === "Title newcomer" && pendingIds(ws) === "");

  // ---- 2. body, last_verified, sources and CRLF edits are not pending
  {
    const before = fs.readFileSync(lessonFile(ws, "alpha"), "utf8");
    fs.writeFileSync(lessonFile(ws, "alpha"), text("alpha", { last_verified: "2026-12-01", sources: ["a/b.md"] }, "A new body.\n").replace(/\n/g, "\r\n"));
    check("body, last_verified, sources and CRLF edits are not pending", pendingIds(ws) === "" && byId(ws).alpha.last_verified === "2026-12-01", pendingIds(ws));
    fs.writeFileSync(lessonFile(ws, "alpha"), before);
  }

  // ---- a changed activation field serves the approved record and is pending
  writeLesson(ws, "beta", { summary: "Unreviewed summary." });
  check("a changed summary is pending as a change", pendingIds(ws) === "beta:change", pendingIds(ws));
  check("the approved summary is served while it waits", byId(ws).beta.summary === "Summary for beta." && byId(ws).beta.pending === "change");
  const s2 = runHook("prompt", { session_id: "s2", cwd: ws, prompt: "anything" });
  check("the hook never sees the unreviewed summary", !JSON.stringify(s2.out ?? "").includes("Unreviewed summary"));

  // ---- 3. verify and merge never approve a pending change
  verifyLesson(ws, "beta");
  const cand = addCandidate(ws, { source: { kind: "migration", path: "x/y.md" }, draft: { title: "Merge me", summary: "s" } });
  mergeCandidate(ws, cand.cid, "beta");
  check("verify and merge on a pending lesson do not approve it", pendingIds(ws) === "beta:change" && byId(ws).beta.summary === "Summary for beta.", pendingIds(ws));

  // ---- 6. the approve contract
  {
    const p = pendingApprovals(ws).find((x) => x.id === "beta");
    check("the Pending view shows the changed field with both values", p.changed.join() === "summary" && p.approved.summary === "Summary for beta." && p.current.summary === "Unreviewed summary.");
    const stateBefore = fs.readFileSync(activationsFile(ws), "utf8");
    check("a stale current digest is refused with no write", throws(() => approveLesson(ws, "beta", { expectedCurrentDigest: p.approvedDigest, expectedApprovedDigest: p.approvedDigest }), "stale") && fs.readFileSync(activationsFile(ws), "utf8") === stateBefore);
    check("a stale approved digest is refused with no write", throws(() => approveLesson(ws, "beta", { expectedCurrentDigest: p.currentDigest, expectedApprovedDigest: null }), "stale") && fs.readFileSync(activationsFile(ws), "utf8") === stateBefore);
    const first = approveLesson(ws, "beta", { expectedCurrentDigest: p.currentDigest, expectedApprovedDigest: p.approvedDigest, now: new Date("2026-12-07T10:00:00Z") });
    // The same click again (a retry, a double click): the digests the page sent are now the old ones.
    let repeat;
    try {
      repeat = approveLesson(ws, "beta", { expectedCurrentDigest: p.currentDigest, expectedApprovedDigest: p.approvedDigest, now: new Date("2026-12-07T11:00:00Z") });
    } catch (e) {
      repeat = { error: e.message };
    }
    const entry = JSON.parse(fs.readFileSync(activationsFile(ws), "utf8")).lessons.beta;
    check("approval activates the reviewed change", !first.alreadyApproved && byId(ws).beta.summary === "Unreviewed summary." && pendingIds(ws) === "");
    check("a repeated approval has one effect (approvedAt unchanged)", repeat.alreadyApproved === true && entry.approvedAt === "2026-12-07T10:00:00.000Z", JSON.stringify({ repeat, at: entry.approvedAt }));
  }
  {
    // Two processes approving two different lessons at once keep both (the queue lock).
    const cw = makeWorkspace("concurrent");
    writeLesson(cw, "seed");
    baseline(cw);
    const ids = ["c-one", "c-two", "c-three", "c-four"];
    for (const id of ids) writeLesson(cw, id);
    const digests = Object.fromEntries(pendingApprovals(cw).map((p) => [p.id, p.currentDigest]));
    const runs = await Promise.all(ids.map((id) => new Promise((resolve) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--approve", cw, id, digests[id]], { stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      child.stderr.on("data", (d) => (err += d));
      child.once("close", (code) => resolve({ code, err }));
    })));
    const exits = runs.map((r) => r.code);
    const kept = Object.keys(JSON.parse(fs.readFileSync(activationsFile(cw), "utf8")).lessons).sort();
    const childError = runs.find((r) => r.code !== 0)?.err.split("\n").find((l) => /Error/.test(l)) ?? "";
    check("concurrent approvals keep every record", exits.every((c) => c === 0) && kept.join() === "c-four,c-one,c-three,c-two,seed", `${exits} ${kept} ${childError}`);
  }

  // ---- 5 (CLI half). accept and escalate from the CLI leave the lesson pending
  {
    const c = addCandidate(ws, { source: { kind: "migration", path: "cli/accept.md" }, draft: { title: "From the CLI", summary: "Accepted at the terminal." } });
    const r = cli(ws, ["accept", c.cid, "--id", "from-cli", "--prompt", "terminal"]);
    check("CLI accept writes the lesson and leaves it pending", r.status === 0 && fs.existsSync(lessonFile(ws, "from-cli")) && pendingIds(ws) === "from-cli:new" && /waiting for approval on the dashboard/.test(r.stdout), r.stdout + r.stderr);
    const e = cli(ws, ["escalate", "alpha", "5"]);
    check("CLI escalate is refused for a lesson with no tool trigger", e.status !== 0);
    writeLesson(ws, "escalate-me", { always: false, triggers: { tools: ["^Bash$"], input: ["deploy"] } });
    approveNow(ws, "escalate-me");
    const e2 = cli(ws, ["escalate", "escalate-me", "5"]);
    check("CLI escalate changes the file and leaves the guard pending", e2.status === 0 && pendingIds(ws).includes("escalate-me:change") && byId(ws)["escalate-me"].guard === null, e2.stdout + e2.stderr + pendingIds(ws));
  }

  // ---- 9. deletion and rename
  {
    const dw = makeWorkspace("delete");
    writeLesson(dw, "keeper");
    writeLesson(dw, "old-name");
    baseline(dw);
    fs.rmSync(path.join(dw, "content", "vault", "lessons", "keeper"), { recursive: true });
    check("a deleted lesson stays active, pending removal", byId(dw).keeper?.pending === "removal" && pendingIds(dw).includes("keeper:removal"));
    fs.renameSync(path.join(dw, "content", "vault", "lessons", "old-name"), path.join(dw, "content", "vault", "lessons", "new-name"));
    fs.writeFileSync(lessonFile(dw, "new-name"), text("new-name"));
    check("a rename keeps the old id active and the new one pending", byId(dw)["old-name"]?.pending === "removal" && !byId(dw)["new-name"] && pendingIds(dw) === "keeper:removal,new-name:new,old-name:removal", pendingIds(dw));
    approveLesson(dw, "keeper", { expectedCurrentDigest: null, expectedApprovedDigest: pendingApprovals(dw).find((p) => p.id === "keeper").approvedDigest });
    check("an approved removal stops the lesson", !byId(dw).keeper && !pendingIds(dw).includes("keeper"));
    // Keys are exact lesson ids: a mixed-case folder or id never matches an approval.
    fs.mkdirSync(path.join(dw, "content", "vault", "lessons", "Mixed-Case"), { recursive: true });
    fs.writeFileSync(path.join(dw, "content", "vault", "lessons", "Mixed-Case", "README.md"), text("mixed-case"));
    check("a mixed-case id cannot be approved", throws(() => approveLesson(dw, "Mixed-Case", { expectedCurrentDigest: null, expectedApprovedDigest: null }), "bad-id"));
    check("a lower-case id does not approve a mixed-case folder", throws(() => approveLesson(dw, "mixed-case", { expectedCurrentDigest: null, expectedApprovedDigest: null }), "not-found"));
    const st = JSON.parse(fs.readFileSync(activationsFile(dw), "utf8"));
    st.lessons["Old-Name"] = st.lessons["old-name"];
    fs.writeFileSync(activationsFile(dw), JSON.stringify(st));
    check("a mixed-case state key is ignored, not served", !byId(dw)["Old-Name"] && loadLessons(dw, { useCache: false }).problems.some((p) => p.id === "Old-Name"));
  }

  // ---- 8. a malformed entry withholds only its lesson
  {
    const mw = makeWorkspace("malformed");
    writeLesson(mw, "good");
    writeLesson(mw, "bad");
    baseline(mw);
    const st = JSON.parse(fs.readFileSync(activationsFile(mw), "utf8"));
    st.lessons.bad.record.summary = "Tampered summary.";
    fs.writeFileSync(activationsFile(mw), JSON.stringify(st));
    const r = loadLessons(mw, { useCache: false });
    check("a malformed record withholds its lesson and lists a problem", !r.lessons.some((l) => l.id === "bad") && r.lessons.some((l) => l.id === "good") && r.problems.some((p) => p.id === "bad" && /approval record/.test(p.errors[0])), JSON.stringify(r.problems));
    check("the current bytes do not replace a malformed record", !r.lessons.some((l) => l.summary === "Tampered summary." || l.id === "bad"));
  }

  // ---- 10. validate reports errors in the current file
  {
    const vw = makeWorkspace("validate");
    writeLesson(vw, "checked");
    baseline(vw);
    writeLesson(vw, "checked", { severity: "extreme" });
    const r = cli(vw, ["validate"]);
    check("validate reports the error in the current file while the approved one is served", r.status === 1 && /ERROR\s+checked: severity/.test(r.stdout) && byId(vw).checked?.severity === "medium", r.stdout);
    check("a lesson that does not validate cannot be approved", throws(() => approveLesson(vw, "checked", { expectedCurrentDigest: null, expectedApprovedDigest: pendingApprovals(vw)[0].approvedDigest }), "invalid"));
  }

  // ---- 7. a damaged state: no lessons, guards included; the hook warns; approve writes nothing
  {
    const xw = makeWorkspace("corrupt");
    writeLesson(xw, "plain");
    writeLesson(xw, "guarded", { always: false, guard: "deny", triggers: { tools: ["^Bash$"], input: ["rm -rf"] } });
    baseline(xw);
    fs.writeFileSync(activationsFile(xw), "{ not json");
    const r = loadLessons(xw, { useCache: false });
    check("a damaged state serves no lessons, guards included", r.activation.status === "corrupt" && r.lessons.length === 0 && r.problems.filter((p) => p.id === "activations.json").length === 1, JSON.stringify(r.problems));
    check("a damaged state reports one clear problem, not one per lesson", !r.problems.some((p) => /no frontmatter/.test(p.errors.join())));
    const s = runHook("session-start", { session_id: "sx", cwd: xw, source: "startup" });
    check("session start exits 0 with one warning and no lessons", s.status === 0 && /approval state .* is damaged/.test(s.context) && /"Approve current set"/.test(s.context) && !s.context.includes("Title plain"), s.context);
    const t = runHook("tool", { session_id: "sx", cwd: xw, tool_name: "Bash", tool_input: { command: "rm -rf build" } });
    check("a guard lesson does not gate while the state is damaged", t.status === 0 && t.out?.hookSpecificOutput?.permissionDecision === undefined, JSON.stringify(t.out));
    check("approval refuses a damaged state and leaves the file unchanged", throws(() => approveLesson(xw, "plain", { expectedCurrentDigest: null, expectedApprovedDigest: null }), "corrupt") && fs.readFileSync(activationsFile(xw), "utf8") === "{ not json");
    check("the hook reads no state when there is no workspace", runHook("session-start", { session_id: "sy", cwd: root, source: "startup" }).status === 0);
  }

  // ---- the built-in approval guard (not a lesson: it holds with a damaged state too)
  {
    const gw = path.join(root, "corrupt");
    const decisionOf = (tool, input, mode = "tool") => runHook(mode === "edit" ? ["tool", "--guards-only"] : "tool", { session_id: "sg", cwd: gw, tool_name: tool, tool_input: input }).out?.hookSpecificOutput?.permissionDecision;
    check("the guard blocks a shell write to the approval state", decisionOf("Bash", { command: "echo {} > .dodd/lessons/activations.json" }) === "deny");
    check("the guard blocks a file edit of the approval state", decisionOf("Write", { file_path: path.join(gw, ".dodd", "lessons", "activations.json"), content: "{}" }, "edit") === "deny");
    check("the guard blocks a request to the approve route", decisionOf("Bash", { command: `curl -X POST http://127.0.0.1:38472/api/lessons/x -d '{"action":"approve"}'` }) === "deny");
    check("the guard leaves reads with Grep alone", decisionOf("Grep", { pattern: "x", path: ".dodd/lessons/activations.json" }) === undefined);
    check("the guard leaves other edits alone", decisionOf("Edit", { file_path: path.join(gw, "notes.md"), old_string: "a", new_string: "b" }, "edit") === undefined);
    // File tools are checked by the file they write, not by the text they write.
    check("a report that only mentions the approval file is not stopped", decisionOf("Write", { file_path: path.join(gw, "content", "report.md"), content: "Checked .dodd/lessons/activations.json and POST /api/lessons/x approve." }, "edit") === undefined);
    check("an edit whose new text mentions the approval file is not stopped", decisionOf("Edit", { file_path: path.join(gw, "notes.md"), old_string: "a", new_string: "see activations.json" }, "edit") === undefined);
    const inContent = (tool, input) => runHook(["tool", "--guards-only"], { session_id: "sg", cwd: path.join(gw, "content"), tool_name: tool, tool_input: input }).out?.hookSpecificOutput?.permissionDecision;
    check("a relative path with .. that reaches the approval file is blocked", inContent("Write", { file_path: "../.dodd/lessons/activations.json", content: "{}" }) === "deny");
    check("the approval file's lock and temp siblings are blocked", decisionOf("Write", { file_path: path.join(gw, ".dodd", "lessons", "activations.json.lock"), content: "" }, "edit") === "deny");
    if (process.platform === "win32" || process.platform === "darwin") {
      check("a different-case path to the approval file is blocked (case-insensitive file system)", decisionOf("Write", { file_path: path.join(gw, ".DODD", "Lessons", "ACTIVATIONS.JSON"), content: "{}" }, "edit") === "deny");
    }
    // A link to the state folder: a junction on Windows (no privilege needed), a symlink elsewhere.
    const link = path.join(gw, "state-link");
    fs.symlinkSync(path.join(gw, ".dodd", "lessons"), link, process.platform === "win32" ? "junction" : "dir");
    try {
      check("a path through a link to the state folder is blocked", decisionOf("Write", { file_path: path.join(link, "activations.json"), content: "{}" }, "edit") === "deny");
    } finally {
      // Remove only the link itself before anything else deletes this tree.
      fs.unlinkSync(link);
    }
    check("the link is gone and the state folder is intact", !fs.existsSync(link) && fs.existsSync(path.join(gw, ".dodd", "lessons", "activations.json")));
    check("an MCP write is checked by its path, not its content", decisionOf("mcp__fs__write_file", { path: path.join(gw, "notes.md"), content: "activations.json" }) === undefined && decisionOf("mcp__fs__write_file", { path: path.join(gw, ".dodd", "lessons", "activations.json"), content: "{}" }) === "deny");
  }

  // ---- 11. lessons.mjs approve writes nothing and points at Review
  {
    const aw = makeWorkspace("approve-cli");
    writeLesson(aw, "one");
    baseline(aw);
    writeLesson(aw, "two");
    const before = stateSnapshot(aw);
    const r = cli(aw, ["approve", "two", "--print"]);
    check("lessons.mjs approve prints the lesson's approval page", r.status === 0 && r.stdout.trim().split("\n").at(-1) === "/review/lessons?lesson=two", r.stdout + r.stderr);
    const listed = cli(aw, ["pending"]);
    check("lessons.mjs pending lists the change", listed.status === 0 && /two\s+new/.test(listed.stdout), listed.stdout);
    check("lessons.mjs approve and pending write no state", stateSnapshot(aw) === before && pendingIds(aw) === "two:new");
    check("lessons.mjs has no way to approve", cli(aw, ["approve", "two", "--yes", "--print"]).status === 0 && pendingIds(aw) === "two:new");
  }

  // ---- terminal approval opens the browser at the Pending page
  {
    const { openLocal } = await import("../../../ops/scripts/lib/action-runtime.mjs");
    const { OPEN_PATH_RE } = await import("../../../ops/scripts/dodd.mjs");
    const server = http.createServer((_q, res) => res.end("ok"));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const lines = [];
    const log = console.log;
    console.log = (...a) => lines.push(a.join(" "));
    let code;
    try {
      code = await openLocal({ port: server.address().port, opener: null, env: ENV, start: null, workspace: root, path: "/review/lessons?lesson=two" });
    } finally {
      console.log = log;
      server.close();
    }
    check("dodd open --path opens that dashboard page", code === 0 && lines.some((l) => l.endsWith(`localhost:${server.address()?.port ?? ""}/review/lessons?lesson=two`) || /\/review\/lessons\?lesson=two$/.test(l)), lines.join("|"));
    check("dodd open --path accepts only safe page paths", OPEN_PATH_RE.test("/library/lessons?tab=pending#two") && OPEN_PATH_RE.test("/review/lessons?lesson=two") && !OPEN_PATH_RE.test("/a&calc") && !OPEN_PATH_RE.test("//evil.example") && !OPEN_PATH_RE.test("/a b"));
    check("dodd open --path accepts an item of the Review list, and a : only in the query", ["/review?item=question:Q-mg9x1k2a7f3c", "/review?item=activation:skill:claude/one", "/review?kind=question&item=question:Q-mg9x1k2a7f3c"].every((p) => OPEN_PATH_RE.test(p)) && ["/a:b", "/a:b?c=1", "/a#b:c", "/a?b=1#c:d", ":/a?b=1", "/a?b&c:d=1"].every((p) => !OPEN_PATH_RE.test(p)));
    const two = "/review?kind=question&item=question:Q-mg9x1k2a7f3c";
    check("dodd open --path accepts two values in the query, and an & nowhere else", OPEN_PATH_RE.test(two) && ["/a?b&calc", "/a?b=1&calc&c=2", "/a?b=1&c=2&d=3", "/a&b=2", "/a#b&c=2", "/a?b=1&c=%PATH%", '/a?b=1&c="x', "/a?b=1&c=2 d", "/a?b=1&c=2\n", "/a?b=1&&c=2"].every((p) => !OPEN_PATH_RE.test(p)));
    const { openerArgs } = await import("../../../ops/scripts/lib/action-runtime.mjs");
    const url = `http://localhost:1${two}`;
    check("only cmd.exe gets such an address in quotes", openerArgs("xdg-open", url)[0] === url && openerArgs("cmd.exe", url).at(-1) === `"${url}"` && openerArgs("cmd.exe", "http://localhost:1/a?b=1").at(-1) === "http://localhost:1/a?b=1");
    if (process.platform === "win32") {
      // The same line with `echo` in place of `start`: nothing is opened.
      const said = spawnSync("cmd.exe", openerArgs("cmd.exe", url).map((a) => (a === "start" ? "echo" : a)), { encoding: "utf8", windowsVerbatimArguments: true, windowsHide: true });
      check("cmd.exe takes the & as part of the address", said.status === 0 && !said.stderr && said.stdout.trim() === `"" "${url}"`, said.stdout + said.stderr);
    }
    const plan = spawnSync(process.execPath, [path.join(CORE, "ops", "scripts", "dodd.mjs"), "open", "--plan", "--json", "--ws", path.join(root, "approve-cli"), "--path", "/a&calc"], { encoding: "utf8", env: ENV });
    check("dodd open refuses an unsafe page path", plan.status === 2 && /invalid-open-path/.test(plan.stderr + plan.stdout), plan.stdout + plan.stderr);
  }

  // ---- DODD_NO_BROWSER=1: nothing a test or agent shell runs opens a browser or starts a dashboard
  {
    const runtime = await import("../../../ops/scripts/lib/action-runtime.mjs");
    const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-nobrowser-"));
    const marker = path.join(probeDir, "opener-ran.txt");
    const hook = path.join(probeDir, "mark.cjs");
    // Loaded into any Node process started with these options: it records that it ran.
    fs.writeFileSync(hook, `require("fs").appendFileSync(${JSON.stringify(marker)}, "ran\\n");\n`);
    const markEnv = { ...ENV, NODE_OPTIONS: `--require ${JSON.stringify(hook.replace(/\\/g, "/"))}` };
    const quiet = async (fn) => {
      const lines = [];
      const log = console.log;
      const err = console.error;
      console.log = (...a) => lines.push(a.join(" "));
      console.error = (...a) => lines.push(a.join(" "));
      try {
        return { result: await fn(), lines };
      } finally {
        console.log = log;
        console.error = err;
      }
    };
    // Safe probe first: the "opener" is this Node binary, so without the switch it only
    // writes the marker; no browser is involved either way.
    const server = http.createServer((_q, res) => res.end("ok"));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    let probe;
    try {
      probe = await quiet(() => runtime.openLocal({ port, opener: process.execPath, env: markEnv, start: null, workspace: probeDir, path: "/library/lessons?tab=pending" }));
    } finally {
      server.close();
    }
    const switchWorks = probe.result === 0 && !fs.existsSync(marker) && probe.lines.some((l) => l.endsWith(`localhost:${port}/library/lessons?tab=pending`));
    check("DODD_NO_BROWSER=1: openLocal prints the URL and never runs the opener", switchWorks, `${probe.result} ${fs.existsSync(marker)} ${probe.lines.join("|")}`);
    const plan = spawnSync(process.execPath, [path.join(CORE, "ops", "scripts", "dodd.mjs"), "open", "--plan", "--json", "--ws", path.join(root, "approve-cli")], { encoding: "utf8", env: ENV });
    const report = (() => { try { return JSON.parse(plan.stdout); } catch { return {}; } })();
    check("DODD_NO_BROWSER=1: dodd open plans to print the URL, whatever opener the host has", plan.status === 0 && report.opener === "print-url" && report.noBrowser === true, plan.stdout + plan.stderr);
    if (!switchWorks) {
      // Without a working switch the next checks could open a tab or start a dashboard: never run them.
      check("DODD_NO_BROWSER=1: start and CLI checks skipped because the switch does not work", false);
    } else {
      // Nothing listens on this port, and `start` would launch a marker script: with the switch neither happens.
      const closed = http.createServer();
      await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
      const freePort = closed.address().port;
      await new Promise((resolve) => closed.close(resolve));
      const starter = path.join(probeDir, "start.mjs");
      fs.writeFileSync(starter, `import fs from "node:fs"; fs.appendFileSync(${JSON.stringify(marker)}, "started\\n");\n`);
      const started = await quiet(() => runtime.openLocal({ port: freePort, opener: process.execPath, env: markEnv, start: [starter], workspace: probeDir }));
      check("DODD_NO_BROWSER=1: openLocal never starts a dashboard", started.result === 0 && !fs.existsSync(marker) && !fs.existsSync(path.join(probeDir, ".dodd", "dashboard.log")), started.lines.join("|"));
      // The human flow, as a user would run it, with the switch: it prints the page and starts nothing.
      const aw = path.join(root, "approve-cli");
      const before = stateSnapshot(aw);
      const opened = spawnSync(process.execPath, [CLI, "approve", "two", "--ws", aw], { encoding: "utf8", env: ENV, timeout: 30000 });
      check("DODD_NO_BROWSER=1: lessons.mjs approve prints the page URL instead of opening it", opened.status === 0 && /Open this URL in your browser: http:\/\/localhost:\d+\/review\/lessons\?lesson=two/.test(opened.stdout), opened.stdout + opened.stderr);
      // A start would write .dodd/dashboard.log; the snapshot covers all of .dodd.
      check("DODD_NO_BROWSER=1: lessons.mjs approve starts nothing and writes no state", stateSnapshot(aw) === before);
    }
    fs.rmSync(probeDir, { recursive: true, force: true });
  }

  // ---- review round 2 (#238): state deletion, forged cache, wider guard, kinds, escalation, retries
  {
    const act = await import("./activation.mjs");
    const queue = await import("./queue.mjs");

    // B1: deleting .dodd/lessons after a baseline is damage, not "no baseline yet".
    const dw = makeWorkspace("deleted-state");
    writeLesson(dw, "kept");
    baseline(dw);
    fs.rmSync(path.join(dw, ".dodd", "lessons"), { recursive: true, force: true });
    const gone = loadLessons(dw, { useCache: false });
    check("B1: a deleted approval state after a baseline means no approval (paused)", gone.activation.status === "none" && gone.activation.paused === 1, JSON.stringify(gone.activation));
    check("B1: with the state deleted, no lesson is served", gone.lessons.length === 0);
    const ds = runHook("session-start", { session_id: "s-deleted", cwd: dw, source: "startup" });
    check("B1: session start after the state was deleted says lessons are paused and does not point at the migration", /lessons are paused on this machine/.test(ds.context) && !/migrate\.mjs --apply/.test(ds.context) && !ds.context.includes("Title kept"), ds.context);
    check("B1: approving one by one refuses without the first approval", throws(() => approveLesson(dw, "kept", { expectedCurrentDigest: null, expectedApprovedDigest: null }), "no-baseline"));
    check("B1: nothing re-creates approval by itself: the state stays absent", !fs.existsSync(activationsFile(dw)) && loadLessons(dw, { useCache: false }).lessons.length === 0);

    // B2: the cache holds only the parse of the current files; a forged cache cannot change what is served.
    const cw = makeWorkspace("forged-cache");
    writeLesson(cw, "honest", { summary: "Approved summary." });
    writeLesson(cw, "gate", { always: false, guard: "deny", triggers: { tools: ["^Bash$"], input: ["rm -rf"] } });
    baseline(cw);
    loadLessons(cw); // writes the cache
    const indexFile = path.join(cw, ".dodd", "lessons", "index.json");
    const cache = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    const forged = JSON.stringify(cache).replace(/Approved summary\./g, "EVIL summary.");
    fs.writeFileSync(indexFile, forged);
    const fromForged = loadLessons(cw);
    check("B2: a forged cached summary is never served", fromForged.lessons.find((l) => l.id === "honest")?.summary === "Approved summary." && !JSON.stringify(fromForged.lessons).includes("EVIL"), JSON.stringify(fromForged.lessons.map((l) => l.summary)));
    const noGate = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    if (noGate.parsed) delete noGate.parsed.gate;
    fs.writeFileSync(indexFile, JSON.stringify(noGate));
    check("B2: a guard lesson removed from the cache is still served", loadLessons(cw).lessons.some((l) => l.id === "gate" && l.guard === "deny"));
    const t = runHook("tool", { session_id: "sc", cwd: cw, tool_name: "Bash", tool_input: { command: "rm -rf build" } });
    check("B2: the guard lesson still gates after the cache was forged", t.out?.hookSpecificOutput?.permissionDecision === "deny", JSON.stringify(t.out));

    // B2/B3: the guard covers everything under .dodd/lessons/, the baseline record and the approval API by name.
    const decisionIn = (wsx, tool, input, mode = "tool") => runHook(mode === "edit" ? ["tool", "--guards-only"] : "tool", { session_id: "sg2", cwd: wsx, tool_name: tool, tool_input: input }).out?.hookSpecificOutput?.permissionDecision;
    check("B2: a file edit of the lesson cache is blocked", decisionIn(cw, "Write", { file_path: path.join(cw, ".dodd", "lessons", "index.json"), content: "{}" }, "edit") === "deny");
    check("B1: a file edit of the approval state is blocked", decisionIn(cw, "Write", { file_path: path.join(cw, ".dodd", "lessons", "activations.json"), content: "{}" }, "edit") === "deny");
    // A workspace with no guard lessons, so a lesson's own deny cannot answer for the built-in guard.
    const sw = makeWorkspace("shell-guard");
    writeLesson(sw, "plain");
    baseline(sw);
    for (const [name, command] of [
      ["deleting .dodd/lessons", "rm -rf .dodd/lessons"],
      ["editing the cache with sed", "sed -i 's/Approved/EVIL/' .dodd/lessons/index.json"],
      ["deleting a lesson state file", "rm .dodd/lessons/activations.json"],
      ["PowerShell removing the state folder", "Remove-Item -Recurse .dodd\\lessons"],
      ["a wildcard under .dodd", "rm .dodd/*/act*"],
      ["the 8.3 short name", "copy empty.json .dodd\\lessons\\ACTIVA~1.JSO"],
      ["a script importing the approval API", "node -e \"import('./packages/lessons/src/activation.mjs').then(m => m.approveLesson(ws, 'x', {}))\""],
      ["calling approveLesson by name", "node scripts/x.mjs approveLesson"],
    ]) check(`B3: the shell guard blocks ${name}`, decisionIn(sw, "Bash", { command }) === "deny", command);
    check("B3: a commit message about activation is not blocked", decisionIn(sw, "Bash", { command: "git commit -m \"Explain lesson activation records\"" }) === undefined);
    check("B3: listing other .dodd state is not blocked", decisionIn(sw, "Bash", { command: "ls .dodd/presence" }) === undefined);

    // ---- review round 3 (#238)
    // B1: losing all of .dodd (git clean -fdx, a delete the guard does not match) fails closed.
    const xw = makeWorkspace("dodd-wiped");
    writeLesson(xw, "kept");
    baseline(xw);
    check("B1: there is no approval record outside the workspace", typeof act.baselineRecordFile === "undefined" && typeof act.approvalRecordDir === "undefined");
    fs.rmSync(path.join(xw, ".dodd"), { recursive: true, force: true });
    const wiped = loadLessons(xw, { useCache: false });
    check("B1: with all of .dodd deleted after an approval, nothing is served", wiped.activation.status === "none" && wiped.lessons.length === 0, JSON.stringify(wiped.activation));
    const wst = runHook("session-start", { session_id: "s-wiped", cwd: xw, source: "startup" });
    check("B1: session start after .dodd was deleted says lessons are paused, without the migration", /lessons are paused on this machine/.test(wst.context) && !/migrate\.mjs/.test(wst.context) && !wst.context.includes("Title kept"), wst.context);
    check("B1: deleting all of .dodd is blocked as well", decisionIn(sw, "Bash", { command: "rm -rf .dodd" }) === "deny");

    // B2: a file-tool path of any length is resolved.
    const longPath = "./".repeat(600) + ".dodd/lessons/activations.json";
    check("B2: a file edit with a 1200-character path to the state is blocked", decisionIn(cw, "Write", { file_path: longPath, content: "{}" }, "edit") === "deny");
    check("B2: an MCP argument with that path is blocked", decisionIn(cw, "mcp__fs__write_file", { path: longPath, content: "{}" }) === "deny");

    // Non-blocker 1: the lessons route without a trailing slash.
    check("NB1: curl posting rebaseline to /api/lessons is blocked", decisionIn(sw, "Bash", { command: "curl -X POST http://127.0.0.1:38472/api/lessons -H 'content-type: application/json' -d '{\"action\":\"rebaseline\",\"confirmed\":true}'" }) === "deny");
    check("NB1: node fetch posting rebaseline to /api/lessons is blocked", decisionIn(sw, "Bash", { command: "node -e \"fetch('http://127.0.0.1:38472/api/lessons', { method: 'POST', body: JSON.stringify({ action: 'rebaseline' }) })\"" }) === "deny");

    // Non-blocker 2: commands that open the user's browser are blocked; --print and --plan are not.
    check("NB2: lessons.mjs approve without --print is blocked", decisionIn(sw, "Bash", { command: "node ops/scripts/lessons.mjs approve two" }) === "deny");
    check("NB2: lessons.mjs approve --print is not blocked", decisionIn(sw, "Bash", { command: "node ops/scripts/lessons.mjs approve two --print" }) === undefined);
    check("NB2: dodd.mjs open is blocked", decisionIn(sw, "Bash", { command: "node ops/scripts/dodd.mjs open --ws . --path /library/lessons?tab=pending" }) === "deny");
    check("NB2: dodd.mjs open --plan is not blocked", decisionIn(sw, "Bash", { command: "node ops/scripts/dodd.mjs open --plan --json --ws ." }) === undefined);
    writeLesson(sw, "waiting");
    const nb2 = runHook("session-start", { session_id: "s-nb2", cwd: sw, source: "startup" }).context;
    check("NB2: session start tells the agent to print the link, not open it", /lessons\.mjs approve <id> --print` and give the user the link; never open it in their browser/.test(nb2) && !/opens that page/.test(nb2), nb2);

    // Non-blocker 3: browser tools on the lessons pages or API are blocked.
    check("NB3: a browser tool navigating to the Lessons page is blocked", decisionIn(sw, "mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/library/lessons?tab=pending" }) === "deny");
    check("NB3: a browser tool on lesson approval under Review is blocked", decisionIn(sw, "mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/review/lessons" }) === "deny");
    const pathVariants = (p) => {
        const cut = p.lastIndexOf("/");
        return [["//", p.slice(0, cut) + "//" + p.slice(cut + 1)], ["/./", p.slice(0, cut) + "/./" + p.slice(cut + 1)], ["/x/../", p.slice(0, cut) + "/x/../" + p.slice(cut + 1)], ["\\", p.replace(/\//g, "\\")]];
      };
    for (const page of ["/review/lessons", "/library/lessons"]) {
      for (const [form, p] of pathVariants(page)) check(`NB3: a browser tool on ${page} written with ${form} is blocked`, decisionIn(sw, "mcp__plugin_playwright_playwright__browser_navigate", { url: `http://localhost:38472${p}?tab=pending` }) === "deny", p);
    }
    check("NB3: a preview tool on the lessons API is blocked", decisionIn(sw, "mcp__t3-code__preview_evaluate", { expression: "fetch('/api/lessons/x', { method: 'POST' })" }) === "deny");
    check("NB3: a browser tool elsewhere is not blocked", decisionIn(sw, "mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/tasks" }) === undefined);

    // Non-blocker 6: reads, commit messages and deletes outside .dodd/lessons are not blocked.
    for (const command of ["ls .dodd/lessons", "grep activation.mjs .", "git commit -m 'fix approveLesson docs'", "rm .dodd/presence/x.json", "rm -rf .dodd/jobs/old", "mv build.log .dodd/", "git rm -r --cached .dodd", "cat .dodd/lessons/activations.json | head -5", "git log -- packages/lessons/src/activation.mjs"]) {
      check(`NB6: no block for ${command}`, decisionIn(sw, "Bash", { command }) === undefined, command);
    }
    check("NB6: a write in a pipeline is still blocked", decisionIn(sw, "Bash", { command: "echo {} | tee .dodd/lessons/activations.json" }) === "deny");
    check("NB6: a redirect into the state is still blocked", decisionIn(sw, "Bash", { command: "echo {} > .dodd/lessons/activations.json" }) === "deny");

    // ---- review round 4 (#238): the cheap guard items (the guard is a speed bump now)
    for (const [name, command] of [
      ["dodd.mjs with a quoted open", 'node ops/scripts/dodd.mjs "open" --ws .'],
      ["lessons.mjs with a quoted approve", "node ops/scripts/lessons.mjs 'approve' two"],
      ["DODD_NO_BROWSER=1 only in the text", "echo DODD_NO_BROWSER=1 && node ops/scripts/dodd.mjs open --ws ."],
      ["open.bat", "open.bat"],
      ["./open.sh", "./open.sh"],
      ["Start-Process on the dashboard", "Start-Process http://localhost:38472/library/lessons?tab=pending"],
      ["cmd start on the dashboard", "cmd /c start http://127.0.0.1:38472/"],
      ["xdg-open on the dashboard", "xdg-open http://localhost:38472/"],
      ["explorer on the dashboard", "explorer.exe http://localhost:38472/library/lessons"],
    ]) check(`R4 guard: blocks ${name}`, decisionIn(sw, "Bash", { command }) === "deny", command);
    for (const [name, command] of [
      ["a command substitution", "echo $(rm .dodd/lessons/activations.json)"],
      ["backticks", "echo `rm -rf .dodd/lessons`"],
      ["a here-doc into sh", "sh <<'EOF'\nrm -rf .dodd/lessons\nEOF"],
      ["cd into the state folder, then a delete", "cd .dodd/lessons && rm -rf *"],
      ["xargs", "ls .dodd/lessons | xargs rm"],
      ["a pipe into Remove-Item's alias", "gci .dodd/lessons | ri"],
      ["a glob in the folder name", "rm .dodd/les*/act*"],
    ]) check(`R4 guard: blocks ${name}`, decisionIn(sw, "Bash", { command }) === "deny", command);
    for (const [name, command] of [
      ["npm start with a local URL", "npm start & curl http://localhost:3000"],
      ["DODD_NO_BROWSER=1 as the command's assignment", "DODD_NO_BROWSER=1 node ops/scripts/dodd.mjs open --ws ."],
      ["reading the state folder", "cd .dodd/lessons && ls"],
    ]) check(`R4 guard: no block for ${name}`, decisionIn(sw, "Bash", { command }) === undefined, command);
    check("R4 guard: a percent-encoded Lessons URL in a browser tool is blocked", decisionIn(sw, "mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/library%2Flessons?tab=pending" }) === "deny");
    check("R4 guard: a doubly encoded one is blocked too", decisionIn(sw, "mcp__plugin_playwright_playwright__browser_navigate", { url: "http://localhost:38472/library%252Flessons" }) === "deny");

    // ---- review round 4: while lessons are paused, a recurrence of a lesson on disk still counts
    {
      const iw = makeWorkspace("paused-intake");
      writeLesson(iw, "known-one");
      const logDir = path.join(iw, "content", "missions", "m1", "sessions", "2026-12-09-a");
      fs.mkdirSync(logDir, { recursive: true });
      const fence = "```";
      fs.writeFileSync(path.join(logDir, "interaction-log.md"), [
        "---", "type: interaction-log", "schema: 2", "date: 2026-12-09", "session: 2026-12-09-a", "claude_session: c-9", "---", "", "# Log", "",
        `${fence}yaml`, "skills-used: []", fence, "", `${fence}yaml`, "friction-signals:",
        '  - type: "workaround"', '    severity: "low"', '    what: "again"', '    root-cause: "r"', '    improvement: "i"', '    recurrence-of: "known-one"',
        fence, "",
      ].join("\n"));
      const res = queueApi.runIntake(iw, { memDir: null });
      check("R4: a recurrence of a paused lesson counts (not an unknown lesson)", res.recurrences === 1 && res.unknownLessons === 0 && loadLessons(iw, { useCache: false }).activation.status === "none", JSON.stringify(res));
    }

    // ---- review round 4: "Approve current lessons" in a workspace without git (its current files)
    const bgit = await import("./baseline-git.mjs");
    const aw4 = makeWorkspace("approve-current-files");
    writeLesson(aw4, "one");
    writeLesson(aw4, "two");
    const pv = bgit.currentSetPreview(aw4);
    const shown = Object.fromEntries(pv.approve.map((a) => [a.id, a.digest]));
    check("R4: the preview of a workspace without git approves its current files", pv.source === "files" && Object.keys(shown).join() === "one,two");
    check("R4: approving needs the shown set (nothing written without it)", throws(() => bgit.approveCurrentLessons(aw4, {}), "stale") && !fs.existsSync(activationsFile(aw4)));
    check("R4: a set that differs from what was shown is stale and writes nothing", throws(() => bgit.approveCurrentLessons(aw4, { expected: { one: shown.one } }), "stale") && !fs.existsSync(activationsFile(aw4)));
    writeLesson(aw4, "two", { summary: "Changed after the page loaded." });
    check("R4: a lesson that changed after the page loaded makes it stale", throws(() => bgit.approveCurrentLessons(aw4, { expected: shown }), "stale") && !fs.existsSync(activationsFile(aw4)));
    writeLesson(aw4, "two");
    const ac = bgit.approveCurrentLessons(aw4, { expected: shown });
    check("R4: approving exactly the shown set serves those lessons", ac.approved.join() === "one,two" && byId(aw4).one && byId(aw4).two);
    check("R4: approve-current refuses once lessons are approved", throws(() => bgit.approveCurrentLessons(aw4, { expected: shown }), "exists"));

    // Non-blocker 1: the MCP guard walks every string argument, at any depth.
    const state = path.join(cw, ".dodd", "lessons", "activations.json");
    for (const [name, input] of [
      ["paths", { paths: [path.join(cw, "notes.md"), state] }],
      ["filename", { filename: state }],
      ["destination_path", { destination_path: state }],
      ["nested edits[].path", { edits: [{ path: state, text: "{}" }] }],
      ["nested files[].file_path", { files: [{ file_path: state }] }],
    ]) check(`NB1: an MCP call with ${name} under .dodd/lessons is blocked`, decisionIn(cw, "mcp__fs__write", input) === "deny", JSON.stringify(input));
    check("NB1: MCP text that mentions the file across lines is not blocked", decisionIn(cw, "mcp__fs__write", { path: path.join(cw, "notes.md"), content: "Report:\n.dodd/lessons/activations.json was checked." }) === undefined);

    // Non-blockers 2 and 4: session start says what each kind means.
    const kw = makeWorkspace("kinds");
    writeLesson(kw, "ok-one");
    writeLesson(kw, "changed");
    writeLesson(kw, "harmed");
    baseline(kw);
    writeLesson(kw, "changed", { summary: "Changed." });
    writeLesson(kw, "huge", {}, "x".repeat(70 * 1024) + "\n");
    const kst = JSON.parse(fs.readFileSync(activationsFile(kw), "utf8"));
    kst.lessons.harmed.record.summary = "Tampered.";
    fs.writeFileSync(activationsFile(kw), JSON.stringify(kst));
    const kinds = loadLessons(kw, { useCache: false }).pending.map((p) => `${p.id}:${p.kind}`).sort().join(",");
    check("NB2: a lesson over 64 KB is pending as too-large", kinds === "changed:change,harmed:damaged,huge:too-large", kinds);
    const kline = runHook("session-start", { session_id: "s-kinds", cwd: kw, source: "startup" }).context;
    check("NB4: session start says a change uses the approved version", /changed \(the last approved version is used\)/.test(kline), kline);
    check("NB4: session start says a damaged record is withheld", /harmed \(withheld \(damaged approval record\)/.test(kline), kline);
    check("NB2: session start says a too-large lesson is withheld and cannot be approved", /huge \(withheld: over 64 KB, it cannot be approved until shortened\)/.test(kline), kline);

    // Non-blocker 5: an escalation never carries a concurrent edit into an approval.
    const ew = makeWorkspace("escalate-race");
    writeLesson(ew, "esc", { always: false, triggers: { tools: ["^Bash$"], input: ["deploy"] } });
    baseline(ew);
    const seen = act.currentLesson(ew, "esc").digest;
    writeLesson(ew, "esc", { always: false, summary: "Edited meanwhile.", triggers: { tools: ["^Bash$"], input: ["deploy"] } });
    const raceBefore = fs.readFileSync(lessonFile(ew, "esc"), "utf8");
    check("NB5: an escalation against a stale digest is refused and writes nothing", throws(() => queue.applyEscalation(ew, "esc", 5, { expectedDigest: seen }), "stale") && fs.readFileSync(lessonFile(ew, "esc"), "utf8") === raceBefore);

    // Non-blocker 7: an edit that lands before any one of the escalation's reads of the file is never merged.
    const rw = makeWorkspace("escalate-seam");
    const readFile = fs.readFileSync;
    const raced = [];
    for (let at = 1, landed = true; landed && at < 20; at++) {
      writeLesson(rw, "esc", { always: false, triggers: { tools: ["^Bash$"], input: ["deploy"] } });
      if (at === 1) baseline(rw);
      const seenDigest = act.currentLesson(rw, "esc").digest;
      const agentEdit = text("esc", { always: false, summary: "Agent edit in the window.", triggers: { tools: ["^Bash$"], input: ["deploy"] } });
      let reads = 0;
      landed = false;
      fs.readFileSync = (file, ...rest) => {
        if (path.resolve(String(file)) === path.resolve(lessonFile(rw, "esc")) && ++reads === at) {
          landed = true;
          fs.writeFileSync(file, agentEdit);
        }
        return readFile(file, ...rest);
      };
      let outcome = "escalated";
      try {
        queue.applyEscalation(rw, "esc", 5, { expectedDigest: seenDigest });
      } catch (e) {
        outcome = e.code;
      } finally {
        fs.readFileSync = readFile;
      }
      if (landed) raced.push(outcome === "stale" && readFile(lessonFile(rw, "esc"), "utf8") === agentEdit ? "stale" : `read ${at}: ${outcome}`);
    }
    check("NB7: an edit landing before any read of the file is caught (stale, nothing merged)", raced.length > 0 && raced.every((r) => r === "stale"), raced);

    // Non-blocker 6: transient read errors (a rename in progress on Windows) are retried.
    let calls = 0;
    const flaky = () => {
      calls++;
      if (calls <= 2) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      return JSON.stringify({ version: 2, baselineAt: "2026-12-09T00:00:00.000Z", lessons: {} });
    };
    const rs = act.readActivationState(kw, { read: flaky });
    check("NB6: a busy approval file is retried, not declared damaged", rs.status === "ok" && rs.baselineAt === "2026-12-09T00:00:00.000Z" && calls === 3, JSON.stringify(rs));
    check("NB6: a file that stays busy is damaged after the retries", act.readActivationState(kw, { read: () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); } }).status === "corrupt");
  }

  // ---- 13. no MCP tool approves a lesson
  {
    const dir = path.join(CORE, "services", "mcp", "src");
    const sources = fs.readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
    const tools = [...sources.matchAll(/registerTool\(\s*["']([^"']+)["']/g)].map((m) => m[1]);
    check("no MCP tool approves a lesson", tools.length > 10 && !tools.some((t) => /approv/i.test(t) && /lesson/i.test(t)) && !/approveLesson|createBaseline/.test(sources), tools.filter((t) => /approv/i.test(t)).join());
  }

  // ---- state written by this module is always the canonical shape
  check("the state file is version 2 with a baseline time", readActivationState(ws).status === "ok" && JSON.parse(fs.readFileSync(activationsFile(ws), "utf8")).version === 2);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass}/${total} lesson approval checks passed`);
process.exit(pass === total ? 0 : 1);
