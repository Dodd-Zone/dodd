// The smoke spec of each entry point (ops/scripts/entry-smoke.mjs): the real command, its arguments
// against an isolated workspace, the exit codes it may end with and the shape its output must have.
//
// Every entry point of the core is here as a spec or as a SKIPPED row with a reason, and
// entry-smoke.selftest.mjs fails on one that is neither: a new CLI, hook or server script
// cannot land without saying how it is exercised. A spec runs the command in a fresh temporary
// workspace (e.ws), home (e.home) and folder (e.dir); it must not need the network, a running
// dashboard or a port, and must change nothing outside them.
//
// A case: { name, args(e) | [..], exit: [0], json: [keys], stdout: /re/, stderr: /re/, stdin,
//   env(e), cwd(e), setup(e), after(e, r) -> [problem], mayBeSilent, allowStack, timeoutMs }.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { onlyFromPath } from '../../../packages/core-lib/src/program-paths.mjs';

onlyFromPath(); // git and the like come from PATH, never from the folder this runs in

const actions = JSON.parse(fs.readFileSync(new URL('./action-registry.json', import.meta.url), 'utf8'));

const json = (keys, exit = [0]) => ({ json: keys, exit });

// dodd.mjs: one plan per registry action, so an action without a backend (or a backend that
// moved) shows up as a missing script, not as a user's failed command.
// The actions the documentation promises, pinned here: cases derived from the registry alone could not notice a row deleted from it.
const PROMISED_ACTIONS = ['setup', 'start', 'stop', 'open', 'logs', 'log', 'status', 'update', 'upgrade', 'rollback', 'versions', 'release', 'publish', 'doctor', 'staging', 'wt', 'task-get', 'pack-grant', 'packs', 'sync', 'hook'];
const planCases = [...new Set([...PROMISED_ACTIONS, ...Object.keys(actions.actions)])].map((action) => ({
  name: `${action} --plan`,
  args: (e) => [action, ...(action === 'sync' ? ['claude-code'] : action === 'hook' ? ['claude-code', 'session-start'] : []), '--plan', '--json', '--ws', e.ws],
  // A plan for an action the workspace cannot run ("blocked") is a legitimate answer; a crash is not.
  ...json(['action', 'status'], [0, 2]),
  after: (e, r) => {
    const plan = JSON.parse(r.stdout);
    const problems = [];
    if (plan.code === 'unsupported-action') problems.push(`the action "${action}" is not in the action registry`);
    if (plan.action !== action) problems.push(`the plan is for "${plan.action}", not "${action}"`);
    // An action the registry maps to a script must resolve to a strategy that script is named by.
    if (actions.actions[action] && plan.strategy !== actions.actions[action] && plan.status !== 'blocked') problems.push(`strategy "${plan.strategy}" is not the registry's "${actions.actions[action]}"`);
    // A plain fixture workspace has no restart shim, so a plan may be blocked for a missing prerequisite; any other block is a defect.
    if (actions.actions[action] && plan.status === 'blocked' && plan.code !== 'missing-prerequisite') problems.push(`the action ${action} is blocked (${plan.code}) though the registry maps it to a script`);
    return problems;
  },
}));
// start, stop, open and update have no backend script of their own: the launcher handles them and a plain workspace may block them.
for (const c of planCases) {
  const action = c.name.split(' ')[0];
  if (actions.actions[action] === null && action !== 'sync' && action !== 'hook') c.after = (e, r) => { const plan = JSON.parse(r.stdout); return plan.code === 'unsupported-action' ? [`the action "${action}" is not in the action registry`] : plan.action === action ? [] : ['the plan names another action']; };
}

const gitWorkspace = (e) => {
  const g = (...a) => spawnSync('git', ['-C', e.ws, ...a], { encoding: 'utf8', env: e.env });
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'fixture');
  g('config', 'user.email', 'fixture@users.noreply.github.com');
};

