// What each `dodd` command takes. Its help and the check of what was typed are both made from this table, so an
// option that is missing here is refused (command-options.selftest.mjs compares it with what the scripts read).
//
// A key is the option as it is typed: `--from <folder>` needs a value, `--raise-cap [bytes]` may have one, and `-f, --follow`
// are two names. `inner`: taken but not in the help (what Dodd's own programs pass, or does nothing). `hints`: what to say
// about an option people type that isn't there. `words`: how many words may stand beside the options.
const PORT = { '--port <n>': "the dashboard's port (default 38472)" };
const SYNC = {
  '--check': 'say whether it is up to date; change nothing',
  '--dry-run': 'show what would change; change nothing',
  '--json': 'the result as JSON',
  '--stdio': 'one MCP server for each session instead of the shared one',
  '--transport <http|stdio>': 'the same choice by name',
  '--mcp-port <port>': 'the port of the shared MCP server',
};
const ATTACH = {
  '--attach': 'every session of this home sees the workspace, in any folder',
  '--detach': 'take back what --attach added',
  '--skill-links <auto|on|off>': "links to the workspace's skills",
};
// The agent-integration pack runs the sync when it is on, and also knows --uninstall.
const UNINSTALL = { '--uninstall': 'with the agent-integration pack: the home as it was before' };

