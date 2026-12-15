#!/usr/bin/env node
// Self-test for the agent-integration fixture (package B) against today's sync scripts:
// two Codex homes and a skipped home through preview, apply and check, and a real Git hook
// manager that keeps running. These are the checks the agent-integration pack must keep
// passing when sync and setup move into it, and the boundary it has to extend (the
// uninstall that restores a prior registration does not exist yet and is pinned below).
//
//   node ops/scripts/agent-integration-fixture.selftest.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLAUDE_JSON, CLAUDE_SETTINGS, CUSTOM_CONFIG, CUSTOM_HOOKS, buildAgentIntegrationFixture, digest } from './fixtures/agent-integration.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'codex-sync.mjs');
const CORE = path.resolve(HERE, '..', '..');
let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };
const eq = (a, b, m) => { n += 1; assert.deepEqual(a, b, m); };

const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'dodd-agent-fixture-'));
const fx = buildAgentIntegrationFixture(tmp);
const env = { ...process.env, DODD_CODEX_BIN: fx.fakeCodex, DODD_NO_BROWSER: '1' };
delete env.CODEX_HOME;
delete env.DODD_HOME;
const sync = (home, args = [], extraEnv = {}, viaEnv = false) => spawnSync(process.execPath, [SCRIPT, '--ws', fx.ws, '--core', fx.core, ...(viaEnv ? [] : ['--codex-home', home]), '--json', ...args], {
  encoding: 'utf8', env: { ...env, ...(viaEnv ? { CODEX_HOME: home } : {}), ...extraEnv },
});
const json = (r) => JSON.parse(r.stdout);
const read = (f) => fs.readFileSync(f, 'utf8');
const sums = () => Object.fromEntries(Object.entries(fx.homes).map(([k, v]) => [k, digest(v)]));

