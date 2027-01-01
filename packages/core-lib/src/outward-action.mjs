// Run an outward action (one that changes something outside Dodd) only after its target is
// checked again, immediately before it executes.
//
// The owner approves an action against what Dodd showed: an account and a repository. Between
// that approval and the send, the active gh account can change (`gh auth switch`), a token can
// be replaced, an owner-to-account mapping can be edited, or the repository can be renamed or
// transferred. So the caller reads the account and repository that WOULD be used right now and
// the action runs only when they equal what was approved (checkOutwardTarget, fail closed).
//
// Two pieces:
//   runOutwardAction   resolve once, check, then execute once with the verified target;
//   ghActingTarget     the gh environment an action will run with, and a resolver that reads
//                      the account and repository through that same environment.
//
// Nothing here sends anything or prints a token. Selftest: node packages/core-lib/src/outward-action.selftest.mjs

import { spawnSync } from "./child-process.mjs";
import { ghEnvFor } from "./gh-accounts.mjs";
import { checkOutwardTarget } from "./inbound-contract.mjs";
import { withoutMcpBridgeCredentials } from "./mcp-bridge-env.mjs";
import { ghStart } from "./program-paths.mjs";

const GH_TIMEOUT_MS = 15_000;
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,99}$/;
const FULL_NAME = /^([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/;

/**
 * Check an action's target, then run it. `declared` is `{ owner, repo, account }` as the owner
 * approved it. `resolve()` returns the same shape for what would be used now; it is called once,
 * and `execute(current)` right after it, only when the check passes. `execute` must act on the
 * `current` it receives (the canonical owner and repository), not on the declared names.
 * A resolver that throws counts as unreadable. Returns `{ ran: false, refusal }` or `{ ran: true, result }`.
 */
export async function runOutwardAction({ declared, resolve, execute }) {
  let current = null;
  try {
    current = await resolve();
  } catch {
    current = null;
  }
  const refusal = checkOutwardTarget(declared, current);
  if (!refusal.ok) return { ran: false, refusal };
  return { ran: true, result: await execute(current) };
}

function runGh(args, env) {
  const fake = env.DODD_GH_BIN;
  const opts = { encoding: "utf8", windowsHide: true, env, timeout: GH_TIMEOUT_MS };
  const gh = ghStart(env);
  const r = fake ? spawnSync(process.execPath, [fake, ...args], opts) : spawnSync(gh.command, args, { ...opts, cwd: gh.cwd });
  return r.error || r.status !== 0 ? null : String(r.stdout ?? "").trim();
}

/**
 * The environment a GitHub action will run with, and a resolver that reads the acting account
 * and the repository through that same environment. The environment follows DODD_GH_ACCOUNTS
 * (the account mapped to the repository owner, else gh's active account), exactly as the action
 * would run; the resolver does not pin the declared account, so a change since approval shows
 * as a mismatch instead of being overridden. `run(args, env)` returns stdout, or null on failure
 * (default: gh, or the Node script DODD_GH_BIN names, for tests).
 */
export function ghActingTarget({ owner, repo, env = process.env, run = runGh, runToken }) {
  const base = withoutMcpBridgeCredentials(env);
  const acting = ghEnvFor(["--repo", `${owner}/${repo}`], base, runToken);
  return {
    env: acting,
    resolve() {
      const login = run(["api", "user", "--jq", ".login"], acting);
      const full = run(["api", `repos/${owner}/${repo}`, "--jq", ".full_name"], acting);
      const named = typeof full === "string" ? FULL_NAME.exec(full) : null;
      return {
        account: typeof login === "string" && LOGIN.test(login) ? login : undefined,
        owner: named?.[1],
        repo: named?.[2],
      };
    },
  };
}
