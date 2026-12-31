#!/usr/bin/env node
// Where Dodd looks for the names a program needs (packages/core-lib/src/child-needs.mjs): in every place that names
// really come from, so that a setup that worked goes on working. Names and values here are made up.
//   node ops/scripts/child-needs.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { andNames, childEnv, holdsSecret, installedNeeds, moduleNeeds, packToolNeeds, programOf, restartEnv, settingsNotes, spawnSync, WITHHELD } from '../../packages/core-lib/src/child-process.mjs';
import { programNeeds, shortReasons } from '../../packages/core-lib/src/child-needs.mjs';
import { moduleSources, rootsIn } from '../../packages/core-lib/src/module-roots.mjs';
import { moduleRootsOf } from '../../packages/core-lib/src/pack-commands.mjs';

const WINDOWS = process.platform === 'win32';
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok ? `  (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`); };
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(process.env.DODD_TEST_TMP || os.tmpdir(), 'dodd-child-needs-')));
const at = (rel) => path.join(tmp, rel);
const slash = (file) => file.replace(/\\/g, '/');
const write = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); return at(rel); };
const link = (target, rel, type) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.symlinkSync(target, at(rel), type); };
const module = (rel, name, declares = '') => write(`${rel}/${name}/dodd.module.yaml`, `name: ${name}\n${declares}`);
const requires = (...names) => `requires:\n  secrets: [${names.join(', ')}]\n`;
const env = (...names) => ({ PATH: process.env.PATH, HOME: at('home'), USERPROFILE: at('home'), GIT_CONFIG_NOSYSTEM: '1', ...Object.fromEntries(names.map((n) => [n, 'made-up-value'])) });
/** The names an answer hands over, those that are open marked with "?". */
const said = (needs) => [...needs.names, ...needs.open.map((n) => `${n}?`)].sort().join();
const installed = (ws, ...names) => installedNeeds(at(ws), null, { env: env(...names) });
const program = (name, names, more = {}, cwd = at('work')) => programNeeds([name], names, { env: { ...env(...names), ...more }, cwd });

for (const k of Object.keys(process.env)) if (holdsSecret(k, process.env[k]) || /^(DODD|JARVIS|CLAUDE|CODEX|AGY|GEMINI|ANTIGRAVITY|XDG|GIT|NPM_CONFIG)_/i.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: at('home'), USERPROFILE: at('home'), GIT_CONFIG_NOSYSTEM: '1' });
fs.mkdirSync(at('home'));
fs.mkdirSync(at('work'));

