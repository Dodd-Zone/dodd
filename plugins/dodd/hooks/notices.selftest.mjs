#!/usr/bin/env node
// Self-test for change notices: packages/core-lib/src/notices.mjs (append, unread,
// batching, the release hold, the stage watcher and its once-per-move dedupe under
// a race), delivery by the lessons hook (prompt, and before push with the
// on-demand stage check), and the git guard's ask before
// `gh pr merge` during a release hold. Temp workspaces and a local bare origin
// behind a GitHub-style URL (insteadOf); never the real workspace or GitHub.
//
//   node plugins/dodd/hooks/notices.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NOTICE_HEADER, activeHold, appendNotice, formatNotices, readHeads, readNotices, recordRemoteHead, unreadFor } from "../../../packages/core-lib/src/notices.mjs";
import { touchPresence } from "../../../packages/core-lib/src/presence.mjs";
import { holdDecision, prMerges } from "./git-guard-lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, "..", "..", "..");
const HOOK = path.join(HERE, "lessons-hook.mjs");
const GUARD = path.join(HERE, "git-guard.mjs");
let pass = 0;
let total = 0;
const check = (name, cond, detail = "") => {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 700)})` : ""}`);
};

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "notices-selftest-")));
const mkWs = (name) => {
  const ws = path.join(tmp, name);
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `instance:\n  name: ${name}\n`);
  return ws;
};
const SHA = (c) => c.repeat(40);
const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";