export const COMMANDS = {
  setup: { about: 'Create a workspace for this core, then offer packs, agent programs and the dashboard', options: {
    '--org <folder>': 'the org folder (default: the one that holds this core, else ~/dodd)', '--name <name>': 'your name in the new workspace', '-y, --yes': 'no questions',
    '--packs <id,...|none>': 'packs to install', '--sync <claude-code,codex,antigravity|all|none>': 'agent programs to connect',
    '--git': 'put the workspace under Git', '--no-git': "don't", '--no-start': "don't open the dashboard" } },
  start: { about: 'Start the dashboard', equals: true, adapter: true, hints: { '--detach': 'Did you mean --background?' }, options: { ...PORT,
    '-d, --background': 'wait until it answers, then give the terminal back', '--timeout <seconds>': 'with --background: how long to wait', '--restart': 'stop it first' } },
  stop: { about: "Stop this workspace's dashboard", equals: true, adapter: true, options: PORT },
  open: { about: 'Open the dashboard in the browser', equals: true, adapter: true, options: { ...PORT, '--path <page>': 'a page of it, such as /review/lessons' } },
  logs: { about: "Show the dashboard's log", options: { '-f, --follow': 'go on with new lines', '--lines <n>': 'how many', '--component <name>': 'only one part' } },
  status: { about: 'Say whether the dashboard runs, and where', equals: true, options: { ...PORT, '--json': 'as JSON' } },
  update: { about: 'Update Dodd and its packs, and start the dashboard again', equals: true, hints: { '--dry-run': 'Did you mean --check?' }, options: { ...PORT,
    '--check': 'show what would change and what blocks it, as JSON; change nothing', '--only <pack>': 'that pack alone', '--from <folder>': 'offline: a folder with downloaded release files',
    '--allow-stopped <pack>': 'go on although no release of that pack fits; it is held', '--stop-mcp': 'stop MCP servers that block the update', '--restart-only': 'only stop and start the dashboard' },
  inner: ['--yes', '--json', '--expected-plan <id>', '--attempt-id <id>'] },
  upgrade: { about: 'Update the core and packs while the dashboard is stopped; shows the changes and asks first', hints: { '--dry-run': 'Did you mean --check?' }, options: { ...PORT,
    '--check': 'show what is new; change nothing', '--json': 'with --check: as JSON', '--yes': 'no questions', '--to <version>': 'that core version', '--only <pack>': 'that pack alone', '--from <folder|bundle>': 'offline',
    '--allow-stopped <pack>': 'go on although no release of that pack fits; it is held', '--stop-mcp': 'stop MCP servers that block the update',
    '--dist <git|artifact>': 'where releases come from', '--recover': 'finish or take back an update that was cut off', '--keep-changes': 'with --recover: keep files changed since' },
  inner: ['--phase <name>', '--txn <id>', '--expected-plan <id>', '--owner-pid <pid>', '--update-attempt <id>'] },
  rollback: { about: 'Go back to the releases before the last update; shows them only, unless --yes', equals: true, options: { ...PORT,
    '--yes': 'do it', '--revert-migrations': "take back that update's workspace migrations too", '--reextract': 'replace a changed release folder with a fresh copy' }, inner: ['--org <folder>'] },
  versions: { about: 'The release folders side by side: status, adopt, undo, rollback or gc; all but status only show, unless --yes', usage: '<status|adopt|undo|rollback|gc>', words: 1, options: { ...PORT,
    '--yes': 'do it', '--json': 'with status: as JSON', '--org <folder>': 'the org folder', '--revert-migrations': 'with rollback', '--reextract': 'with rollback', '--include-legacy': 'with gc: the old single checkouts too' } },
  release: { about: 'Release the core (maintainers)', usage: '<version> --prepare | --finish', words: 1, options: {
    '--prepare': 'commit the release on stage, push it and open the pull request', '--finish': 'after its merge: tag it and publish the release', '--dry-run': 'check everything and show the plan; change nothing',
    '--gh-user <login>': 'the GitHub account', '--candidate-ref <ref>': 'with --prepare', '--no-smoke': "no check of the staging dashboard", '--no-publish': 'with --finish: no snapshot repositories',
    '--bundle <folder>': 'with --finish: also write a bundle', '--ci-timeout <minutes>': 'how long to wait for CI', '--session <id>': 'the name in the release lock',
    '--dir <checkout>': 'another checkout', '--remote <name>': 'default origin', '--repo <owner/name>': "default: the remote's" }, inner: ['--no-push', '--skip-ci'] },
  publish: { about: 'Publish a release as a snapshot without history (maintainers)', usage: '<version>', words: 1, options: {
    '--repo <owner/name|url|path>': 'where to', '--dry-run': 'stop before the push', '--dir <checkout>': 'another checkout', '--remote <name>': 'default origin' } },
  doctor: { about: 'Check this install and say what to repair; changes nothing', equals: true, hints: { '--fetch': 'Run it directly: node <core>/ops/scripts/doctor.mjs --fetch' }, options: { ...PORT,
    '--json': 'as JSON', '--home <folder>': 'another home folder', '--agy-home <folder>': 'another Antigravity home' }, inner: ['--quick'] },
  staging: { about: 'A copy of the workspace to try changes on', usage: '<setup|refresh|start|stop|status>', words: 1, options: {
    '--org <folder>': 'the org folder', '--core <checkout>': 'the checkout to serve', '--pack <checkout>': 'a pack checkout to use', '--artifact <pack[=folder]>': 'with setup: a pack installed without Git',
    '--replace': 'take over from another checkout', '--port <n>': "the copy's port (default 38473)" } },
  wt: { about: "The Worktrees pack's command; `dodd wt help` lists what it does", usage: '<command>', passes: true, options: {} },
  'task-get': { about: 'Print one task as JSON', usage: '<id>', words: 1, options: { '--if-updated <revision>': 'only when it is newer' } },
  'pack-grant': { about: 'What an installed pack may do', usage: 'list | task <pack> | revoke-task <pack> | tool <pack> <tool> | revoke-tool <pack> <tool>', words: 3, options: {
    '--projects <A,B>': 'with task', '--json': 'with list', '--yes': 'do it', '--confirm <token>': 'the token that the preview printed' } },
  packs: { about: 'Installed packs, their lock and their sources', usage: 'status | check | lock | add <path> | install <id> | trust <owner>/<repo> | untrust <id>', words: 2, options: {
    '--json': 'as JSON', '--preview': 'with lock: show what a write would do', '--write': 'with lock and trust: do it', '--expected-plan <id>': 'with --write: the plan that was shown', '--yes': 'with add and install: do it',
    '--adopt <id@hash>': 'with lock', '--remove <id>': 'with lock', '--url <url>': 'with install and trust', '--stop': 'with untrust: stop it now', '--what-if <file>': 'with check', ...PORT } },
  sync: { about: 'Connect an agent program to this workspace', usage: '<claude-code|codex|antigravity>', words: 1, options: SYNC },
  'sync claude-code': { about: 'Connect Claude Code; shows the change and asks first', options: { ...SYNC, ...ATTACH, ...UNINSTALL, '--yes': 'no questions', '--undo': 'one step back',
    '--only <statusline|mcp|attach>': 'one piece', '--claude-config-dir <folder>': 'another home' }, inner: ['--claude-dir <folder>', '--claude-json <file>'] },
  'sync codex': { about: 'Connect Codex; writes at once', options: { ...SYNC, ...ATTACH, ...UNINSTALL, '--only <mcp|agents-md|hooks|attach>': 'one piece',
    '--raise-cap [bytes]': "raise Codex's limit for AGENTS.md", '--codex-home <folder>': 'another home' } },
  'sync antigravity': { about: 'Connect Antigravity; writes at once', options: { ...SYNC, ...UNINSTALL, '--only <plugin,agents-md>': 'one piece', '--force': 'overwrite an AGENTS.md written by hand',
    '--agy-home <folder>': 'another home' }, inner: ['--node <file>'] },
  hook: { about: "For the agent programs' settings, not for people", usage: '<program> <mode>', passes: true, options: {} },
};
const COMMON = { '--ws <folder>': 'the workspace', '--core <checkout>': 'another core', '--plan [--json]': 'only say whether it could run; change nothing', '-h, --help': 'this text', '--': 'what follows is passed on as it is' };

