// The agent-integration fixture (package B): everything the sync and setup paths have to
// leave alone, built from nothing in a disposable folder.
//
//   const fx = buildAgentIntegrationFixture(dir);
//
// - two Codex homes (`one`, `two`) that each already hold a config.toml with the user's own
//   tables and a hooks.json with a third-party hook, and a skipped home (`skipped`): a home
//   that is never targeted, plus a codex that is not installed (`missingCodex`);
// - a Claude Code config dir (`claude`, with its .claude.json `claudeJson`) and an Antigravity
//   home (`agy`) that hold the user's own settings, hooks, enabled plugins, MCP server, skill and
//   another plugin;
// - a workspace and a core folder with the files the Codex sync reads;
// - two real Git repositories: `managed`, whose `core.hooksPath` is owned by a hook manager
//   (a husky-style folder whose pre-commit script leaves a mark), and `plain`, which has none.
//
// Nothing here is copied from a real machine. The same builder is meant for the agent-integration
// pack's own tests, so it depends on nothing but Node and git.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

/** The user's own Codex config: tables Dodd must keep byte for byte (synthetic). */
export const CUSTOM_CONFIG = [
  'model = "gpt-x"',
  '',
  '[mcp_servers.alpha]',
  'command = "npx"',
  'args = ["-y", "alpha-mcp"]',
  '',
  '[projects.\'/work/one\']',
  'trust_level = "trusted"',
  '',
].join('\n');

/** A third-party hook (a manager of the user's own), as a hooks.json group. */
export const CUSTOM_HOOKS = {
  hooks: {
    SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node ./user-hook.mjs session', timeout: 5 }] }],
    Stop: [{ hooks: [{ type: 'command', command: 'node ./user-hook.mjs stop', timeout: 5 }] }],
  },
};

/** The user's own Claude Code settings: keys, a hook, enabled plugins and a status line (synthetic). */
export const CLAUDE_SETTINGS = {
  model: 'opus',
  enabledPlugins: { 'other@market': true, 'dodd@dodd': false },
  hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node ./user-hook.mjs stop', timeout: 5 }] }] },
  statusLine: { type: 'command', command: 'node ./my-status.mjs' },
};
/** The user's own .claude.json: another MCP server and app state (synthetic). */
export const CLAUDE_JSON = { mcpServers: { alpha: { type: 'stdio', command: 'alpha-mcp' } }, numStartups: 3 };

/** Run git with fixed identity and no global config, so a fixture behaves the same anywhere. */
export function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=fixture', '-c', 'user.email=noreply', '-c', 'commit.gpgsign=false', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(cwd, '.no-global'), GIT_CONFIG_NOSYSTEM: '1' },
  });
  if (r.error || r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.error?.message ?? r.stderr}`);
  return r.stdout;
}

/** The hash of a file or of a whole folder (names and bytes), or null when absent. */
export function digest(target) {
  if (!fs.existsSync(target)) return null;
  const h = createHash('sha256');
  const walk = (p, rel) => {
    const st = fs.lstatSync(p);
    if (st.isDirectory()) for (const n of fs.readdirSync(p).sort()) walk(path.join(p, n), `${rel}/${n}`);
    else h.update(`${rel}\0`).update(fs.readFileSync(p));
  };
  walk(target, '');
  return h.digest('hex');
}

export function buildAgentIntegrationFixture(dir) {
  const L = (...lines) => `${lines.join('\n')}\n`;
  const ws = path.join(dir, 'ws');
  const core = path.join(dir, 'core');
  put(path.join(ws, 'content', 'README.md'), '# content\n');
  put(path.join(ws, 'dodd.config.yaml'), '{}\n');
  put(path.join(ws, 'CLAUDE.md'), L('# Workspace', '', 'Workspace rules.'));
  put(path.join(core, 'Codex.core.md'), '# Codex preamble\n\nUse what the host has.\n');
  put(path.join(core, 'CLAUDE.core.md'), '# Core\n\nCore rules.\n');

  const homes = {};
  for (const name of ['one', 'two', 'skipped']) {
    const home = path.join(dir, `codex-${name}`);
    put(path.join(home, 'config.toml'), CUSTOM_CONFIG);
    put(path.join(home, 'hooks.json'), `${JSON.stringify(CUSTOM_HOOKS, null, 2)}\n`);
    put(path.join(home, 'skills', 'my-skill', 'SKILL.md'), '# my skill\n');
    homes[name] = home;
  }
  const claude = path.join(dir, 'claude-home');
  put(path.join(claude, 'settings.json'), `${JSON.stringify(CLAUDE_SETTINGS, null, 2)}\n`);
  put(path.join(claude, 'skills', 'my-skill', 'SKILL.md'), '# my skill\n');
  const claudeJson = put(path.join(dir, 'claude.json'), `${JSON.stringify(CLAUDE_JSON, null, 2)}\n`);
  const agy = path.join(dir, 'agy-home');
  put(path.join(agy, 'config', 'plugins', 'other', 'plugin.json'), '{"name":"other"}\n');
  put(path.join(agy, 'config', 'plugins', 'other', 'skills', 'theirs', 'SKILL.md'), '# theirs\n');

  const fakeCodex = put(path.join(dir, 'fake-codex.mjs'), "console.log('codex-cli 0.166.0');\n");
  const missingCodex = path.join(dir, 'no-such-codex.exe');

  // A real hook manager: git runs .husky/pre-commit for every commit, and the script leaves a mark.
  const managed = path.join(dir, 'managed-repo');
  const mark = path.join(dir, 'manager-ran.log');
  fs.mkdirSync(managed, { recursive: true });
  git(managed, 'init', '-q', '-b', 'main');
  put(path.join(managed, '.husky', 'pre-commit'), `#!/bin/sh\necho "pre-commit" >> "${mark.replace(/\\/g, '/')}"\n`);
  fs.chmodSync(path.join(managed, '.husky', 'pre-commit'), 0o755);
  git(managed, 'config', 'core.hooksPath', '.husky');
  const plain = path.join(dir, 'plain-repo');
  fs.mkdirSync(plain, { recursive: true });
  git(plain, 'init', '-q', '-b', 'main');

  /** Commit one new file in a repository: true when git ran the commit. */
  const commit = (repo, name) => {
    put(path.join(repo, name), `${name}\n`);
    git(repo, 'add', name);
    git(repo, 'commit', '-q', '-m', name);
    return true;
  };
  return { dir, ws, core, homes, claude, claudeJson, agy, fakeCodex, missingCodex, repos: { managed, plain }, managerMark: mark, commit };
}
