// Claude Code hook (PreToolUse, Bash and PowerShell): deny mutating git commands
// (switch, checkout, merge, rebase, reset, commit, push, pull, cherry-pick, revert,
// stash, clean, tag, am, apply, restore, and branch create/delete/rename) when they
// would run inside a protected checkout or a repo's base clone. The reason it gives
// points at a worktree: `wt create`, or `git worktree add` plus absolute `git -C`.
//
// It follows `cd`, `pushd`, `Set-Location`, `git -C`, `--work-tree` / `--git-dir`,
// quoted paths, either slash and git-bash /c/... paths, starting from the hook's `cwd`.
// A `cd` to a folder that does not exist, followed by `;` or a newline, leaves the
// directory where it was (the incident this guard is for).
//
// Protected: <DODD_HOME>/profiles/*.yaml (`protected` and `base`), the prod core and
// pack checkouts beside the workspace, and DODD_PROTECTED_PATHS (semicolon-separated).
// The workspace itself is never protected. Logic and details: git-guard-lib.mjs.
//
// Protected branches, from any checkout (worktrees too): a `git push` that would
// update main of dodd-zone/dodd (`main`, `HEAD:main`, `x:refs/heads/main`, `:main`,
// --all, --mirror, or a bare push from main) is denied; pushing a tag is not.
// Profiles add more with `protectedBranches` (and the repo's `remote`), and so does
// DODD_PROTECTED_BRANCHES ("owner/name:branch;..."). The remote's URL comes from
// git (`remote get-url --push`, so insteadOf aliases resolve). Scripts that run git
// themselves are not seen: release.mjs --finish, which pushes only the tag and
// stage, is the one path by which a release reaches main (docs/shipping.md).
//
// Release hold (decision C-N3): while a release.hold notice is in force for a repo
// (<workspace>/.dodd/notices, no release.done after it), a `gh pr merge` into stage of
// that repo is denied, also through GitHub's API or an MCP tool: it would add unreviewed commits to the open release PR. The user
// is asked for a merge into main and for the release session's own merge into stage;
// a merge into another branch goes through (holdDecision).
//
// Outward text: before `gh pr|issue create/edit/comment`, `gh pr review|merge`,
// `gh release create/edit`, `gh api` with -f/-F fields or --input, and `git commit
// -m/-F`, the text (inline or the named file) is leak-scanned when its repo is
// dodd-zone/dodd (or in DODD_OUTWARD_REPOS): local paths, this machine's name, token
// shapes and the private denylist (ops/scripts/lib/leak-rules.mjs, scanOutward).
// A finding denies the call. Heredoc and stdin bodies are not seen.
//   DODD_OUTWARD_GUARD=0   turn only this check off
//
// Fail open, always: a parse error, bad input or a missing workspace allows the call
// (and notes it on stderr). Never touches commands without "git", "gh" or "merge" in them.
//   DODD_GIT_GUARD=0   turn the guard off (set it in Claude Code settings `env`)

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readStdin } from "./hook-input.mjs";
import { decide, holdDecision, outwardDecision, repoOfOrigin } from "./git-guard-lib.mjs";
import { activeHold } from "../../../packages/core-lib/src/notices.mjs";
import { gitInfo } from "../../../packages/core-lib/src/presence.mjs";
import { isMainModule } from "../../../packages/core-lib/src/is-main.mjs";
import { stateDirOf } from "../../../packages/lessons/src/names.mjs";

/** The core checkout this plugin runs from: where the leak scan looks for the denylist. */
const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

// Keep the scanner off the hot path. Only outwardDecision knows which text needs scanning.
const require = createRequire(import.meta.url);
// require() of an ES module needs Node 22.12+ (the repo requires 24+). If the scanner cannot
// load, the outward text is unchecked, so fail closed: a finding makes the guard deny.
function scan(text) {
  let rules;
  try {
    rules = require("../../../ops/scripts/lib/leak-rules.mjs");
  } catch (e) {
    return [{ line: 0, rule: "scanner-unavailable", shown: `the leak scanner could not load (${e.code ?? e.message})` }];
  }
  return rules.scanOutward(text, CORE);
}