const rows = (options) => Object.entries(options).map(([k, text]) => `  ${k.padEnd(30)} ${text}`).join('\n');
export const commandHelp = (name) => {
  const { about, usage, options } = COMMANDS[name];
  return `dodd ${name}${usage ? ` ${usage}` : ''} [options]\n${about}.\n\n${Object.keys(options).length ? `${rows(options)}\n\n` : ''}Every command:\n${rows(COMMON)}`;
};
export const generalHelp = () => `dodd <command> [options]\n\n${Object.entries(COMMANDS).filter(([n]) => !n.includes(' ') && n !== 'hook').map(([n, c]) => `  ${n.padEnd(14)} ${c.about}`).join('\n')}\n`
  + '  setting-names  The names in a settings file, never a value\n\ndodd <command> --help shows its options.';

/** Every name of the options -> '' (no value), '<' (a value) or '[' (maybe one). */
const namesOf = (keys) => new Map(keys.flatMap((k) => { const [names, kind = ''] = k.split(/ (?=[<[])/); return names.split(', ').map((n) => [n, kind[0] ?? '']); }));
/** The table's row for what was typed: `sync` has one for each program. */
export function rowOf(action, argv) {
  if (action !== 'sync') return action;
  const program = argv.find((a, i) => !a.startsWith('-') && !['--ws', '--core'].includes(argv[i - 1]));
  return Object.hasOwn(COMMANDS, `sync ${program}`) ? `sync ${program}` : action;
}

/** The known name that was probably meant: one slip in a short name, two in a longer one; a swap of two letters is one. */
function nearest(typed, known) {
  const bare = (s) => s.replace(/^-+/, '').toLowerCase();
  const a = bare(typed);
  let [best, least] = [null, a.length < 2 ? 0 : a.length <= 4 ? 1.5 : 2.5];
  for (const name of known) {
    const b = bare(name), d = [];
    if (b.length < 2) continue;
    for (let i = 0; i <= a.length; i++) for (let j = 0; j <= b.length; j++) {
      const swap = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? d[i - 2][j - 2] + 1 : Infinity;
      (d[i] ??= [])[j] = i && j ? Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), swap) : i + j;
    }
    const far = d[a.length][b.length] + (a[0] === b[0] ? 0 : 0.5);
    if (far <= least && far < (best?.far ?? Infinity)) best = { name, far };
  }
  return best?.name ?? null;
}
const mean = (typed, known) => { const n = nearest(typed, known); return n ? ` Did you mean ${n}?` : ''; };
export const unknownCommand = (typed) => `dodd: unknown ${typed.startsWith('-') ? 'option' : 'command'} ${typed}: it is not valid. Nothing was changed.${mean(typed, Object.keys(COMMANDS))}`;

/** What is wrong with the options and words of a command, in one line; null when nothing is. What follows `--` is never looked at. */
export function usageProblem(name, argv) {
  const { options, inner = [], hints = {}, words = 0, equals, passes } = COMMANDS[name];
  if (passes) return null;
  const known = namesOf([...Object.keys(options), ...inner, '--ws <folder>', '--core <checkout>', '--plan', ...(argv.includes('--plan') ? ['--json'] : [])]);
  const say = (text, more = '') => `dodd: ${text} for \`dodd ${name}\`. Nothing was changed.${more}`;
  // `sync <program>` is one name here, so its program is no extra word.
  let left = words + (name.startsWith('sync ') ? 1 : 0);
  for (let i = 0; i < argv.length && argv[i] !== '--'; i++) {
    const [option, value] = argv[i].split(/=(.*)/s);
    if (!argv[i].startsWith('-')) { if (left-- <= 0) return say(`unexpected word ${argv[i]}: it is not valid`); continue; }
    if (equals && option === '--port' && value !== undefined) continue;
    if (!known.has(argv[i])) {
      if (value !== undefined && known.has(option)) return say(`${argv[i]} is not valid`, known.get(option) ? ` Write it with a space: ${option} <value>.` : ` ${option} takes no value.`);
      return say(`unknown option ${option}: it is not valid`, hints[option] ? ` ${hints[option]}` : mean(option, known.keys()));
    }
    const next = argv[i + 1];
    if (known.get(option) === '<' && (!next || next.startsWith('--'))) return say(`${option} needs a value, so it is not valid`);
    if (known.get(option) === '<' || (known.get(option) && next && !next.startsWith('-'))) i++;
  }
  return null;
}
