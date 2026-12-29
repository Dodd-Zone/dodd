// gh for the ideas on Review (lib/data/proposals.ts), kept free of "server-only"
// so its self-test runs under plain tsx (scripts/proposals-gh.selftest.ts).
//
// Issues go to the core repo, which on a two-account machine belongs to the
// personal account. The dashboard runs gh as modules.dodd-improve.config.ghUser,
// else the account DODD_GH_ACCOUNTS maps the owner
// to, and fails closed: when gh has no token for that account the call is
// refused with a message naming it, never made as gh's active (work) account.
// docs/shipping.md, "Ideas from sessions".

import { spawnSync } from "@dodd/core-lib/child-process";
import { ghEnvStrict, proposalsGhUser } from "@dodd/core-lib/gh-accounts";
import { ghStart } from "@dodd/core-lib/program-paths";

export interface ProposalsGhResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface ProposalsGhOptions {
  /** The parsed workspace config (dodd.config.yaml), for the account settings. */
  config?: Record<string, unknown> | null;
  env?: NodeJS.ProcessEnv;
  /** Token lookup for an account (tests); by default gh auth token --user. */
  runToken?: (user: string) => string;
}

/**
 * Run `gh <args>` (or the Node script DODD_GH_BIN names, for tests) as the
 * Proposals account. A missing token comes back as status 1 with the reason in
 * stderr and gh is not run at all.
 */
export function runProposalsGh(args: string[], opts: ProposalsGhOptions = {}): ProposalsGhResult {
  const base = { ...(opts.env ?? process.env) };
  let env: NodeJS.ProcessEnv;
  try {
    const user = proposalsGhUser(opts.config as Parameters<typeof proposalsGhUser>[0], base);
    env = ghEnvStrict(args, { user, env: base, ...(opts.runToken ? { runToken: opts.runToken } : {}) });
  } catch (e) {
    return { status: 1, stdout: "", stderr: (e as Error).message };
  }
  const fake = base.DODD_GH_BIN;
  const gh = ghStart(env);
  const r = fake
    ? spawnSync(process.execPath, [fake, ...args], { encoding: "utf8", windowsHide: true, env })
    : spawnSync(gh.command, args, { encoding: "utf8", windowsHide: true, env, cwd: gh.cwd });
  if (r.error) return { status: null, stdout: "", stderr: r.error.message };
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}