// The MCP server speaks JSON-RPC lines on stdio: initialize, then list its tools.
const rpc = (id, method, params = {}) => JSON.stringify({ jsonrpc: '2.0', id, method, params });
const mcpLines = [
  rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'entry-smoke', version: '0' } }),
  JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  rpc(2, 'tools/list'),
].join('\n') + '\n';

export const ENTRY_SPECS = {
  'services/mcp/bin/dodd-mcp.mjs': {
    cases: [{
      name: 'initialize and tools/list',
      args: [],
      stdin: mcpLines,
      exit: [0],
      after: (e, r) => {
        const replies = r.stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => { try { return JSON.parse(l); } catch { return null; } });
        const init = replies.find((x) => x?.id === 1)?.result;
        const tools = replies.find((x) => x?.id === 2)?.result?.tools;
        const problems = [];
        if (!init?.serverInfo) problems.push('no initialize reply with serverInfo');
        if (!Array.isArray(tools) || tools.length < 10) problems.push(`tools/list returned ${Array.isArray(tools) ? tools.length : 'no'} tools`);
        else if (!tools.some((x) => x.name === 'dodd_brief')) problems.push('tools/list has no dodd_brief');
        else if (new Set(tools.map((x) => x.name)).size !== tools.length) problems.push('tools/list repeats a tool name');
        return problems;
      },
      timeoutMs: 60_000,
    }],
  },
  'ops/scripts/doctor.mjs': {
    cases: [
      { name: 'quick', args: (e) => ['--quick', '--json', '--ws', e.ws], ...json(['workspace', 'rows', 'counts'], [0, 1]) },
      // The full path loads job definitions, lessons and the imports approval: core #21 shipped a missing import here.
      { name: 'full', args: (e) => ['--json', '--ws', e.ws], ...json(['workspace', 'rows', 'counts'], [0, 1]), timeoutMs: 240_000 },
    ],
  },
  'ops/scripts/dodd.mjs': { cases: planCases },
  'ops/scripts/state-inventory.mjs': { cases: [{ name: 'inventory', args: (e) => ['--ws', e.ws, '--json'], ...json(['schema', 'entries']) }] },
  'ops/scripts/state-backup.mjs': {
    cases: [
      { name: 'status', args: (e) => ['status', '--ws', e.ws, '--json'], ...json(['schema', 'state']) },
      { name: 'plan', args: (e) => ['plan', '--ws', e.ws, '--json'], ...json(['files']) },
      {
        name: 'create then verify',
        args: (e) => ['create', path.join(e.dir, 'bk'), '--ws', e.ws, '--json'],
        ...json([]),
        after: (e) => {
          const v = spawnSync(process.execPath, [path.join(e.core, 'ops/scripts/state-backup.mjs'), 'verify', path.join(e.dir, 'bk'), '--json'], { encoding: 'utf8', env: e.env });
          return v.status === 0 ? [] : [`verify of the backup exited ${v.status}: ${(v.stdout + v.stderr).slice(0, 160)}`];
        },
      },
    ],
  },
  'ops/scripts/packs.mjs': {
    cases: [
      { name: 'status', args: (e) => ['status', '--ws', e.ws, '--core', e.core, '--json'], exit: [0, 1] },
      { name: 'lock --preview', args: (e) => ['lock', '--preview', '--json'], exit: [0, 1], env: (e) => ({ DODD_HOME: e.ws }) },
    ],
  },
  'ops/scripts/move-content.mjs': {
    cases: [{
      name: 'dry run',
      setup: (e) => fs.mkdirSync(path.join(e.ws, 'content', 'missions', 'a'), { recursive: true }),
      args: (e) => ['--ws', e.ws, '--move', 'missions/a=missions/b'],
      stdout: /missions\/a/,
      after: (e) => (fs.existsSync(path.join(e.ws, 'content', 'missions', 'a')) && !fs.existsSync(path.join(e.ws, 'content', 'missions', 'b')) ? [] : ['a dry run moved the folder']),
    }],
  },
  'ops/scripts/move-workspace.mjs': {
    platforms: ['win32'], // it rewrites Windows-style stored records; on Linux and macOS it reads a drive-less path as missing
    cases: [{
      name: 'dry run',
      setup: (e) => fs.mkdirSync(path.join(e.dir, 'old'), { recursive: true }),
      args: (e) => ['--move', `${path.join(e.dir, 'old')}=${path.join(e.dir, 'new')}`, '--home', e.home, '--allow-running'],
      stdout: /dry run/,
      after: (e) => (fs.existsSync(path.join(e.dir, 'old')) && !fs.existsSync(path.join(e.dir, 'new')) ? [] : ['a dry run moved the folder']),
    }],
  },
  'ops/scripts/leak-scan.mjs': {
    cases: [{
      name: 'text, clean',
      setup: (e) => fs.writeFileSync(path.join(e.dir, 'clean.txt'), 'nothing to see\n'),
      args: (e) => ['--text', path.join(e.dir, 'clean.txt')],
      exit: [0],
      env: () => ({ LEAK_SCAN_DENYLIST: 'no-such-term-xyz' }),
    }],
  },
  'ops/scripts/changelog-check.mjs': { cases: [{ name: 'no changes', args: ['--base', 'HEAD'], cwd: (e) => e.core, stdout: /changelog-check/ }] },
  'ops/scripts/ci-select.mjs': { cases: [{ name: 'files', args: ['--files', 'ops/scripts/doctor.mjs,docs/a.md'], stdout: /groups=/ }] },
  'ops/scripts/ci-build.mjs': { cases: [{ name: 'left out', args: [], env: () => ({ CI_SKIP: '["build"]' }), stdout: /left out/ }] },
  'ops/scripts/session-usage.mjs': { cases: [{ name: 'no transcripts', args: (e) => ['--ws', e.ws, '--json'], exit: [0, 1] }] },
  'ops/scripts/statusline.mjs': { cases: [{ name: 'stdin', args: [], stdin: '{"model":{"display_name":"Fixture"},"workspace":{"current_dir":"."}}' }] },
  'ops/scripts/versions.mjs': { cases: [{ name: 'status', args: (e) => ['status', '--ws', e.ws], stdout: /checkout|versions/i }] },
  'ops/scripts/proposals.mjs': { cases: [{ name: 'list', args: [], stdout: /proposal/i }] },
  'ops/scripts/lessons.mjs': { cases: [{ name: 'list', args: ['list'], stdout: /lesson/ }] },
  'ops/scripts/activation.mjs': { cases: [{ name: 'status', args: ['status'] }] },
  'ops/scripts/setup.mjs': { cases: [{ name: 'help', args: ['--help'], stdout: /usage: dodd setup/ }] },
  'ops/scripts/evidence.mjs': { cases: [{ name: 'no command prints the usage', args: [], exit: [2], stderr: /usage: node .*evidence\.mjs run/ }] },
  'ops/scripts/pack-batch.mjs': { cases: [{ name: 'missing candidate', args: [], exit: [2], stderr: /usage: pack-batch/ }] },
  'ops/scripts/agy-sync.mjs': { cases: [{ name: 'help', args: ['--help'], stdout: /usage:/ }] },
  'ops/scripts/commit-content.mjs': {
    cases: [{ name: 'dry run in a git workspace', setup: gitWorkspace, args: ['--dry-run', '--paths', 'content'], exit: [0, 1], env: (e) => ({ DODD_HOME: e.ws }) }],
  },
  'ops/scripts/review-tier.mjs': {
    cases: [{
      name: 'a docs change and a code change between two commits',
      setup: (e) => {
        gitWorkspace(e);
        const g = (...x) => spawnSync('git', ['-C', e.ws, ...x], { encoding: 'utf8', env: e.env });
        fs.writeFileSync(path.join(e.ws, 'README.md'), 'one\n');
        g('add', '-A'); g('commit', '-q', '-m', 'one');
        fs.mkdirSync(path.join(e.ws, 'docs'), { recursive: true });
        fs.writeFileSync(path.join(e.ws, 'docs', 'a.md'), 'doc\n');
        fs.writeFileSync(path.join(e.ws, 'tool.mjs'), 'export const x = 1;\n');
        g('add', '-A'); g('commit', '-q', '-m', 'two');
      },
      args: (e) => ['--base', 'HEAD~1', '--head', 'HEAD', '--cwd', e.ws],
      json: ['tier', 'reasons', 'files', 'source'],
      stdout: /"tier": ?"T[123]"/,
    }],
  },
  'ops/scripts/scratch-sweep.mjs': {
    cases: [{
      name: 'dry run over an empty scratch root',
      setup: (e) => fs.mkdirSync(path.join(e.dir, 'dodd-scratch')),
      args: (e) => ['--root', path.join(e.dir, 'dodd-scratch'), '--dry-run', '--json'],
      json: ['root', 'applied', 'entries'],
      after: (e, r) => (JSON.parse(r.stdout).applied === false ? [] : ['a dry run reported itself as applied']),
    }],
  },
  'ops/scripts/scratch.mjs': {
    cases: [{ name: 'root', args: ['root'], stdout: /dodd-scratch/ }],
  },
  'ops/scripts/task-get.mjs': {
    cases: [{ name: 'a task', args: ['T-0001'], exit: [0, 1], env: (e) => ({ DODD_HOME: e.ws }) }],
  },
  'ops/scripts/log-write.mjs': {
    cases: [{ name: 'a file that is not there', args: (e) => ['write', '--file', path.join(e.dir, 'no-such-log.md')], exit: [1], stderr: /There is no file/, env: (e) => ({ DODD_HOME: e.ws }) }],
  },
  'plugins/dodd/hooks/lessons-hook.mjs': {
    cases: ['session-start', 'prompt', 'tool', 'stop'].map((mode) => ({
      name: mode,
      args: [mode],
      stdin: JSON.stringify({ hook_event_name: mode, session_id: 'smoke', prompt: 'hello', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '.' }),
      mayBeSilent: true,
    })),
  },
  'plugins/dodd/hooks/git-guard.mjs': {
    cases: [{ name: 'a git command', args: [], stdin: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'smoke', tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: '.' }), mayBeSilent: true }],
  },
  'plugins/dodd/hooks/checkpoint-hook.mjs': {
    cases: [{ name: 'checkpoint', args: ['checkpoint'], stdin: JSON.stringify({ hook_event_name: 'PreCompact', session_id: 'smoke', cwd: '.' }), mayBeSilent: true }],
  },
  'plugins/dodd/hooks/verify-hook.mjs': { cases: [{ name: 'empty event', args: [], stdin: '{}', mayBeSilent: true }] },
  'plugins/dodd/hooks/model-advisor.mjs': { cases: [{ name: 'prompt', args: [], stdin: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'smoke', prompt: 'hello', cwd: '.' }), mayBeSilent: true }] },
  'plugins/dodd/hooks/codex-hook.mjs': { cases: [{ name: 'session-start', args: ['session-start'], stdin: '{}', mayBeSilent: true }] },
  'plugins/dodd/hooks/agy-hook.mjs': { cases: [{ name: 'session-start', args: ['session-start'], stdin: '{}', mayBeSilent: true }] },
};

