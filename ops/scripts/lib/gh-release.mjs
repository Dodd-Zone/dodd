// The GitHub side of release.mjs: which gh account it runs as, and the GitHub
// release it makes for a pushed tag. docs/shipping.md, "Releasing", has the rules.
//
// Account, in this order (the first that applies wins):
//   1. --gh-user <login>: that account's token, whatever the environment says.
//   2. DODD_GH_ACCOUNTS (docs/configuration.md) mapping the origin's owner to a login.
//   3. GH_TOKEN already in the environment.
//   4. gh's active account.
// 1 and 2 fail closed: when `gh auth token --user <login>` gives no token the
// release stops before it changes anything, never falling back to the active
// account. The token is passed in the environment and never printed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseGhAccounts } from '../../../packages/core-lib/src/gh-accounts.mjs';
import { runGh } from './gh.mjs';

/** The login release.mjs must run gh as, and why: { user, source } or { user: null, source }. */
export function releaseGhAccount({ flagUser, repo, env = process.env }) {
  const flag = String(flagUser ?? '').trim();
  if (flag) return { user: flag, source: '--gh-user' };
  const owner = String(repo ?? '').split('/')[0].toLowerCase();
  const mapped = owner ? parseGhAccounts(env.DODD_GH_ACCOUNTS).get(owner) : undefined;
  if (mapped && !env.GH_TOKEN) return { user: mapped, source: `DODD_GH_ACCOUNTS (${owner}=${mapped})` };
  if (env.GH_TOKEN) return { user: null, source: 'GH_TOKEN from the environment' };
  return { user: null, source: "gh's active account" };
}

/**
 * The environment every gh call of the release runs with. For a named user:
 * env plus that user's GH_TOKEN (GITHUB_TOKEN dropped), or an Error naming the
 * user, never the token. `run` is runGh (tests pass a stub through DODD_GH_BIN).
 */
export function releaseGhEnv(user, env = process.env, run = runGh) {
  if (!user) return env;
  const clean = { ...env };
  delete clean.GH_TOKEN;
  delete clean.GITHUB_TOKEN;
  delete clean.DODD_GH_ACCOUNTS; // the lookup itself must not be re-routed
  const r = run(['auth', 'token', '--user', user], { env: clean });
  const token = r.status === 0 ? r.stdout.trim() : '';
  if (!token || /\s/.test(token)) {
    throw new Error(`gh has no token for the account '${user}' on this machine (gh auth token --user ${user} failed). ` +
      'Sign it in with `gh auth login` (check with `gh auth status`), or pass another --gh-user. Nothing was changed.');
  }
  return { ...clean, GH_TOKEN: token };
}

/** The gh arguments that create (or, when it exists, edit) the release for v<version>. */
export function ghReleaseArgs({ action, repo, version, title, notesFile }) {
  const tag = `v${version}`;
  return action === 'edit'
    ? ['release', 'edit', tag, '--repo', repo, '--verify-tag', '--title', title, '--notes-file', notesFile, '--latest']
    : ['release', 'create', tag, '--repo', repo, '--verify-tag', '--title', title, '--notes-file', notesFile, '--latest'];
}

// Double quotes keep a Windows path's backslashes as they are (bash and PowerShell).
const quote = (a) => (/^[\w./:@=-]+$/.test(a) ? a : `"${String(a).replace(/(["$`])/g, '\\$1')}"`);

/** The command to rerun by hand, with the token as a lookup, never its value. */
export function rerunCommand(args, user) {
  return `${user ? `GH_TOKEN=$(gh auth token --user ${user}) ` : ''}gh ${args.map(quote).join(' ')}`;
}

/**
 * Make the GitHub release for an already pushed tag. Creates it, or edits it when
 * it exists (a rerun is safe). The notes go through a temp file, removed on
 * success and kept on failure so the printed command still works.
 * dryRun: no gh call, only the plan.
 * Returns { ok, action, args, command, notesFile, error }.
 */
export function publishGithubRelease({ repo, version, title, notes, user = null, env = process.env, dryRun = false, run = runGh }) {
  if (dryRun) {
    const args = ghReleaseArgs({ action: 'create', repo, version, title, notesFile: '<the release notes>' });
    return { ok: true, action: 'plan', args, command: rerunCommand(args, user), notesFile: null, error: null };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-release-notes-'));
  const notesFile = path.join(dir, `v${version}.md`);
  fs.writeFileSync(notesFile, `${String(notes ?? '').trim()}\n`);
  const done = (res) => {
    if (res.ok) fs.rmSync(dir, { recursive: true, force: true });
    return { ...res, notesFile: res.ok ? null : notesFile };
  };
  const view = run(['release', 'view', `v${version}`, '--repo', repo, '--json', 'tagName'], { env });
  let action;
  if (view.status === 0) action = 'edit';
  else if (/release not found/i.test(view.stderr)) action = 'create';
  else {
    const args = ghReleaseArgs({ action: 'create', repo, version, title, notesFile });
    return done({ ok: false, action: 'view', args, command: rerunCommand(args, user), error: firstLine(view.stderr) || `gh exited ${view.status}` });
  }
  const args = ghReleaseArgs({ action, repo, version, title, notesFile });
  const r = run(args, { env });
  if (r.status === 0) return done({ ok: true, action, args, command: rerunCommand(args, user), error: null });
  return done({ ok: false, action, args, command: rerunCommand(args, user), error: firstLine(r.stderr) || `gh exited ${r.status}` });
}

function firstLine(s) {
  return String(s ?? '').trim().split('\n')[0];
}
