// Which GitHub account a gh command runs as, and the owner/name of a git remote.
// Plain JavaScript so ops scripts (node) and the TS services (tsx) share it.
//
// DODD_GH_ACCOUNTS maps repo owners to gh accounts, for a machine signed in to
// gh with more than one account (a personal one beside a work one):
//   DODD_GH_ACCOUNTS="Dodd-Zone=me-personal another-owner=me-personal"
// A gh command whose --repo / -R / repos/<owner>/ / orgs/<owner> names a mapped
// owner runs with that account's token (gh auth token --user <account>). Every
// other command, and every command when the variable is unset, runs as gh's
// active account, exactly as before. An explicit GH_TOKEN always wins.
import { spawnSync } from "node:child_process";
import { withoutMcpBridgeCredentials } from "./mcp-bridge-env.mjs";

/** "owner=account" pairs separated by spaces, commas or semicolons, to a Map (owners lower-cased). */
export function parseGhAccounts(value) {
  const map = new Map();
  for (const pair of String(value ?? "").split(/[\s,;]+/)) {
    const [owner, account] = pair.split("=");
    if (owner && account) map.set(owner.toLowerCase(), account);
  }
  return map;
}

/** The repo owner a gh command targets, or null: --repo/-R first, then an API path. */
export function ghTargetOwner(args) {
  const list = (args ?? []).map(String);
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if ((a === "--repo" || a === "-R") && list[i + 1]) return list[i + 1].replace(/^https:\/\/github\.com\//, "").split("/")[0].toLowerCase() || null;
    if (a.startsWith("--repo=")) return a.slice(7).replace(/^https:\/\/github\.com\//, "").split("/")[0].toLowerCase() || null;
  }
  for (const a of list) {
    const m = /^\/?(?:repos|orgs)\/([^/?\s]+)/.exec(a);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

const tokens = new Map();

/**
 * The environment to run `gh <args>` with: env itself, or env plus GH_TOKEN for
 * the account DODD_GH_ACCOUNTS maps the target owner to. `runToken(account)`
 * returns that account's token (tests pass a fake); by default `gh auth token --user`.
 */
export function ghEnvFor(args, env = process.env, runToken = defaultToken) {
  if (env.GH_TOKEN) return env;
  const account = parseGhAccounts(env.DODD_GH_ACCOUNTS).get(ghTargetOwner(args) ?? "");
  if (!account) return env;
  if (!tokens.has(account)) tokens.set(account, runToken(account) || "");
  const token = tokens.get(account);
  return token ? { ...env, GH_TOKEN: token } : env;
}

function defaultToken(account) {
  const fake = process.env.DODD_GH_BIN;
  const r = fake
    ? spawnSync(process.execPath, [fake, "auth", "token", "--user", account], { encoding: "utf8", windowsHide: true })
    : spawnSync("gh", ["auth", "token", "--user", account], { encoding: "utf8", windowsHide: true });
  return r.status === 0 ? String(r.stdout).trim() : "";
}

// ------------------------------------------------------------ pinned accounts
//
// A caller can be pinned to one gh account (the Proposals page: see below). Unlike
// DODD_GH_ACCOUNTS it fails closed: when the account's token cannot be had, the
// call is refused rather than made as gh's active account, and it overrides an
// ambient GH_TOKEN (which may be another account's).

const userTokens = new Map();

const DEFAULT_LABEL = { who: "this call", setting: "its gh account setting" };

/**
 * env plus GH_TOKEN for `user` (gh auth token --user). Throws, naming the user
 * and `gh auth login`, when there is no token; the token itself never appears in
 * the message. Only a found token is cached, so a later login takes effect
 * without a restart. `label` names the caller and its setting in that message
 * (default: a generic one).
 */
export function ghEnvAsUser(user, env = process.env, runToken = lookupToken, label = DEFAULT_LABEL) {
  const name = String(user ?? "").trim();
  const who = label?.who || DEFAULT_LABEL.who;
  const setting = label?.setting || DEFAULT_LABEL.setting;
  if (!name) throw new Error(`no gh account named for ${who}`);
  let token = userTokens.get(name);
  if (!token) {
    let found = "";
    try {
      found = String(runToken(name) ?? "").trim();
    } catch {
      found = "";
    }
    if (!found || /\s/.test(found)) {
      throw new Error(
        `${who} runs as the gh account '${name}' (${setting}), but gh has no token for it on this machine. ` +
          "Sign it in with `gh auth login` (check with `gh auth status`), or clear the setting. Nothing was sent as another account.",
      );
    }
    token = found;
    userTokens.set(name, token);
  }
  const out = { ...env, GH_TOKEN: token };
  delete out.GITHUB_TOKEN;
  return out;
}

// ------------------------------------------------------------ the Proposals page's account
//
// The Proposals page (and `proposals.mjs issue`) opens issues in the core repo.
// It runs as modules.dodd-improve.config.ghUser, else the account
// DODD_GH_ACCOUNTS maps the repo owner to. Whichever names it,
// the account is strict: no token is an error, never a
// silent call as gh's active account. Only when nothing names an account does
// gh run as its active account (or an explicit GH_TOKEN).

export const PROPOSALS_LABEL = {
  who: "Proposals",
  setting: "modules.dodd-improve.config.ghUser, else DODD_GH_ACCOUNTS",
};

/** The gh account proposals are opened as (from the workspace config), or null when none is pinned. */
export function proposalsGhUser(workspaceConfig, env = process.env) {
  const own = workspaceConfig?.modules?.["dodd-improve"]?.config?.ghUser;
  return typeof own === "string" && own.trim() ? own.trim() : null;
}

/**
 * The environment to run `gh <args>` with for a caller that must not fall back:
 * `user` when given, else the DODD_GH_ACCOUNTS account for the target owner,
 * through ghEnvAsUser (throws when gh has no token for it). With neither, env
 * unchanged: gh's active account, or an explicit GH_TOKEN.
 */
export function ghEnvStrict(args, { user = null, env = process.env, runToken = lookupToken, label = PROPOSALS_LABEL } = {}) {
  const pinned = String(user ?? "").trim();
  const name = pinned || (env.GH_TOKEN ? "" : parseGhAccounts(env.DODD_GH_ACCOUNTS).get(ghTargetOwner(args) ?? "") || "");
  return name ? ghEnvAsUser(name, env, runToken, label) : env;
}

/** gh auth token --user <user>, with any ambient token removed so gh reads its own store. */
function lookupToken(user) {
  const env = withoutMcpBridgeCredentials(process.env);
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const fake = env.DODD_GH_BIN;
  const r = fake
    ? spawnSync(process.execPath, [fake, "auth", "token", "--user", user], { encoding: "utf8", windowsHide: true, env })
    : spawnSync("gh", ["auth", "token", "--user", user], { encoding: "utf8", windowsHide: true, env });
  return r.status === 0 ? String(r.stdout).trim() : "";
}

/**
 * owner/name from a git remote URL, or null. Takes https and ssh forms, and an
 * ssh host alias (git@github-work:owner/name.git), which a url.<x>.insteadOf
 * rewrite makes `git remote get-url` return.
 */
export function repoFromRemoteUrl(url) {
  const s = String(url ?? "").trim();
  const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(s) ?? /^(?:ssh:\/\/)?[\w.-]+@[\w.-]+[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(s);
  return m ? m[1] : null;
}

/** Forget cached tokens (tests). */
export function resetGhTokens() {
  tokens.clear();
  userTokens.clear();
}