// The standalone hook historically filters the original stdin, before JSON decoding.
export function needsGitGuard(raw) {
  return process.env.DODD_GIT_GUARD !== "0" && /git|\bgh\b|merge/i.test(raw);
}

/** The workspace: DODD_HOME when it has content/, else the nearest folder above cwd with dodd.config.yaml and content/. */
function workspace(cwd, env) {
  const isDir = (p) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  };
  const homeVar = env.DODD_HOME;
  if (homeVar && isDir(path.join(homeVar, "content"))) return path.resolve(homeVar);
  let dir = cwd ? path.resolve(cwd) : null;
  while (dir) {
    if (fs.existsSync(path.join(dir, "dodd.config.yaml")) && isDir(path.join(dir, "content"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

/** A longer command isn't read in time: its text decides. */
const READ_MAX = 300_000;
const CHANGES_RE = /\bgit(?:\.exe)?\b[^\n]{0,300}?\b(?:push|commit|merge|rebase|reset|checkout|switch|restore|clean|stash|pull|cherry-pick|revert|am|apply|branch|tag|worktree|rm|mv|add|update-ref|config|remote|submodule|filter-branch|gc)\b|\bgh(?:\.exe)?\b[^\n]{0,300}?\b(?:create|edit|comment|merge|review|api|upload|delete|close|reopen|ready)\b|api\.github\.com/i;

/**
 * Evaluate the git guard (protected checkouts/branches, release hold, outward text)
 * for one PreToolUse payload. Returns { decision: "deny"|"ask", reason } or null.
 * Both entry points use needsGitGuard on stdin before calling this.
 */
export function evaluateGitGuard(input) {
  let verdict = null;
  const command = /^(?:Bash|PowerShell)$/.test(String(input?.tool_name)) ? input.tool_input?.command : "";
  if (typeof command === "string" && command.length > READ_MAX) {
    return !CHANGES_RE.test(command) ? null : { decision: "deny", reason: "Dodd git guard: this command is too long to be checked in time, and it names git or gh with something that changes a repository. Write long texts with a file tool and run that command by itself." };
  }
  try {
    const cwd = input.cwd || process.cwd();
    const home = workspace(cwd, process.env);
    verdict = decide(input, { home });
    // A gh pr merge on a repo with a release hold in force (C-N3).
    if (!verdict && home) {
      const stateDir = stateDirOf(home);
      verdict = holdDecision(input, { holdFor: (repo) => activeHold(stateDir, repo), cwdRepo: () => gitInfo(cwd, repoOfOrigin).repo });
    }
    // No outward text (PR, issue, release, commit message) to dodd-zone/dodd that
    // carries a local path, this machine's name or an org term. Its own fail-open.
    if (!verdict && process.env.DODD_OUTWARD_GUARD !== "0") {
      try {
        verdict = outwardDecision(input, { scan, repoOf: (dir) => gitInfo(dir, repoOfOrigin).repo });
      } catch (e) {
        process.stderr.write(`dodd git-guard: outward-text check skipped (${e.message})\n`);
      }
    }
  } catch (e) {
    process.stderr.write(`dodd git-guard: could not parse the command, allowed (${e.message})\n`);
    return null;
  }
  if (!verdict) return null;
  return { decision: verdict.decision === "ask" ? "ask" : "deny", reason: verdict.reason };
}

export async function runStandalone() {
  if (process.env.DODD_GIT_GUARD === "0") return;
  const raw = await readStdin();
  // Fast path: nothing to look at without "git" (or a gh call) in the payload.
  if (!needsGitGuard(raw)) return;
  let input;
  try {
    input = JSON.parse(raw || "{}");
  } catch (e) {
    process.stderr.write(`dodd git-guard: unreadable hook input, allowed (${e.message})\n`);
    return;
  }
  const verdict = evaluateGitGuard(input);
  if (!verdict) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: verdict.decision,
        permissionDecisionReason: verdict.reason,
      },
    }),
  );
}

// No process.exit(): it can cut off piped stdout.
if (isMainModule(import.meta.url)) {
  runStandalone()
    .catch((e) => process.stderr.write(`dodd git-guard: ${e?.message ?? e}, allowed\n`))
    .finally(() => (process.exitCode = 0));
}