try {
  const start = sums();
  ok(Object.values(start).every(Boolean) && new Set(Object.values(start)).size === 1, 'three homes start identical');

  // Preview: drift is reported, nothing is written anywhere.
  const preview = sync(fx.homes.one, ['--dry-run']);
  ok(preview.status === 0 && json(preview).pieces.some((p) => p.state === 'would change'), 'a dry run says what would change');
  const checked = sync(fx.homes.one, ['--check']);
  ok(checked.status === 1 && json(checked).pieces.some((p) => p.state === 'drift'), 'check before apply: drift, exit 1');
  eq(sums(), start, 'preview and check write nothing, in any home');

  // Apply to the first home only.
  const applied = sync(fx.homes.one, ['--only', 'mcp']);
  ok(applied.status === 0 && json(applied).pieces[0].state === 'changed', 'apply registers the MCP server in home one');
  const hooks = sync(fx.homes.one, ['--only', 'hooks']);
  ok(hooks.status === 0 && json(hooks).pieces[0].state === 'changed', 'and the Dodd hooks');
  const config = read(path.join(fx.homes.one, 'config.toml'));
  ok(config.startsWith(CUSTOM_CONFIG) && /\[mcp_servers\.dodd\]/.test(config), 'every byte of the user config is kept, Dodd appended');
  const hooksJson = JSON.parse(read(path.join(fx.homes.one, 'hooks.json')));
  ok(JSON.stringify(hooksJson.hooks.SessionStart[0]) === JSON.stringify(CUSTOM_HOOKS.hooks.SessionStart[0]) && JSON.stringify(hooksJson.hooks.Stop[0]) === JSON.stringify(CUSTOM_HOOKS.hooks.Stop[0]), 'the third-party hooks keep their place, ahead of Dodd');
  ok(Object.values(hooksJson.hooks).flat().flatMap((g) => g.hooks).some((h) => /codex-hook\.mjs/.test(h.command)), 'Dodd handlers are added');
  ok(fs.existsSync(path.join(fx.homes.one, 'skills', 'my-skill', 'SKILL.md')), 'the home\'s own skill is untouched');

  // The other homes were never targeted.
  const after1 = sums();
  eq([after1.two, after1.skipped], [start.two, start.skipped], 'home two and the skipped home are byte-identical');
  ok(after1.one !== start.one, 'only home one changed');

  // Second home, addressed through CODEX_HOME instead of the flag.
  const second = sync(fx.homes.two, ['--only', 'mcp'], {}, true);
  ok(second.status === 0 && json(second).codexHome === fx.homes.two && json(second).pieces[0].state === 'changed', 'home two is reached through CODEX_HOME');
  sync(fx.homes.two, ['--only', 'hooks'], {}, true);
  eq(sums().skipped, start.skipped, 'the skipped home is still untouched');

  // Idempotent: a second apply to either home writes nothing.
  const before = sums();
  const mtimes = ['one', 'two'].map((k) => fs.statSync(path.join(fx.homes[k], 'config.toml')).mtimeMs);
  for (const home of [fx.homes.one, fx.homes.two]) {
    for (const only of ['mcp', 'hooks']) {
      const r = sync(home, ['--only', only]);
      ok(r.status === 0 && json(r).pieces[0].state === 'ok', `a repeat of ${only} in ${path.basename(home)} is a no-op`);
    }
  }
  eq(sums(), before, 'repeat applies leave both homes byte-identical');
  eq(['one', 'two'].map((k) => fs.statSync(path.join(fx.homes[k], 'config.toml')).mtimeMs), mtimes, 'and rewrite no file');
  const clean = sync(fx.homes.one, ['--check', '--only', 'mcp']);
  ok(clean.status === 0, 'check after apply exits 0');

  // A skipped target: no codex on this machine means every piece is skipped and nothing is written.
  const none = sync(fx.homes.skipped, ['--check'], { DODD_CODEX_BIN: fx.missingCodex });
  ok(none.status === 2 && json(none).pieces.every((p) => p.state === 'skipped' && p.reason === 'no-codex'), 'with no codex the home is skipped, exit 2');
  const noneApply = sync(fx.homes.skipped, [], { DODD_CODEX_BIN: fx.missingCodex });
  ok(noneApply.status === 2, 'apply is refused the same way');
  eq(sums().skipped, start.skipped, 'the skipped home is still byte-identical');

  // Claude Code: the user's own keys, hook, enabled plugins and other MCP server stay; the status
  // line is wrapped, not replaced; the user's skill is untouched.
  const claudeSkill = digest(path.join(fx.claude, 'skills'));
  const claude = spawnSync(process.execPath, [path.join(HERE, 'claude-sync.mjs'), '--ws', fx.ws, '--core', CORE, '--claude-config-dir', fx.claude, '--claude-json', fx.claudeJson, '--yes'], { encoding: 'utf8', env });
  const cs = JSON.parse(read(path.join(fx.claude, 'settings.json')));
  const cj = JSON.parse(read(fx.claudeJson));
  ok(claude.status === 0 && cs.model === CLAUDE_SETTINGS.model && JSON.stringify(cs.enabledPlugins) === JSON.stringify(CLAUDE_SETTINGS.enabledPlugins) && JSON.stringify(cs.hooks) === JSON.stringify(CLAUDE_SETTINGS.hooks), 'claude: the user\'s settings, hook and enabled plugins are kept');
  ok(/statusline\.mjs/.test(cs.statusLine.command) && cs.statusLine.command.includes('my-status.mjs'), 'claude: the user\'s status line is wrapped, not dropped');
  ok(JSON.stringify(cj.mcpServers.alpha) === JSON.stringify(CLAUDE_JSON.mcpServers.alpha) && cj.numStartups === 3 && !!cj.mcpServers.dodd, 'claude: the other MCP server and app state are kept, dodd added');
  eq(digest(path.join(fx.claude, 'skills')), claudeSkill, 'claude: the user\'s skill is untouched');
  // Antigravity: another plugin in the same plugins folder is untouched.
  const other = digest(path.join(fx.agy, 'config', 'plugins', 'other'));
  const agy = spawnSync(process.execPath, [path.join(HERE, 'agy-sync.mjs'), '--ws', fx.ws, '--core', CORE, '--agy-home', fx.agy, '--only', 'plugin'], { encoding: 'utf8', env });
  ok(agy.status === 0 && fs.existsSync(path.join(fx.agy, 'config', 'plugins', 'dodd', 'plugin.json')), 'antigravity: the Dodd plugin is written');
  eq(digest(path.join(fx.agy, 'config', 'plugins', 'other')), other, 'antigravity: the other plugin is byte-identical');

  // A real hook manager keeps running. No core code installs Git hooks, so this only pins the
  // baseline: git runs core.hooksPath. The pack's test runs its Git-check install between commits.
  ok(!fs.existsSync(fx.managerMark), 'the manager has not run yet');
  const managerBefore = digest(path.join(fx.repos.managed, '.husky'));
  const configBefore = read(path.join(fx.repos.managed, '.git', 'config'));
  fx.commit(fx.repos.managed, 'one.txt');
  ok(read(fx.managerMark) === 'pre-commit\n', 'git ran the manager\'s pre-commit for a commit');
  fx.commit(fx.repos.managed, 'two.txt');
  eq(read(fx.managerMark).trim().split('\n').length, 2, 'and for every later commit');
  eq(digest(path.join(fx.repos.managed, '.husky')), managerBefore, 'the manager\'s hook files are unchanged');
  ok(read(path.join(fx.repos.managed, '.git', 'config')) === configBefore && /hooksPath = \.husky/.test(configBefore), 'core.hooksPath still names the manager');
  fx.commit(fx.repos.plain, 'a.txt');
  eq(fs.readdirSync(path.join(fx.repos.plain, '.git', 'hooks')).filter((f) => !f.endsWith('.sample')), [], 'a plain repo has no hook of its own');

  // The boundary package B extends: today only the attach piece has an undo. Removing the MCP
  // registration or the hooks (and restoring what was there before) does not exist yet.
  const detach = sync(fx.homes.one, ['--detach', '--only', 'hooks']);
  ok(detach.status !== 0 && /detach works on the attach piece only/.test(detach.stderr + detach.stdout), 'there is no uninstall of the hooks yet');
  eq(sums(), before, 'and the refused request wrote nothing');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`agent-integration fixture selftest: ${n} checks passed`);