try {
  // ---- Claude Code in a company's cloud, switched on in the settings for the whole computer ----
  const cloud = (name) => JSON.stringify({ env: { [name]: '1' } });
  for (const [where, file] of [['managed-settings.json', 'managed-settings.json'], ['a part of them', 'managed-settings.d/10-cloud.json']]) {
    for (const [on, name] of [['CLAUDE_CODE_USE_BEDROCK', 'AWS_SECRET_ACCESS_KEY'], ['CLAUDE_CODE_USE_FOUNDRY', 'AZURE_CLIENT_SECRET']]) {
      const dir = path.dirname(write(`managed-${name}-${file.length}/x`, ''));
      const ask = () => said(programNeeds(['claude'], [name, 'FX_STRAY_TOKEN'], { env: env(name, 'FX_STRAY_TOKEN'), cwd: at('work'), managed: [dir] }));
      const before = ask();
      write(path.relative(tmp, path.join(dir, file)), cloud(on));
      check(`${on} in ${where}: Claude Code gets ${name}, and only then`, before === '' && ask() === name, `${before} / ${ask()}`);
    }
  }

  // ---- a script outside the module that only its settings name ----
  module('viasettings/modules', 'runner');
  write('viasettings/modules/runner/jobs/one/run.cjs', 'require(JSON.parse(process.env.DODD_MODULE_CONFIG).script);\n');
  const elsewhere = write('elsewhere/fetch.cjs', 'process.env.FX_ELSEWHERE_TOKEN;\n');
  write('viasettings/dodd.config.yaml', `moduleRoots: [modules]\nmodules:\n  runner:\n    config: { script: "${slash(elsewhere)}" }\n`);
  const wants = env('FX_ELSEWHERE_TOKEN', 'FX_STRAY_TOKEN');
  const runner = said(moduleNeeds(at('viasettings/modules/runner'), { env: wants, texts: [JSON.stringify({ script: elsewhere })] }));
  check('a script that the settings of a module name: the job gets its name', runner === 'FX_ELSEWHERE_TOKEN', runner);
  check('and so does the scheduler', said(installed('viasettings', 'FX_ELSEWHERE_TOKEN', 'FX_STRAY_TOKEN')) === 'FX_ELSEWHERE_TOKEN', said(installed('viasettings', 'FX_ELSEWHERE_TOKEN', 'FX_STRAY_TOKEN')));

  const spaced = write('else where/fetch.cjs', 'process.env.FX_SPACED_TOKEN;\n');
  write('viaspace/dodd.config.yaml', `moduleRoots: [modules]\nmodules:\n  runner:\n    config:\n      script: ${slash(spaced)}\n`);
  module('viaspace/modules', 'runner');
  check('its path holds a space and has no quotes: the scheduler gets the name', said(installed('viaspace', 'FX_SPACED_TOKEN', 'FX_STRAY_TOKEN')) === 'FX_SPACED_TOKEN', said(installed('viaspace', 'FX_SPACED_TOKEN', 'FX_STRAY_TOKEN')));
  write('viadefault/dodd.config.yaml', 'moduleRoots: [modules]\n');
  module('viadefault/modules', 'runner', `config:\n  script: { description: x, default: "${slash(elsewhere)}" }\n`);
  check("the path is the module's own default: the scheduler gets the name", said(installed('viadefault', 'FX_ELSEWHERE_TOKEN', 'FX_STRAY_TOKEN')) === 'FX_ELSEWHERE_TOKEN', said(installed('viadefault', 'FX_ELSEWHERE_TOKEN', 'FX_STRAY_TOKEN')));
  write('viaprompt/dodd.config.yaml', 'moduleRoots: [modules]\n');
  module('viaprompt/modules', 'asks');
  write('viaprompt/modules/asks/jobs/one/prompt.md', `Run \`node ${slash(elsewhere)}\`, then write a line.\n`);
  check('a script that a prompt tells the agent to run', said(moduleNeeds(at('viaprompt/modules/asks'), { env: wants })) === 'FX_ELSEWHERE_TOKEN' && said(installed('viaprompt', 'FX_ELSEWHERE_TOKEN', 'FX_STRAY_TOKEN')) === 'FX_ELSEWHERE_TOKEN', said(moduleNeeds(at('viaprompt/modules/asks'), { env: wants })));

  for (const off of ['"0"', '"false"', '""', 'false']) {
    const dir = path.dirname(write('managed-off/managed-settings.json', `{ "env": { "CLAUDE_CODE_USE_BEDROCK": ${off}, "CLAUDE_CODE_USE_FOUNDRY": ${off} } }`));
    const got = said(programNeeds(['claude'], ['AWS_SECRET_ACCESS_KEY', 'AZURE_CLIENT_SECRET'], { env: { ...env('AWS_SECRET_ACCESS_KEY', 'AZURE_CLIENT_SECRET'), CLAUDE_CODE_USE_FOUNDRY: '0' }, cwd: at('work'), managed: [dir] }));
    check(`a cloud switched off with ${off} brings no sign-in`, got === '', got);
  }

  // ---- the module folders are the ones that discovery loads ----
  const { parse } = createRequire(new URL('../../packages/core-lib/src/module-roots.mjs', import.meta.url))('yaml');
  const FORMS = {
    'an indented list': 'moduleRoots:\n  - one/modules\n  - two/modules\n',
    'a list in the first column': 'moduleRoots:\n- one/modules\n- two/modules\njobs: {}\n',
    'a list on one line': 'moduleRoots: [one/modules, two/modules]\n',
    'one line, quoted': "moduleRoots: ['one/modules', \"two/modules\"] # both\n",
    'one list over lines': 'moduleRoots: [\n  one/modules,\n  "two/modules",\n]\nscheduler: {}\n',
    'quoted entries and remarks': "# roots\n\"moduleRoots\": # here\n\n  # first\n  - 'one/modules' # a\n  - \"two/modules\"\n",
  };
  module('forms/one/modules', 'first', requires('FX_FIRST_TOKEN'));
  module('forms/two/modules', 'second', requires('FX_SECOND_TOKEN'));
  for (const [form, text] of Object.entries(FORMS)) {
    write('forms/dodd.config.yaml', text);
    check(`moduleRoots as ${form}: the simple reader reads what the yaml package reads`, JSON.stringify(rootsIn(text)) === JSON.stringify(parse(text).moduleRoots), rootsIn(text));
    const found = said(installed('forms', 'FX_FIRST_TOKEN', 'FX_SECOND_TOKEN', 'STRAY_API_TOKEN'));
    check(`moduleRoots as ${form}: declared names arrive, no other`, found === 'FX_FIRST_TOKEN,FX_SECOND_TOKEN', found);
  }
  check('a configuration without moduleRoots, or with an empty one, has none', [rootsIn('jobs: {}\n'), rootsIn('moduleRoots: []\n'), rootsIn('moduleRoots:\njobs: {}\n'), rootsIn('# moduleRoots: [x]\n')].every((r) => r?.length === 0));
  for (const text of ['moduleRoots: &roots [one/modules]\n', '{ moduleRoots: [one/modules] }\n', 'moduleRoots:\n  - |\n    one/modules\n', 'moduleRoots: one/modules\n']) check(`the simple reader says that it can't: ${JSON.stringify(text)}`, rootsIn(text) === null, rootsIn(text));
  {
    const quotes = "''".repeat(28), began = performance.now();
    const read = [rootsIn(`moduleRoots: ['${quotes}\n`), rootsIn(`moduleRoots: ['a${quotes}b', 'it''s']\n`)];
    const took = performance.now() - began;
    check('many quotes in a row are read at once, closed or not', took < 500 && JSON.stringify(read) === JSON.stringify([null, [`a${"'".repeat(28)}b`, "it's"]]), `${Math.round(took)} ms, ${JSON.stringify(read)}`);
  }
  write('forms/dodd.config.yaml', 'moduleRoots: &roots [one/modules]\n');
  check('before an install an unknown form is a reason', /can't be understood before the packages are installed/.test(moduleSources(at('forms'), null, { reader: null }).unsure.join()) && moduleSources(at('forms'), null).unsure.length === 0);

  write('forms/pack/dodd.pack.yaml', 'schema: dodd.pack/1\nid: fx\nrequires: { secrets: [FX_TOOL_TOKEN] }\ncontributions:\n  - { id: t, type: tool, entry: t.json }\n');
  module('forms/pack/modules', 'tools');
  write('forms/dodd.config.yaml', 'moduleRoots: [" pack/modules "]\n');
  check('a path with spaces around it: the tools of that pack load, so its names arrive', moduleRootsOf(at('forms')).length === 1 && said(packToolNeeds(at('forms'), null, { env: env('FX_TOOL_TOKEN', 'STRAY_API_TOKEN') })) === 'FX_TOOL_TOKEN');

  // ---- links, and scripts outside their module ----
  module('elsewhere/pack/modules', 'linked', requires('FX_LINKED_TOKEN'));
  write('elsewhere/pack/lib/shared.py', 'os.environ["FX_SHARED_TOKEN"]\n');
  write('links/dodd.config.yaml', 'moduleRoots: [modules]\n');
  module('links/modules', 'plain');
  link(at('elsewhere/pack/modules/linked'), 'links/modules/linked', 'junction');
  link(at('links/modules/plain'), 'links/modules/plain/loop', 'junction');
  let found = said(installed('links', 'FX_LINKED_TOKEN', 'STRAY_API_TOKEN'));
  check('a linked module folder counts, and a loop ends', found === 'FX_LINKED_TOKEN', found);
  write('elsewhere/pack/package.json', '{}');
  found = said(installed('links', 'FX_SHARED_TOKEN', 'STRAY_API_TOKEN'));
  check('so do the files of the pack that a linked module lies in', found === 'FX_SHARED_TOKEN', found);
  found = said(moduleNeeds(at('links/modules/linked'), { env: env('FX_SHARED_TOKEN', 'STRAY_API_TOKEN') }));
  check('and for its own job', found === 'FX_SHARED_TOKEN', found);
  write('elsewhere/scripts/data.cjs', 'process.env.FX_FOLDER_TOKEN;\n');
  link(at('elsewhere/scripts'), 'links/modules/plain/scripts', 'junction');
  found = said(installed('links', 'FX_FOLDER_TOKEN', 'STRAY_API_TOKEN'));
  check('a linked folder inside a module', found === 'FX_FOLDER_TOKEN', found);
  write('elsewhere/run.cjs', 'process.env.FX_FILE_TOKEN;\n');
  let links = true;
  try { link(at('elsewhere/run.cjs'), 'links/modules/plain/jobs/one/run.cjs', 'file'); } catch (e) { links = false; console.log(`skip a linked file: this account may not create one (${e.code})`); }
  if (links) { found = said(installed('links', 'FX_FILE_TOKEN', 'STRAY_API_TOKEN')); check('a linked script', found === 'FX_FILE_TOKEN', found); }
  write('outside/run.mjs', "import './lib/deep.mjs';\nprocess.env.FX_OUTSIDE_TOKEN;\n");
  write('outside/lib/deep.mjs', 'process.env.FX_DEEP_TOKEN;\n');
  write('links/modules/plain/jobs/two/config.yaml', 'name: two\nexec: { command: node, args: [../outside/run.mjs], base: job, cwd: ../../../.. }\n');
  found = said(installed('links', 'FX_OUTSIDE_TOKEN', 'FX_DEEP_TOKEN', 'STRAY_API_TOKEN'));
  check("a job's script outside its module, and what that loads", found === 'FX_DEEP_TOKEN,FX_OUTSIDE_TOKEN', found);
  write('links/modules/plain/jobs/three/run.mjs', "import '../../../../../outside/other.mjs';\n");
  write('outside/other.mjs', 'process.env.FX_IMPORTED_TOKEN;\n');
  found = said(installed('links', 'FX_IMPORTED_TOKEN', 'STRAY_API_TOKEN'));
  check('a file that is only imported from outside the module', found === 'FX_IMPORTED_TOKEN', found);

  module('dev', 'alone', requires('FX_ALONE_TOKEN'));
  write('dev/shop/server.mjs', 'process.env.FX_SHOP_TOKEN;\n');
  link(at('dev/alone'), 'links/modules/alone', 'junction');
  const alone = env('FX_ALONE_TOKEN', 'FX_SHOP_TOKEN');
  check('a linked module that lies in no pack: its neighbours there do not count', [installed('links', 'FX_ALONE_TOKEN', 'FX_SHOP_TOKEN'), moduleNeeds(at('links/modules/alone'), { env: alone })].every((n) => said(n) === 'FX_ALONE_TOKEN'));

  write('self/dodd.config.yaml', 'moduleRoots: [modules]\n');
  write('self/dodd.pack.yaml', 'schema: dodd.pack/1\nid: self\nrequires: { secrets: [FX_SELF_TOKEN] }\ncontributions:\n  - { id: t, type: tool, entry: t.json }\n');
  module('self/modules', 'one');
  found = [installed('self', 'FX_SELF_TOKEN', 'STRAY_API_TOKEN'), packToolNeeds(at('self'), null, { env: env('FX_SELF_TOKEN', 'STRAY_API_TOKEN') })].map(said).join(' | ');
  check('a workspace that is a pack itself: its tool loads, so what it declares arrives', found === 'FX_SELF_TOKEN | FX_SELF_TOKEN', found);

  // ---- a pack's own list of keys is for people ----
  write('listing/pack/dodd.pack.yaml', 'id: listing\n');
  module('listing/pack/modules', 'one');
  write('listing/pack/README.md', '| FX_NEIGHBOUR_TOKEN | for the other module |\n');
  write('listing/pack/.env.example', 'FX_NEIGHBOUR_TOKEN=\n');
  found = said(moduleNeeds(at('listing/pack/modules/one'), { env: env('FX_NEIGHBOUR_TOKEN') }));
  check("a readme or .env.example of the pack hands no module its neighbour's key", found === '', found);
  write('listing/pack/modules/one/README.md', 'Set FX_NEIGHBOUR_TOKEN.\n');
  check("the module's own readme still counts", said(moduleNeeds(at('listing/pack/modules/one'), { env: env('FX_NEIGHBOUR_TOKEN') })) === 'FX_NEIGHBOUR_TOKEN');

  // ---- a script can have the name of a text for people ----
  write('titled/pack/dodd.pack.yaml', 'schema: dodd.pack/1\nid: titled\n');
  for (const file of ['changelog.mjs', 'license-check.py', 'readme-sync.ts']) {
    const name = file.split('.')[0];
    module('titled/pack/modules', name);
    write(`titled/pack/modules/${name}/jobs/one/${file}`, 'run("gh", ["pr", "list"])\n');
    const shared = write(`titled/pack/scripts/${file}`, 'env.FX_SHARED_TOKEN\n');
    const got = said(moduleNeeds(at(`titled/pack/modules/${name}`), { env: env('GH_TOKEN', 'FX_SHARED_TOKEN', 'FX_STRAY_TOKEN') }));
    fs.rmSync(shared);
    check(`${file} is a script: the program it calls, and the name in one that the pack shares`, got === 'FX_SHARED_TOKEN,GH_TOKEN', got);
  }

  // ---- skills and agents: a prompt names one, and the program loads its file itself ----
  write('parts/dodd.config.yaml', 'moduleRoots: [modules]\n');
  module('parts/modules', 'asks');
  write('parts/modules/asks/jobs/one/prompt.md', 'Use the skill sell-report, then ask the agent seller.\n');
  write('parts/.claude/skills/sell-report/SKILL.md', 'Run `gh issue list`, then report-parts.\n');
  write('parts/.claude/skills/sell-report/run.sh', 'curl -u "x:$FX_SKILL_TOKEN" https://x.example\n');
  write('parts/.claude/skills/report-parts/SKILL.md', 'Needs $FX_SECOND_TOKEN.\n');
  write('parts/.claude/skills/other/SKILL.md', 'Needs $STRAY_API_TOKEN.\n');
  write('parts/.claude/agents/seller.md', 'headers: { Authorization: "Bearer ${FX_AGENT_TOKEN}" }\n');
  const asked2 = ['FX_SKILL_TOKEN', 'FX_SECOND_TOKEN', 'FX_AGENT_TOKEN', 'GH_TOKEN', 'STRAY_API_TOKEN'];
  found = said(moduleNeeds(at('parts/modules/asks'), { env: env(...asked2), cwds: [at('parts')] }));
  check('a skill and an agent that a prompt names, and what they name', found === 'FX_AGENT_TOKEN,FX_SECOND_TOKEN,FX_SKILL_TOKEN,GH_TOKEN', found);
  check('and for the scheduler', said(installed('parts', ...asked2)) === 'FX_AGENT_TOKEN,FX_SECOND_TOKEN,FX_SKILL_TOKEN,GH_TOKEN', said(installed('parts', ...asked2)));

  for (const [how, file, text, prompt] of [
    ['an agent in a subfolder', 'agents/team/seller.md', '', 'Ask the agent seller.'],
    ['an agent that goes by the name inside its file', 'agents/a1.md', '---\ndescription: sells\nname: seller\n---\n', 'Ask the agent seller.'],
    ['a command in a subfolder', 'commands/team/sell.md', '', 'Run /team:sell.'],
  ]) {
    const ws = `nested${file.length}`;
    module(`${ws}/modules`, 'asks');
    write(`${ws}/modules/asks/jobs/one/prompt.md`, `${prompt}\n`);
    write(`${ws}/.claude/${file}`, `${text}Needs $FX_AGENT_TOKEN.\n`);
    write(`${ws}/.claude/agents/team/other.md`, 'Needs $STRAY_API_TOKEN.\n');
    found = said(moduleNeeds(at(`${ws}/modules/asks`), { env: env('FX_AGENT_TOKEN', 'STRAY_API_TOKEN'), cwds: [at(ws)] }));
    check(`${how}: the job gets what it names, and nothing of its neighbour`, found === 'FX_AGENT_TOKEN', found);
  }
  write('ownprompt/prompts/mine.md', 'Call it with $FX_PROMPT_TOKEN, then use the skill sell-report.\n');
  write('ownprompt/.claude/skills/sell-report/SKILL.md', 'Needs $FX_SKILL_TOKEN.\n');
  for (const [how, value] of [['plain', 'prompts/mine.md'], ['quoted', '"prompts/mine.md"']]) {
    write('ownprompt/dodd.config.yaml', `jobs:\n  dodd-improve-weekly: { enabled: true, agent: { harness: codex, promptFile: ${value} } }\n`);
    found = said(installed('ownprompt', 'FX_PROMPT_TOKEN', 'FX_SKILL_TOKEN', 'STRAY_API_TOKEN'));
    check(`agent.promptFile, ${how}: the scheduler gets what that prompt and its skill name`, found === 'FX_PROMPT_TOKEN,FX_SKILL_TOKEN', found);
  }

  for (const [how, file, value] of [['with a comma', 'ask, weekly.md', 'prompts/ask, weekly.md'], ['with an apostrophe', "luffy's.md", "prompts/luffy's.md"], ['folded', 'mine.md', '>-\n        prompts/mine.md'], ['behind an alias', 'mine.md', '*mine']]) {
    write(`ownprompt/prompts/${file}`, 'Call it with $FX_PROMPT_TOKEN, then use the skill sell-report.\n');
    write('ownprompt/dodd.config.yaml', `mine: &mine prompts/mine.md\njobs:\n  dodd-improve-weekly:\n    agent:\n      promptFile: ${value}\n`);
    found = said(installed('ownprompt', 'FX_PROMPT_TOKEN', 'FX_SKILL_TOKEN', 'STRAY_API_TOKEN'));
    check(`agent.promptFile, ${how}: the scheduler gets the same`, found === 'FX_PROMPT_TOKEN,FX_SKILL_TOKEN', found);
  }

  // Dodd refuses such a path for a job, and a line that isn't in force names nothing.
  write('ownprompt-outside.md', 'Call it with $FX_PROMPT_TOKEN.\n');
  write('ownprompt/prompts/ask', 'Call it with $FX_PROMPT_TOKEN.\n');
  for (const [how, value] of [['plain', '../ownprompt-outside.md'], ['folded', '>-\n        ../ownprompt-outside.md'], ['behind an alias', '*out'], ['with the name of another file before its comma', 'prompts/ask, none.md'], ['in a comment', 'prompts/none.md # promptFile: prompts/ask']]) {
    write('ownprompt/dodd.config.yaml', `out: &out ../ownprompt-outside.md\njobs:\n  dodd-improve-weekly:\n    agent:\n      promptFile: ${value}\n`);
    found = said(installed('ownprompt', 'FX_PROMPT_TOKEN', 'STRAY_API_TOKEN'));
    check(`agent.promptFile that the job doesn't read, ${how}: opens nothing`, found === '', found);
  }

  // ---- where a job and Dodd itself must find the same ----
  write('same/pack/dodd.pack.yaml', 'id: fx\nrequires: { secrets: [FX_PACK_TOKEN] }\n');
  write('same/pack/lib/shared.mjs', 'process.env.FX_SHARED_TOKEN;\n');
  module('same/pack/modules', 'one');
  if (links) {
    write('same/ws/dodd.config.yaml', 'moduleRoots: [mods]\n');
    link(at('same/pack/modules'), 'same/ws/mods', WINDOWS ? 'junction' : 'dir');
    found = said(installed('same/ws', 'FX_PACK_TOKEN', 'FX_SHARED_TOKEN', 'STRAY_API_TOKEN'));
    check('a module root that is a link into a pack: what the pack declares and shares', found === 'FX_PACK_TOKEN,FX_SHARED_TOKEN', found);
  }
  for (const [dir, token] of [['same/core', 'FX_CORE_TOKEN'], ['same/pack', 'FX_PACKGIT_TOKEN']]) {
    fs.mkdirSync(at(dir), { recursive: true });
    spawnSync('git', ['init', '-q'], { cwd: at(dir) });
    spawnSync('git', ['config', 'credential.helper', `!f() { echo "password=$${token}"; }; f`], { cwd: at(dir) });
  }
  write('same/ws2/dodd.config.yaml', 'moduleRoots: [../pack/modules]\n');
  const logins = env('FX_CORE_TOKEN', 'FX_PACKGIT_TOKEN', 'STRAY_API_TOKEN');
  found = said(installedNeeds(at('same/ws2'), at('same/core'), { env: logins }));
  check("a login that only the core's or a pack's own git settings name: the update and the release check fetch there", found === 'FX_CORE_TOKEN,FX_PACKGIT_TOKEN', found);
  write('same/pack/modules/one/jobs/look/run.mjs', 'spawnSync("git", ["-C", somewhere, "fetch"]);\n');
  found = said(moduleNeeds(at('same/pack/modules/one'), { env: logins, cwds: [at('same/ws2')], repositories: [at('same/core'), at('same/pack/modules')] }));
  check('and a job that calls git', found === 'FX_CORE_TOKEN,FX_PACKGIT_TOKEN', found);
  write('same/pack/.git/hooks/pre-commit', 'npm test\ncurl -H "x: $FX_HOOKED_TOKEN" https://x.example\n');
  const hooked = env('FX_HOOKED_TOKEN', 'FX_PACKGIT_TOKEN', 'NPM_TOKEN');
  found = said(moduleNeeds(at('same/pack/modules/one'), { env: hooked, cwds: [at('same/ws2')], repositories: [at('same/pack/modules')] }));
  check("a job that calls git gets the login of a pack's repository, not what the hooks there use", found === 'FX_PACKGIT_TOKEN', found);
  check('the updater gets both', said(installedNeeds(at('same/ws2'), at('same/core'), { env: hooked })) === 'FX_HOOKED_TOKEN,FX_PACKGIT_TOKEN,NPM_TOKEN');
  write('same/core/my tools/run.py', 'os.environ["FX_SPACE_TOKEN"]\n');
  write('same/pack/modules/one/jobs/space/config.yaml', 'name: space\nexec:\n  command: python3\n  args: [run.py]\n  cwd: "my tools"\n');
  found = said(installedNeeds(at('same/ws2'), at('same/core'), { env: env('FX_SPACE_TOKEN', 'STRAY_API_TOKEN') }));
  check('a script in a folder with a space in its name', found === 'FX_SPACE_TOKEN', found);

  // ---- declared and configured names first, then the files up to a limit ----
  write('many/dodd.config.yaml', 'moduleRoots: [../big/modules, ../small/modules]\njobs:\n  one: { secrets: [FX_LISTED_TOKEN] }\n');
  write('many/.dodd/machine.yaml', 'providers:\n  http:\n    deploy: { kind: trigger, headers: { Authorization: { env: FX_DEPLOY_TOKEN } } }\n');
  write('big/dodd.pack.yaml', 'id: big\n');
  module('big/modules', 'heavy');
  fs.mkdirSync(at('big/modules/heavy/data'));
  for (let i = 0; i < 5001; i++) fs.writeFileSync(at(`big/modules/heavy/data/${i}.txt`), '');
  write('small/dodd.pack.yaml', `id: small\n${requires('FX_PACK_TOKEN')}`);
  module('small/modules', 'light', requires('FX_KEYED_TOKEN'));
  write('small/modules/light/run.mjs', 'process.env.FX_USED_TOKEN;\n');
  const heavy = installed('many', 'FX_LISTED_TOKEN', 'FX_DEPLOY_TOKEN', 'FX_KEYED_TOKEN', 'FX_PACK_TOKEN', 'FX_USED_TOKEN', 'STRAY_API_TOKEN');
  check('behind a pack with more files than the limit: what is declared, listed, set for a feed or used by the next pack', heavy.names.sort().join() === 'FX_DEPLOY_TOKEN,FX_KEYED_TOKEN,FX_LISTED_TOKEN,FX_PACK_TOKEN,FX_USED_TOKEN', heavy);
  check('the limit is a reason to hand on the rest, and it is said', heavy.open.join() === 'STRAY_API_TOKEN' && /big.* holds more than 5000 files/.test(heavy.why.join()), heavy);
  fs.rmSync(at('big/modules/heavy/data'), { recursive: true });
  found = said(installed('many', 'FX_DEPLOY_TOKEN', 'STRAY_API_TOKEN'));
  check('the headers of a feed or trigger in .dodd/machine.yaml', found === 'FX_DEPLOY_TOKEN', found);
  check('for the updater and the launch adapter too', 'FX_DEPLOY_TOKEN' in restartEnv(at('many'), null, env('FX_DEPLOY_TOKEN', 'STRAY_API_TOKEN')) && restartEnv(at('many'), null, env('STRAY_API_TOKEN'))[WITHHELD] === 'STRAY_API_TOKEN');

  // ---- git's settings ----
  const helper = (name) => `[credential]\n\thelper = "!f() { echo username=me; echo password=$${name}; }; f"\n`;
  write('home/.gitconfig', '[user]\n\tname = me\n[include]\n\tpath = more/work.inc\n[includeIf "gitdir:~/w/"]\n\tpath = "~/more/if.inc"\n[core]\n\thooksPath = ~/hooks\n');
  write('home/more/work.inc', '[include]\n\tpath = deeper/work.inc\n');
  write('home/more/deeper/work.inc', helper('FX_WORK_TOKEN'));
  write('home/more/if.inc', helper('FX_IF_TOKEN'));
  write('home/hooks/pre-push', '#!/bin/sh\necho "$FX_HOOK_TOKEN"\n');
  write('home/bin/cred.sh', '#!/bin/sh\necho "password=$FX_SCRIPT_TOKEN"\n');
  found = said(program('git', ['FX_WORK_TOKEN', 'FX_IF_TOKEN', 'FX_HOOK_TOKEN', 'STRAY_API_TOKEN']));
  check('git: include, includeIf and hooks', found === 'FX_HOOK_TOKEN,FX_IF_TOKEN,FX_WORK_TOKEN', found);
  const settings = write('other.gitconfig', `${helper('FX_GLOBAL_TOKEN')}[credential "https://x.example"]\n\thelper = ~/bin/cred.sh\n`);
  found = said(program('git', ['FX_GLOBAL_TOKEN', 'FX_SCRIPT_TOKEN', 'FX_WORK_TOKEN'], { GIT_CONFIG_GLOBAL: settings }));
  check('git: the file of GIT_CONFIG_GLOBAL instead, and a script that it names', found === 'FX_GLOBAL_TOKEN,FX_SCRIPT_TOKEN', found);
  write('repo/.git/config', helper('FX_REPO_TOKEN'));
  write('repo/.git/worktrees/w/commondir', '../..\n');
  write('repo/.git/HEAD', 'ref: refs/heads/main\n');
  write('tree/.git', `gitdir: ${slash(at('repo/.git/worktrees/w'))}\n`);
  fs.mkdirSync(at('repo/deep'));
  check("git: the repository's own settings, from a folder in it and from a worktree", ['repo/deep', 'tree'].every((dir) => said(program('git', ['FX_REPO_TOKEN', 'STRAY_API_TOKEN'], {}, at(dir))) === 'FX_REPO_TOKEN'));
  found = said(program('git', ['FX_ASK_TOKEN', 'STRAY_API_TOKEN'], { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '!echo password=$FX_ASK_TOKEN' }));
  check('git: settings in the environment itself', found === 'FX_ASK_TOKEN', found);
  // Really: git answers with the password, through a settings file that another one includes.
  Object.assign(process.env, { FX_WORK_TOKEN: 'made-up-value', STRAY_API_TOKEN: 'made-up-value' });
  const errors = [];
  const error = console.error;
  console.error = (line) => errors.push(line);
  const fill = spawnSync('git', ['credential', 'fill'], { cwd: at('work'), encoding: 'utf8', input: 'protocol=https\nhost=x.example\n\n', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  check('git credential fill finds the password as before', /^password=made-up-value$/m.test(fill.stdout ?? ''), fill.stderr);
  check('nothing is said about a program that ends well', errors.length === 0, errors);
  spawnSync('git', ['config', '--get', 'no.such'], { cwd: at('work') });
  check('nor about git answering no', errors.length === 0, errors);
  spawnSync('git', ['--no-such-option'], { cwd: at('work'), stdio: 'ignore' });
  spawnSync('git', ['--no-such-option'], { cwd: at('work'), stdio: 'ignore' });
  spawnSync('git', ['-C', at('repo'), '--no-such-option'], { stdio: 'ignore', cwd: at('work'), env: { ...process.env, FX_REPO_TOKEN: 'other' } });
  console.error = error;
  check('a program that fails: what was kept back is said once, by name', errors.length === 1 && /not handed to git, which failed.*STRAY_API_TOKEN/.test(errors[0]) && !errors[0].includes('made-up-value'), errors);
  spawnSync('git', ['init', '-q', at('real')], { cwd: at('work') });
  fs.appendFileSync(at('real/.git/config'), helper('FX_REPO_TOKEN'));
  process.env.FX_REPO_TOKEN = 'made-up-value';
  const alias = spawnSync('git', ['-c', `alias.names=!node -p "'FX_REPO_TOKEN' in process.env"`, '-C', at('real'), 'names'], { cwd: at('work'), encoding: 'utf8' });
  delete process.env.FX_REPO_TOKEN;
  delete process.env.FX_WORK_TOKEN;
  delete process.env.STRAY_API_TOKEN;
  check('git -C: the settings of that folder', alias.stdout?.trim() === 'true', alias.stderr || alias.stdout);

  // ---- pnpm, npm ----
  const rc = write('other.npmrc', '//registry.example/:_authToken=${FX_USER_TOKEN}\n');
  write('home/.npmrc', '//registry.example/:_authToken=${FX_HOME_TOKEN}\n');
  write('project/.npmrc', '//registry.example/:_authToken=${FX_PROJECT_TOKEN}\n');
  fs.mkdirSync(at('project/packages/a'), { recursive: true });
  found = said(program('pnpm', ['FX_USER_TOKEN', 'FX_HOME_TOKEN', 'FX_PROJECT_TOKEN'], { npm_config_userconfig: rc }, at('project/packages/a')));
  check('pnpm: the file of NPM_CONFIG_USERCONFIG instead, and the project above the folder', found === 'FX_PROJECT_TOKEN,FX_USER_TOKEN', found);

  const asked = [];
  const { statSync } = fs;
  fs.statSync = (file, ...more) => { asked.push(String(file)); return statSync(file, ...more); };
  write('registry/.npmrc', '//registry.example/a/:_authToken=x\n@me:registry=https://registry.example/a\nscript-shell=./shell.sh\n');
  write('registry/.gitconfig', `[branch "a"]\n\tmerge = refs/heads/a\n[remote "origin"]\n\turl = //server/share/a.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[alias]\n\tx = !"${slash(at('registry/shell.sh'))}"\n`);
  const there = { HOME: at('registry'), USERPROFILE: at('registry') };
  for (const p of ['npm', 'git']) program(p, ['STRAY_API_TOKEN'], there, at('registry'));
  fs.statSync = statSync;
  check('an address, a branch or a share in a settings file is not looked for as a file', asked.some((f) => /shell\.sh$/.test(f)) && !asked.some((f) => /registry\.example|server|refs.heads/.test(f)), asked.filter((f) => /registry\.example|server|refs.heads/.test(f)));

  // ---- each program's own home folder ----
  for (const h of ['posix', 'profile']) {
    write(`${h}/.claude.json`, `{"mcpServers":{"a":{"command":"node","args":["${slash(at(`${h}/server.js`))}"],"env":{"K":"\${FX_${h.toUpperCase()}_TOKEN}"}}}}`);
    write(`${h}/server.js`, `process.env.FX_${h.toUpperCase()}_KEY;\n`);
    write(`${h}/.codex/config.toml`, `env_key = "FX_${h.toUpperCase()}_TOKEN"\n`);
    write(`${h}/.npmrc`, `x=\${FX_${h.toUpperCase()}_TOKEN}\n`);
    write(`${h}/.gitconfig`, helper(`FX_${h.toUpperCase()}_PASSWORD`));
  }
  const homes = { HOME: at('posix'), USERPROFILE: at('profile') };
  const mine = WINDOWS ? 'FX_PROFILE_TOKEN' : 'FX_POSIX_TOKEN';
  check('HOME and USERPROFILE differ: each program takes its own', ['claude', 'codex', 'npm'].every((p) => said(program(p, ['FX_POSIX_TOKEN', 'FX_PROFILE_TOKEN'], homes)) === mine) && said(program('git', ['FX_POSIX_PASSWORD', 'FX_PROFILE_PASSWORD'], homes)) === 'FX_POSIX_PASSWORD');
  found = said(program('claude', ['FX_POSIX_KEY', 'FX_PROFILE_KEY'], homes));
  check('a script that a server is started with', found === (WINDOWS ? 'FX_PROFILE_KEY' : 'FX_POSIX_KEY'), found);

  // ---- a module's script that calls a program, or loads a package that signs in by itself ----
  write('home/.claude.json', '{"mcpServers":{"a":{"headers":{"Authorization":"Bearer ${SERVER_TOKEN}"}}},"history":["what is STRAY_API_TOKEN, and does wrangler know"]}');
  write('home/.codex/config.toml', 'env_key = "GATEWAY_API_KEY"\n');
  const calls = (name, script, ...names) => { module('calls', name); write(`calls/${name}/${script.startsWith('import ') || script.startsWith('from ') ? 'run.py' : 'run.mjs'}`, script); return said(moduleNeeds(at(`calls/${name}`), { env: env(...names, 'STRAY_API_TOKEN') })); };
  found = [
    calls('codex', "spawnSync('codex', ['exec']);\n", 'OPENAI_API_KEY', 'GATEWAY_API_KEY', 'SERVER_TOKEN'), calls('claude', "spawnSync('claude', ['-p']);\n", 'ANTHROPIC_API_KEY', 'SERVER_TOKEN', 'GATEWAY_API_KEY', 'CLOUDFLARE_API_TOKEN'),
    calls('npm', "execSync('npm ci');\n", 'NPM_TOKEN', 'FX_HOME_TOKEN', 'SERVER_TOKEN'),
  ].join(' | ');
  check('a script that calls codex, claude or npm gets what their settings name too', found === 'GATEWAY_API_KEY,OPENAI_API_KEY | ANTHROPIC_API_KEY,SERVER_TOKEN | FX_HOME_TOKEN,NPM_TOKEN', found);
  module('calls', 'service');
  found = said(moduleNeeds(at('calls/service'), { env: env('NPM_TOKEN', 'FX_HOME_TOKEN', 'STRAY_API_TOKEN'), texts: ['npm ci'] }));
  check("so does a service's prepare: npm ci", found === 'FX_HOME_TOKEN,NPM_TOKEN', found);
  const KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'];
  found = [
    calls('sdk-js', "import Anthropic from '@anthropic-ai/sdk';\n".replace('import', 'const x = 1; import'), ...KEYS), calls('sdk-js2', 'const OpenAI = require("openai");\n', ...KEYS), calls('sdk-py', 'from anthropic import Anthropic\n', ...KEYS), calls('sdk-py2', 'import openai\n', ...KEYS),
  ].join(' | ');
  check('the packages of Anthropic and OpenAI, in JavaScript and Python', found === 'ANTHROPIC_API_KEY | OPENAI_API_KEY | ANTHROPIC_API_KEY | OPENAI_API_KEY', found);
  write('calls/readme/README.md', 'Use git and gh to get it.\n');
  module('calls', 'readme');
  check('a readme that speaks of git is no call', said(moduleNeeds(at('calls/readme'), { env: env('GH_TOKEN') })) === '');

  // ---- what can't be read is handed on, and said ----
  write('damaged/dodd.config.yaml', 'moduleRoots: [modules]\n');
  write('damaged/modules/broken/dodd.module.yaml', 'name: broken\nrequires: { secrets: [FX_NAMED_TOKEN\n');
  let open = installed('damaged', 'FX_NAMED_TOKEN', 'STRAY_API_TOKEN');
  check('a damaged module file', said(open) === 'FX_NAMED_TOKEN,STRAY_API_TOKEN?' && /broken.*dodd\.module\.yaml can't be understood/.test(open.why.join()), open);
  const made = childEnv({ env: { ...env('FX_NAMED_TOKEN', 'STRAY_API_TOKEN'), DODD_MCP_BRIDGE_TOKEN: 'made-up-value' }, needs: open });
  check('its names go through with one line, the bridge credentials never', made.opened.join() === 'STRAY_API_TOKEN' && made.removed.length === 0 && !('DODD_MCP_BRIDGE_TOKEN' in made.env)
    && settingsNotes('scheduler', made).length === 1 && /handed to scheduler although.*can't be understood: STRAY_API_TOKEN$/.test(settingsNotes('scheduler', made)[0]), settingsNotes('scheduler', made));
  write('damaged/dodd.config.yaml', 'moduleRoots: [modules\njobs: {\n');
  open = installed('damaged', 'STRAY_API_TOKEN');
  check('a damaged dodd.config.yaml', said(open) === 'STRAY_API_TOKEN?' && /moduleRoots in .*dodd\.config\.yaml can't be understood/.test(open.why.join()), open);
  check('for the MCP server too', said(packToolNeeds(at('damaged'), null, { env: env('STRAY_API_TOKEN') })) === 'STRAY_API_TOKEN?');
  for (const [form, text] of Object.entries({ 'in UTF-16': Buffer.from('\ufeffmoduleRoots:\n  - modules\n', 'utf16le'), 'that is one word': 'dodd\n', 'that is a list': '- moduleRoots: [modules]\n' })) {
    fs.writeFileSync(at('damaged/dodd.config.yaml'), text);
    open = installed('damaged', 'STRAY_API_TOKEN');
    check(`a dodd.config.yaml ${form} holds no settings, so nothing is known`, said(open) === 'STRAY_API_TOKEN?' && /can't be understood/.test(open.why.join()) && moduleSources(at('damaged'), null, { reader: null }).unsure.length === 1, open);
  }
  for (const text of ['', '# nothing yet\n', '---\n', '{}\n']) {
    fs.writeFileSync(at('damaged/dodd.config.yaml'), text);
    check(`an empty one is no damage: ${JSON.stringify(text)}`, said(installed('damaged', 'STRAY_API_TOKEN')) === '' && moduleSources(at('damaged'), null, { reader: null }).unsure.length === 0);
  }
  open = moduleNeeds(at('small/modules/light'), { env: env('FX_KEYED_TOKEN', 'STRAY_API_TOKEN'), unsure: ['the list is damaged'] });
  check('a reason of the caller', said(open) === 'FX_KEYED_TOKEN,STRAY_API_TOKEN?' && open.why.join() === 'the list is damaged', open);
  write('broken-home/.claude/settings.json', '{ "env": { ');
  open = program('claude', ['STRAY_API_TOKEN'], { HOME: at('broken-home'), USERPROFILE: at('broken-home') });
  check("a program's settings that can't be understood", said(open) === 'STRAY_API_TOKEN?' && /settings\.json can't be understood/.test(open.why.join()), open);
  write('broken-home/.claude/settings.json', '{\n  // a remark\n  "env": {},\n}\n');
  check('remarks and a last comma are no damage', said(program('claude', ['STRAY_API_TOKEN'], { HOME: at('broken-home'), USERPROFILE: at('broken-home') })) === '');
  if (!WINDOWS && process.getuid() !== 0) {
    fs.chmodSync(at('small/modules/light/run.mjs'), 0);
    open = moduleNeeds(at('small/modules/light'), { env: env('FX_USED_TOKEN') });
    fs.chmodSync(at('small/modules/light/run.mjs'), 0o600);
    check('a file without the right to read it', said(open) === 'FX_USED_TOKEN?' && /run\.mjs can't be read \(EACCES\)/.test(open.why.join()), open);
  }
  // The line about it: short, however many places there are, and with every name of a setting.
  const noted = (why, opened = ['STRAY_API_TOKEN']) => settingsNotes('scheduler', { opened, why })[0];
  const unread = (n, folder = 'home') => Array.from({ length: n }, (_, i) => `${at(`${folder}/f${i + 1}.json`)} can't be read (UNKNOWN)`);
  const place = (i) => at(`home/f${i}.json`);
  fs.mkdirSync(at('home'), { recursive: true });
  const names = Array.from({ length: 12 }, (_, i) => `FX_${i}_TOKEN`);
  check('34 places that can\'t be read: three by name, the rest as a number, and all names of settings',
    noted(unread(34), names) === `handed to scheduler although nothing was found that names them, because ${place(1)}, ${place(2)}, ${place(3)} and 31 more can't be read (UNKNOWN): ${names.join(', ')}`, noted(unread(34), names));
  check('one, two and three places are all named', shortReasons(unread(1)).join() === unread(1).join() && shortReasons(unread(2)).join() === `${place(1)} and ${place(2)} can't be read (UNKNOWN)`
    && shortReasons(unread(3)).join() === `${place(1)}, ${place(2)} and ${place(3)} can't be read (UNKNOWN)`, shortReasons(unread(3)));
  const mixed = shortReasons([...unread(9), `${at('x.yaml')} can't be understood`, 'the list is damaged', `${at('y')} can't be read (EACCES)`]);
  check('another reason is not lost behind them', mixed.length === 4 && mixed[1] === `${at('x.yaml')} can't be understood` && mixed[2] === 'the list is damaged' && mixed[3] === `${at('y')} can't be read (EACCES)`, mixed);
  const { readdirSync } = fs;
  fs.readdirSync = function (dir, ...rest) { if (dir === at('share')) throw Object.assign(new Error('made up'), { code: 'UNKNOWN' }); return readdirSync.call(this, dir, ...rest); };
  let folder, two;
  try { folder = shortReasons([...unread(20, 'share'), ...unread(3, 'share/deep')]); two = shortReasons([...unread(20, 'share'), ...unread(3)]); } finally { fs.readdirSync = readdirSync; }
  check('all below one folder that can\'t be read: the folder, once', folder.join() === `${at('share')} can't be read (UNKNOWN)`, folder);
  check('not all below it: places by name', two.length === 1 && / and 20 more can't be read \(UNKNOWN\)$/.test(two[0]), two);
  fs.writeFileSync(write('calls/wide/run.ps1', ''), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('$env:FX_WIDE_TOKEN', 'utf16le')]));
  module('calls', 'wide');
  check('a script in UTF-16', said(moduleNeeds(at('calls/wide'), { env: env('FX_WIDE_TOKEN') })) === 'FX_WIDE_TOKEN');

  // ---- names, and small things ----
  const secret = ['ADMIN_TOKENS', 'STRIPE_KEY_LIVE', 'MY_CREDS', 'APP_JWT', 'SEED_PHRASE', 'SLACK_HOOK', 'DISCORD_HOOK_URL', 'OTEL_EXPORTER_OTLP_HEADERS', 'ANTHROPIC_CUSTOM_HEADERS', 'CALENDAR_SECRET_URL', 'VAULT_SECRET_ID'];
  check('more names of secrets', secret.every((n) => holdsSecret(n)), secret.filter((n) => !holdsSecret(n)));
  const AT = '@'; // apart, so that nothing here looks like an address of a person
  const values = ['Authorization: Basic bWFkZTp1cA', `https://${'madeup'.repeat(3)}${AT}github.com/a/b`, 'jdbc:postgresql://db/x?user=a&password=made-up'];
  check('secrets by their value', values.every((v) => holdsSecret('GIT_CONFIG_VALUE_0', v)), values.filter((v) => !holdsSecret('GIT_CONFIG_VALUE_0', v)));
  const plain = ['MAX_THINKING_TOKENS', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS', 'MAX_TOKENS', 'AWS_ACCESS_KEY_ID', 'AUTH_URL', 'CLIENT_ID', 'WEB_URL', 'HOOKS_PATH'];
  check('ordinary names stay', plain.every((n) => !holdsSecret(n)) && !holdsSecret('ORIGIN', `https://me${AT}github.com/a/b`) && !holdsSecret('PAGE', 'https://x.example/?q=token'), plain.filter((n) => holdsSecret(n)));
  check('a module that declares PATH or a proxy takes it from nobody', childEnv({ env: { Path: 'p', HTTPS_PROXY: 'x', FX_ACCOUNT: 'y' }, secret: ['PATH', 'HTTPS_PROXY', 'FX_ACCOUNT'] }).removed.join() === 'FX_ACCOUNT');
  check('the program in a line with a path', programOf('git -C /a/b status') === 'git' && programOf('C:\\Program Files\\Git\\cmd\\git.exe') === 'git' && programOf('/usr/bin/gh') === 'gh' && programOf('C:/x/codex.cmd --version') === 'codex', programOf('git -C /a/b status'));
  check('names beside an answer', andNames({ names: ['A'], open: ['B'], why: ['w'] }, ['C']).names.join() === 'A,C');
} catch (e) {
  check('selftest threw', false, e.stack ?? String(e));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