/** Entry points with no smoke case, and why. */
export const SKIPPED = {
  'ops/scripts/install-flow.mjs': 'installs Dodd for real, from the network; run by .github/workflows/macos-flow.yml',
  'ops/scripts/acceptance-runner.mjs': 'drives a full acceptance run; covered by acceptance-runner.selftest.mjs',
  'ops/scripts/adapter-action.mjs': 'a library of dodd.mjs; its plans are the dodd.mjs cases',
  'ops/scripts/build-artifact.mjs': 'builds a release artifact (minutes, writes a tarball); covered by release-artifact.selftest.mjs',
  'ops/scripts/build-pack-artifact.mjs': 'builds a pack artifact; covered by pack-artifact.selftest.mjs',
  'ops/scripts/artifact-check.mjs': 'needs a release tarball; covered by artifact-check.selftest.mjs',
  'ops/scripts/ci-local.mjs': 'replays the whole CI suite; covered by ci-local.selftest.mjs',
  'ops/scripts/claude-sync.mjs': 'writes Claude settings; covered by claude-sync.selftest.mjs and attach.selftest.mjs',
  'ops/scripts/codex-sync.mjs': 'writes Codex settings; covered by codex-sync.selftest.mjs',
  'ops/scripts/conversion-preview.mjs': 'read-only but needs a converted workspace; covered by conversion-preview.selftest.mjs',
  'ops/scripts/core-only-smoke.mjs': 'builds the dashboard; it is already a CI step',
  'ops/scripts/relocated-build-smoke.mjs': 'builds the dashboard; it is already a CI step',
  'ops/scripts/ensure-native.mjs': 'installs a native module; covered by ensure-native.selftest.mjs',
  'ops/scripts/fetch-release.mjs': 'needs the network; covered by release-fetch.selftest.mjs',
  'ops/scripts/hostile-harness.mjs': 'is itself a harness (hostile-harness.selftest.mjs)',
  'ops/scripts/entry-smoke.mjs': 'is this harness (entry-smoke.selftest.mjs)',
  'ops/scripts/mcp-status.mjs': 'needs the MCP server and its port; covered by mcp-status.selftest.mjs',
  'ops/scripts/migrate.mjs': 'applies migrations; covered by migrations.selftest.mjs',
  'ops/scripts/pack-services.mjs': 'starts pack services; covered by pack-services.selftest.mjs',
  'ops/scripts/publish-release.mjs': 'publishes to GitHub; covered by publish-release.selftest.mjs',
  'ops/scripts/release-pr-check.mjs': 'reads a GitHub PR; covered by release.selftest.mjs',
  'ops/scripts/release.mjs': 'cuts a release; covered by release.selftest.mjs',
  'ops/scripts/run-scripts.mjs': 'a runner for the self-test scripts of a package',
  'ops/scripts/service-supervisor.mjs': 'a long-lived supervisor; covered by service-supervisor.selftest.mjs',
  'ops/scripts/staging.mjs': 'needs an org layout; covered by the staging rows of pipeline.selftest.mjs',
  'ops/scripts/start-dashboard.mjs': 'starts the dashboard on a port; covered by start-dashboard.selftest.mjs',
  'ops/scripts/train.mjs': 'merges PRs through GitHub; covered by train.selftest.mjs',
  'ops/scripts/update-acceptance.mjs': 'checks the update path in a fixture world of its own; covered by upgrade-txn.selftest.mjs',
  'ops/scripts/ci-summary.mjs': 'reads a CI run through the GitHub jobs API with a token; covered by ci-summary.selftest.mjs',
  'ops/scripts/council-gate.mjs': 'posts a commit status through the GitHub API on a merge-group commit; covered by council-gate.selftest.mjs',
  'ops/scripts/council-report.mjs': 'reads merged pull requests from git and GitHub; covered by council-report.selftest.mjs',
  'ops/scripts/council-scan.mjs': 'reads a pull request and its commits from GitHub; covered by council-scan.selftest.mjs',
  'ops/scripts/council-status.mjs': 'posts a commit status through the GitHub API; covered by council-status.selftest.mjs',
  'ops/scripts/council-queue-reporter.mjs': 'posts the council status on merge-queue commits through the GitHub API with the council app token; covered by council-queue-reporter.selftest.mjs',
  'ops/scripts/update-status.mjs': 'reads the update journal; covered by update-transaction.selftest.mjs',
  'ops/scripts/update.mjs': 'updates a live install; covered by update-transaction.selftest.mjs',
  'ops/scripts/upgrade.mjs': 'needs the network; covered by upgrade-txn.selftest.mjs',
  'ops/scripts/upstream-watch.mjs': 'needs the network',
  'ops/scripts/wt.mjs': 'needs the Worktrees pack; the pack has its own checks',
  'services/mcp/bin/jarvis-mcp.mjs': 'a name kept for old installs; it starts the same server as dodd-mcp.mjs',
  'services/mcp/bin/mcp-bridge.mjs': 'needs a bridge endpoint and credentials; covered by the bridge self-tests in services/mcp',
};