try {
  // ---------------------------------------------------------------- library
  {
    const st = path.join(mkWs("lib"), ".dodd");
    appendNotice(st, { kind: "stage.moved", repo: "O/X", text: "stage of O/X moved", session: null });
    appendNotice(st, { kind: "note", repo: "o/y", text: "about y" });
    appendNotice(st, { kind: "release.hold", repo: "o/x", text: "hold x", session: A, data: { version: "1.2.0" } });
    const forB = unreadFor(st, { repo: "o/x", session: B });
    check("unreadFor: the session's repo (any case), not other repos", forB.length === 2 && forB.every((n) => n.repo.toLowerCase() === "o/x"));
    check("unreadFor: never the session's own notices", unreadFor(st, { repo: "o/x", session: A }).length === 1);
    check("unreadFor: only newer than the cursor", unreadFor(st, { repo: "o/x", session: B, cursor: forB[1].at }).length === 0 || forB[0].at === forB[1].at);
    const block = formatNotices(forB);
    check("the block starts with the data-not-instructions line", block.split("\n")[0] === NOTICE_HEADER && block.includes("stage of O/X moved"));
    const many = Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, at: `2026-11-08T10:0${i}:00.000Z`, kind: "stage.moved", text: `move ${i}` }));
    const b8 = formatNotices(many);
    check("batching: at most 5 lines plus a count of the rest", b8.split("\n").length === 7 && b8.includes("move 7") && !b8.includes("move 2") && /3 older/.test(b8), b8);
    check("activeHold: a hold is in force", activeHold(st, "O/X")?.data.version === "1.2.0");
    appendNotice(st, { kind: "release.done", repo: "o/x", text: "done", data: { version: "1.2.0" } });
    check("activeHold: release.done ends it", activeHold(st, "o/x") === null);
    appendNotice(st, { kind: "x", repo: "o/x", text: "expired", ttlMs: -1000 });
    check("expired notices are not read", !readNotices(st).some((n) => n.text === "expired"));
  }

  // first sighting records only; a move announces once
  {
    const st = path.join(mkWs("heads"), ".dodd");
    check("first sighting of a head: recorded, no notice", recordRemoteHead(st, { repo: "o/x", sha: SHA("1") }) === null && readHeads(st).heads["o/x#stage"].sha === SHA("1"));
    const n = recordRemoteHead(st, { repo: "o/x", sha: SHA("2") });
    check("a new head: one stage.moved notice with from and to", n?.kind === "stage.moved" && n.data.from === SHA("1") && n.data.to === SHA("2") && /1111111 -> 2222222/.test(n.text));
    check("the same head again: nothing", recordRemoteHead(st, { repo: "o/x", sha: SHA("2") }) === null);
  }

  // two (here 12) watchers race on the same move -> exactly one notice
  {
    const st = path.join(mkWs("race"), ".dodd");
    recordRemoteHead(st, { repo: "o/x", sha: SHA("a") });
    const child = path.join(tmp, "watcher.mjs");
    fs.writeFileSync(child, [
      `import { recordRemoteHead } from ${JSON.stringify(pathToFileURL(path.join(CORE, "packages", "core-lib", "src", "notices.mjs")).href)};`,
      "const [st, at] = process.argv.slice(2);",
      "while (Date.now() < Number(at)) { /* barrier */ }",
      `const n = recordRemoteHead(st, { repo: "o/x", sha: "${SHA("b")}", by: "w" + process.pid });`,
      "process.stdout.write(n ? 'notice' : 'none');",
    ].join("\n"));
    const at = Date.now() + 1500;
    const outs = await Promise.all(Array.from({ length: 12 }, () => new Promise((resolve) => {
      const p = spawn(process.execPath, [child, st, String(at)], { stdio: ["ignore", "pipe", "pipe"] });
      let o = "";
      p.stdout.on("data", (d) => (o += d));
      p.on("close", () => resolve(o));
    })));
    const moved = readNotices(st).filter((n) => n.kind === "stage.moved");
    check("12 watchers racing on one head change -> exactly one notice", moved.length === 1 && outs.filter((o) => o === "notice").length === 1, { outs, moved: moved.length });
  }

  // ---------------------------------------------------------------- a repo behind a GitHub-style URL
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
  const git = (cwd, ...a) => execFileSync("git", a, { cwd, env: gitEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const bare = path.join(tmp, "origin.git");
  spawnSync("git", ["init", "-q", "--bare", "-b", "stage", bare], { env: gitEnv });
  const URL = "git@github-selftest:o/x.git";
  const clone = (dir) => {
    fs.mkdirSync(dir);
    git(dir, "init", "-q", "-b", "stage");
    git(dir, "config", `url.${bare.replace(/\\/g, "/")}.insteadOf`, URL);
    git(dir, "remote", "add", "origin", URL);
    return dir;
  };
  const seed = clone(path.join(tmp, "seed"));
  const commit = (msg) => {
    fs.writeFileSync(path.join(seed, `${msg}.txt`), `${msg}\n`);
    git(seed, "add", "-A");
    git(seed, "commit", "-q", "-m", msg);
    git(seed, "push", "-q", "origin", "HEAD:stage");
    return git(seed, "rev-parse", "HEAD");
  };
  const first = commit("one");
  const work = clone(path.join(tmp, "work"));
  git(work, "fetch", "-q", "origin");
  git(work, "checkout", "-q", "-b", "feat/x", "origin/stage");
  const other = clone(path.join(tmp, "other"));
  git(other, "remote", "set-url", "origin", "git@github-selftest:o/y.git");

  // ---------------------------------------------------------------- hook delivery
  const ws = mkWs("alpha");
  const st = path.join(ws, ".dodd");
  const baseEnv = () => {
    // gitEnv carries process.env (DODD_HOME of the real workspace in a Dodd session): it goes first.
    const env = { ...gitEnv, DODD_HOME: ws, DODD_LESSONS_STOP: "0", DODD_CLAUDE_JSON: path.join(tmp, "none.json") };
    for (const k of ["JARVIS_HOME", "CLAUDE_CODE_SESSION_ID", "DODD_PRESENCE", "DODD_NOTICES", "DODD_LESSONS", "DODD_LESSONS_TOOL", "DODD_GIT_GUARD"]) delete env[k];
    return env;
  };
  const run = (script, args, payload) => {
    const r = spawnSync(process.execPath, [script, ...args], { input: JSON.stringify(payload), encoding: "utf8", env: baseEnv(), timeout: 30_000 });
    let out = null;
    try {
      out = r.stdout ? JSON.parse(r.stdout) : null;
    } catch {
      out = { raw: r.stdout };
    }
    return out;
  };
  const ctxOf = (out) => out?.hookSpecificOutput?.additionalContext ?? "";
  run(HOOK, ["session-start"], { session_id: A, cwd: work, source: "startup" });
  run(HOOK, ["session-start"], { session_id: B, cwd: other, source: "startup" });
  appendNotice(st, { kind: "stage.moved", repo: "o/x", text: "stage of o/x moved 1111111 -> 2222222.", by: "test" });
  let ctx = ctxOf(run(HOOK, ["prompt"], { session_id: A, cwd: work, prompt: "hello" }));
  check("a session on the repo gets the notice at its next prompt, in a block that starts with the data line", ctx.startsWith(NOTICE_HEADER) && ctx.includes("stage of o/x moved"), ctx);
  ctx = ctxOf(run(HOOK, ["prompt"], { session_id: A, cwd: work, prompt: "again" }));
  check("each notice is shown once", !ctx.includes("stage of o/x moved"), ctx);
  ctx = ctxOf(run(HOOK, ["prompt"], { session_id: B, cwd: other, prompt: "hello" }));
  check("a session on another repo never gets it", !ctx.includes("stage of o/x moved"), ctx);

  // before git push: the on-demand ls-remote check, then the notice in the same call
  ctx = ctxOf(run(HOOK, ["tool"], { session_id: A, cwd: work, tool_name: "Bash", tool_input: { command: "git push -u origin feat/x" } }));
  check("before git push: the first check only records the head", readHeads(st).heads["o/x#stage"]?.sha === first && !ctx.includes("moved"), JSON.stringify(readHeads(st)));
  const second = commit("two");
  ctx = ctxOf(run(HOOK, ["tool"], { session_id: A, cwd: work, tool_name: "Bash", tool_input: { command: "git push -u origin feat/x" } }));
  check("within 5 minutes the check is not repeated", !ctx.includes("moved") && readHeads(st).heads["o/x#stage"].sha === first);
  const heads = JSON.parse(fs.readFileSync(path.join(st, "cache", "remote-heads.json"), "utf8"));
  heads.heads["o/x#stage"].checkedAt = "2026-01-01T00:00:00.000Z";
  fs.writeFileSync(path.join(st, "cache", "remote-heads.json"), JSON.stringify(heads));
  ctx = ctxOf(run(HOOK, ["tool"], { session_id: A, cwd: work, tool_name: "Bash", tool_input: { command: "node ops/scripts/wt.mjs land ." } }));
  check("before wt land after 5 minutes: stage moved is detected and shown at once", ctx.startsWith(NOTICE_HEADER) && ctx.includes(`${first.slice(0, 7)} -> ${second.slice(0, 7)}`), ctx);
  ctx = ctxOf(run(HOOK, ["tool"], { session_id: A, cwd: work, tool_name: "Bash", tool_input: { command: "ls -la" } }));
  check("other commands get no notices", !ctx.includes(NOTICE_HEADER));

  // ---------------------------------------------------------------- a session that stays elsewhere and uses git -C
  {
    const D = "dddddddd-4444-4444-8444-444444444444";
    run(HOOK, ["session-start"], { session_id: D, cwd: other, source: "startup" });
    const h = JSON.parse(fs.readFileSync(path.join(st, "cache", "remote-heads.json"), "utf8"));
    h.heads["o/x#stage"].checkedAt = "2026-01-01T00:00:00.000Z";
    fs.writeFileSync(path.join(st, "cache", "remote-heads.json"), JSON.stringify(h));
    const before = readHeads(st).heads["o/x#stage"].sha;
    const fourth = commit("four");
    ctx = ctxOf(run(HOOK, ["tool"], { session_id: D, cwd: other, tool_name: "Bash", tool_input: { command: `git -C "${work}" push -u origin feat/x` } }));
    check("git -C <worktree> push from another folder: the check runs on the targeted repo and the notice is shown", ctx.startsWith(NOTICE_HEADER) && ctx.includes(`${before.slice(0, 7)} -> ${fourth.slice(0, 7)}`) && readHeads(st).heads["o/x#stage"].sha === fourth, ctx);
    const rec = JSON.parse(fs.readFileSync(path.join(st, "presence", `${D}.json`), "utf8"));
    check("the targeted checkout is recorded in presence (targets), the cwd's repo is kept", rec.targets?.[0]?.repo === "o/x" && rec.targets[0].branch === "feat/x" && rec.repo === "o/y", rec);
    appendNotice(st, { kind: "stage.moved", repo: "o/x", text: "stage of o/x moved again (manual).", by: "test" });
    ctx = ctxOf(run(HOOK, ["prompt"], { session_id: D, cwd: other, prompt: "next" }));
    check("later prompts from the other folder still get notices about the targeted repo", ctx.includes("moved again (manual)"), ctx);
    const pl = (await import("../../../packages/core-lib/src/presence.mjs")).listPresence(st, { repo: "o/x" });
    check("presence_list --repo o/x includes the session that targets it", pl.some((r) => r.session === D));
    ctx = ctxOf(run(HOOK, ["tool"], { session_id: D, cwd: other, tool_name: "Bash", tool_input: { command: `node ops/scripts/wt.mjs land "${work}"` } }));
    check("wt land <path> counts as a target too (no error, no repeat)", !ctx.includes("moved again"), ctx);
  }

  // ---------------------------------------------------------------- release hold: session start, guard
  check("prMerges: finds gh pr merge and its --repo / -R", JSON.stringify(prMerges("GH_TOKEN=$(gh auth token --user u) gh pr merge 71 --repo Dodd-Zone/dodd --merge && echo ok")) === '[{"repo":"dodd-zone/dodd"}]' && prMerges("gh pr merge 5 -R o/x")[0].repo === "o/x" && prMerges("gh pr view 5").length === 0 && prMerges("gh pr merge 3")[0].repo === null);
  const holdFor = (repo) => (repo === "o/x" ? { id: "N-1", at: "2026-11-08T10:00:00Z", data: { version: "1.2.0" }, session: A } : null);
  // The branch a pull request goes into decides. The lookup is injected here; the hook asks gh.
  const looked = [];
  const into = (base, command, session = B, tool_name = "Bash") => holdDecision({ tool_name, session_id: session, cwd: work, tool_input: { command } }, { holdFor, cwdRepo: () => "o/x", baseOf: (repo, number) => (looked.push(`${repo}#${number}`), base) });
  const MERGE = "gh pr merge 71 --repo o/x --merge";
  const toMain = into("main", MERGE);
  check("guard: with a hold, a merge into main -> ask with the reason, the exact command and a code", toMain?.decision === "ask" && /#71 of o\/x into main, which publishes it\?/.test(toMain.reason) && toMain.reason.includes(MERGE) && /\(code [0-9a-f]{12}\)/.test(toMain.reason), JSON.stringify(toMain));
  check("guard: ... and it looked up exactly that pull request", looked.join() === "o/x#71", looked.join());
  check("guard: with a hold, a merge into stage -> ask for the session that prepares the release, deny for another", into("stage", MERGE, A)?.decision === "ask" && into("stage", MERGE)?.decision === "deny", JSON.stringify([into("stage", MERGE, A), into("stage", MERGE)]));
  check("guard: with a hold, a merge into another branch -> allowed", into("feat/big", MERGE) === null);
  check("guard: ... but not with --auto or --admin, or with an option not on the list", ["--auto", "--admin", "--delete-branch"].every((f) => into("feat/big", `${MERGE} ${f}`)?.decision === "deny"));
  check("guard: with a hold, a branch that can't be looked up -> deny", ["", null, undefined].every((b) => into(b, MERGE)?.decision === "deny"));
  const inexact = ["gh pr merge 71 --merge", "gh pr merge --repo o/x --merge", "gh pr merge feat/x --repo o/x", `cd /w && ${MERGE}`, `${MERGE} && echo ok`, `${MERGE} 2>&1`, `${MERGE}; gh pr merge 72 --repo o/x`, `GH_TOKEN=x ${MERGE}`, "gh pr merge $N --repo o/x", `${MERGE}\ngh pr merge 72 --repo o/x`];
  looked.length = 0;
  check("guard: with a hold, a merge that is not one exact command -> deny, whatever its branch, with no lookup", inexact.every((c) => into("feat/big", c, A)?.decision === "deny") && looked.length === 0, inexact.filter((c) => into("feat/big", c, A)?.decision !== "deny").join(" | "));
  check("guard: ... and the reason names the exact form", /gh pr merge/.test(into("main", inexact[4])?.reason ?? "") && /release 1\.2\.0 of o\/x/.test(into("main", inexact[4]).reason), into("main", inexact[4])?.reason);
  check("guard: every spelling of the repo is the same repo", ["/", ".git", ".git/", ".git//", "//.git"].every((end) => ["o/x", "https://github.com/O/x"].every((repo) => prMerges(`gh pr merge 71 --repo ${repo}${end}`)[0].repo === "o/x")));
  check("guard: a GitHub address as --repo or -R is the same repo", ["o/x", "github.com/o/x", "GitHub.com/O/x", "https://github.com/o/x", "https://www.github.com/o/x.git", "git@github.com:o/x.git", "ssh://git@github.com:22/o/x"].every((v) =>
    [`--repo ${v}`, `--repo=${v}`, `-R ${v}`, `-R${v}`].every((flag) => holdDecision({ tool_name: "Bash", tool_input: { command: `gh pr merge 71 ${flag} --merge` } }, { holdFor, baseOf: () => "" })?.decision === "deny")));
  check("guard: another repo -> allowed", holdDecision({ tool_name: "Bash", tool_input: { command: "gh pr merge 71 --repo o/y" } }, { holdFor }) === null);
  check("guard: no --repo uses the directory's repo", holdDecision({ tool_name: "PowerShell", tool_input: { command: "gh pr merge 71" } }, { holdFor, cwdRepo: () => "o/x", baseOf: () => "" })?.decision === "deny");

  // The other ways to merge. None is one exact command, so none is asked about.
  const others = [
    "gh -R o/x pr merge 71 --merge && echo ok", "gh api -X PUT repos/o/x/pulls/71/merge", "gh api --method=PUT /repos/O/X/pulls/71/merge", "gh api repos/o/x/pulls/71/merge-async -f merge_action=merge_queue", "gh api repos/o/x/merges -f base=stage -f head=feat/x",
    "gh api -X PATCH repos/o/x/git/refs/heads/stage -f sha=abc", "gh api -X PUT 'repos/{owner}/{repo}/pulls/71/merge'", "gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "curl -X PUT -H 'Authorization: x' https://api.github.com/repos/o/x/pulls/71/merge", "curl https://api.github.com/repos/o/x/merges -d '{\"base\":\"stage\"}'", "curl https://api.github.com/graphql -d '{\"query\":\"mutation{enablePullRequestAutoMerge(input:{})}\"}'",
    `node -e "fetch('https://api.github.com/repos/o/x/pulls/71/merge', { method: 'PUT' })"`, 'bash -c "gh pr merge 71 --repo o/x"', 'echo "$(gh pr merge 71 --repo o/x)"', "bash <<'E'\ngh pr merge 71 --repo o/x\nE", "R=o/x; gh pr merge 71 --repo $R", "C='pr merge'; gh $C 71 --repo o/x", "for n in 71 72; do gh api -X PUT repos/o/x/pulls/$n/merge; done",
  ];
  const passed = others.filter((c) => into("feat/big", c, A)?.decision !== "deny");
  check("guard: with a hold, a merge by another option order, GitHub's API or a command inside a command -> deny", passed.length === 0, passed.join(" | "));
  const optionFirst = ["gh -R o/x pr merge 71 --merge", "gh pr -R o/x merge 71"].map((c) => [into("stage", c)?.decision, into("main", c)?.decision, into("feat/big", c)?.decision].join());
  check("guard: with a hold, an option before the words changes nothing", optionFirst.every((d) => d === "deny,ask,"), optionFirst.join(" | "));
  const noMerge = [
    "gh api repos/o/x/pulls/71/merge", "gh api repos/o/x/pulls/71", "gh api -X GET repos/o/x/pulls/71/merge", "gh api repos/o/x/git/refs/heads/stage", "gh api -X PUT repos/o/y/pulls/71/merge", "curl https://api.github.com/repos/o/x/pulls/71/merge", "gh -R o/x pr view 71", "gh api graphql -f query='{ viewer { login } }'",
    "gh pr create --repo o/x --title x --body 'then gh pr merge 71 --repo o/x'", "cat > notes.md <<'E'\ngh pr merge 71 --repo o/x\nE", "git merge origin/stage", "gh api -X PATCH repos/o/x/git/refs/heads/feat/x -f sha=abc",
  ].filter((c) => into("stage", c) !== null);
  check("guard: ... and a read, another repo or a text about a merge is allowed", noMerge.length === 0, noMerge.join(" | "));
  const byTool = (base, tool_input, tool_name = "mcp__t3-code__pull_request_merge") => holdDecision({ tool_name, session_id: A, cwd: work, tool_input }, { holdFor, cwdRepo: () => "o/x", baseOf: () => base })?.decision ?? "pass";
  const T3_MERGE = { repository: "o/x", number: 71, expectedHeadSha: "a" };
  const GITHUB = "mcp__github__merge_pull_request";
  const tools = [
    byTool("main", T3_MERGE), byTool("stage", T3_MERGE), byTool("", T3_MERGE), byTool("feat/big", { expectedHeadSha: "a" }), byTool("feat/big", { ...T3_MERGE, auto: true }), byTool("feat/big", { ...T3_MERGE, stack: true }), byTool("stage", { owner: "O", repo: "x", pullNumber: 71 }, GITHUB), byTool("stage", { url: "https://github.com/o/x/pull/71" }, GITHUB), byTool("feat/big", T3_MERGE, "mcp__github__enable_pr_auto_merge"),
    byTool("feat/big", T3_MERGE), byTool("stage", { ...T3_MERGE, repository: "o/y" }), byTool("stage", T3_MERGE, "mcp__t3-code__pull_request_read"),
  ];
  check("guard: with a hold, a tool that merges -> deny, unless it is one pull request into another branch now", tools.join() === [...Array(9).fill("deny"), ...Array(3).fill("pass")].join(), tools.join());


  let g = run(GUARD, [], { tool_name: "Bash", cwd: work, tool_input: { command: "gh pr merge 71 --repo o/x --merge" } });
  check("guard hook: without a hold, gh pr merge is allowed (no output)", g === null, JSON.stringify(g));
  appendNotice(st, { kind: "release.hold", repo: "o/x", text: "Core release 1.2.0 of o/x is being prepared by session aaaaaaaa. Do not merge PRs into stage until it is merged and finished.", session: A, data: { version: "1.2.0" } });
  // Not one exact command, so the hook answers without asking gh.
  g = run(GUARD, [], { tool_name: "Bash", cwd: work, tool_input: { command: "gh pr merge 71 --repo o/x --merge && echo ok" } });
  check("guard hook: with a hold, gh pr merge into the held repo -> deny", g?.hookSpecificOutput?.permissionDecision === "deny" && /Dodd release hold/.test(g.hookSpecificOutput.permissionDecisionReason), JSON.stringify(g));
  g = run(GUARD, [], { tool_name: "Bash", cwd: work, tool_input: { command: "gh pr merge 71" } });
  check("guard hook: gh pr merge with no --repo in a checkout of the held repo -> deny", g?.hookSpecificOutput?.permissionDecision === "deny", JSON.stringify(g));
  g = run(GUARD, [], { tool_name: "Bash", cwd: work, tool_input: { command: "gh pr merge 71 --repo o/y" } });
  check("guard hook: another repo -> allowed", g === null, JSON.stringify(g));
  // A tool that merges, through each hook as its harness runs it. No number is given, so nothing is looked up.
  {
    const tool_name = "mcp__t3-code__pull_request_merge";
    const tool_input = { repository: "o/x", expectedHeadSha: "a" };
    const mcp = { session_id: B, cwd: work, hook_event_name: "PreToolUse", tool_name, tool_input };
    for (const [name, script, args, payload] of [
      ["Claude Code", HOOK, ["tool"], mcp],
      ["Codex", path.join(HERE, "codex-hook.mjs"), ["tool", "--ws", ws], mcp],
      ["Antigravity", path.join(HERE, "agy-hook.mjs"), ["pre-tool-use", "--ws", ws], { conversationId: B, cwd: work, toolCall: { id: "tc-1", name: "call_mcp_tool", args: { ServerName: "t3-code", ToolName: "pull_request_merge", Arguments: tool_input } } }],
    ]) {
      const said = JSON.stringify(run(script, args, payload));
      check(`guard hook: with a hold, a tool that merges is denied in ${name}`, /"deny"/.test(said) && /Dodd release hold/.test(said), said);
    }
  }

  const C = "cccccccc-3333-4333-8333-333333333333";
  ctx = ctxOf(run(HOOK, ["session-start"], { session_id: C, cwd: work, source: "startup" }));
  check("a session starting during a hold is told about it", ctx.startsWith(NOTICE_HEADER) && /being prepared/.test(ctx), ctx);
  ctx = ctxOf(run(HOOK, ["prompt"], { session_id: B, cwd: other, prompt: "x" }));
  check("the hold is not shown to a session on another repo", !/being prepared/.test(ctx), ctx);
  // ---------------------------------------------------------------- the guard's answers in a checkout, by its origin
  {
    const secret = "pw-selftest-1";
    const homePath = ["C:", "Users", "alice", "notes.txt"].join("\\"); // built here, so the repo's own leak scan does not flag this file
    const dir = path.join(tmp, "by-origin");
    git(tmp, "init", "-q", "-b", "feat/y", dir);
    git(dir, "remote", "add", "origin", "https://github.com/o/x");
    const shell = (command) => ({ session_id: B, cwd: dir, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
    const agy = (command, cwd = dir, Cwd) => ({ conversationId: B, cwd, toolCall: { id: "tc-1", name: "run_command", args: { CommandLine: command, ...(Cwd ? { Cwd } : {}) } } });
    const [commit, prText, merge] = [`git commit -m "see ${homePath}"`, `gh pr create --title t --body "see ${homePath}"`, "gh pr merge 71 --merge"];
    const cases = [[GUARD, [], shell, [commit, prText, merge]], [path.join(HERE, "codex-hook.mjs"), ["tool", "--ws", ws], shell, [commit, prText, merge]], [path.join(HERE, "agy-hook.mjs"), ["pre-tool-use", "--ws", ws], agy, [commit, prText, merge]]];
    const answers = (origin) => {
      git(dir, "remote", "set-url", "origin", origin);
      return cases.flatMap(([script, args, payload, commands]) => commands.map((command) => {
        const r = spawnSync(process.execPath, [script, ...args], { input: JSON.stringify(payload(command)), encoding: "utf8", env: { ...baseEnv(), DODD_OUTWARD_REPOS: "o/x" }, timeout: 30_000 });
        return { stops: /outward-text guard|Dodd release hold/.test(r.stdout), text: `${path.basename(script)} ${command.slice(0, 12)}: ${r.stdout}${r.stderr}` };
      }));
    };
    const named = ["https://github.com/o/x", "work-github.com:o/x.git", "ssh://work-github.com/o/x", `https::https://user:${secret}${"@"}github.com/o/x`, `https://user:${secret}${"@"}example.org/https://github.com/o/x`, `https://user:${secret}${"@"}example.org/github.com/o/x.git`];
    const silent = ["https://gitlab.com/o/x", "https://notgithub.com/o/x", "/srv/github.com/o/x", "C:/src/github.com/o/x", "file:///srv/github.com/o/x"];
    const seen = [];
    for (const [i, origin] of named.entries()) {
      const all = answers(origin);
      seen.push(...all);
      check(`origin ${i + 1} of ${named.length} that reaches the repo: each block comes in each hook`, all.length === 9 && all.every((r) => r.stops), all.filter((r) => !r.stops).map((r) => r.text).join(" | "));
    }
    {
      // A command in Antigravity names its folder: the text goes to the repo of that folder, not to the session's.
      const elsewhere = path.join(tmp, "by-origin-other");
      git(tmp, "init", "-q", "-b", "feat/y", elsewhere);
      git(elsewhere, "remote", "add", "origin", "https://github.com/o/private");
      git(dir, "remote", "set-url", "origin", "https://github.com/o/x");
      const said = (cwd, Cwd, more = {}) => spawnSync(process.execPath, [path.join(HERE, "agy-hook.mjs"), "pre-tool-use", "--ws", ws], { input: JSON.stringify(agy(commit, cwd, Cwd)), encoding: "utf8", env: { ...baseEnv(), DODD_OUTWARD_REPOS: "o/x", ...more }, timeout: 30_000 }).stdout;
      const [into, away, off] = [said(elsewhere, dir), said(dir, elsewhere), said(dir, dir, { DODD_OUTWARD_GUARD: "0" })];
      check("Antigravity: a text is checked for the repo of the command's own folder, and not with DODD_OUTWARD_GUARD=0", /"deny"/.test(into) && /outward-text guard/.test(into) && !/deny/.test(away) && !/deny/.test(off), [into, away, off].join(" | "));
    }
    for (const [i, origin] of silent.entries()) {
      const all = answers(origin);
      check(`origin ${i + 1} of ${silent.length} on another host or in a local folder: no block`, all.every((r) => !r.stops), all.filter((r) => r.stops).map((r) => r.text).join(" | "));
    }
    git(dir, "remote", "set-url", "origin", named[3]);
    touchPresence(st, { session: "dddddddd-5555-4555-8555-555555555555", event: "prompt", cwd: dir });
    const stored = fs.readdirSync(st, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf8")).join("\n");
    check("a password in the origin's address is in no answer and in no file the hooks and presence write", stored.includes("dddddddd-5555") && !stored.includes(secret) && seen.every((r) => !r.text.includes(secret)));
  }
  appendNotice(st, { kind: "release.done", repo: "o/x", text: "Core 1.2.0 of o/x is released; merges into stage are open again.", data: { version: "1.2.0" } });
  g = run(GUARD, [], { tool_name: "Bash", cwd: work, tool_input: { command: "gh pr merge 71 --repo o/x" } });
  check("guard hook: after release.done, merges are allowed again", g === null, JSON.stringify(g));
  touchPresence(st, { session: A, event: "stop" }); // keep the fixture tidy
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${pass}/${total} notices checks passed`);
process.exit(pass === total ? 0 : 1);
