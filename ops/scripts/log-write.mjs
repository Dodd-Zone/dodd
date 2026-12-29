// `dodd log write`: save a session log without the MCP server, by the rules of its tool session_log_write.
// The maintenance dispatcher runs under bare Node; the MCP package's loader runs the shared code, as in task-get.
import path from 'node:path';
import { spawnSync } from '../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { commandHelp, usageProblem } from './lib/command-options.mjs';

const argv = process.argv.slice(2);
/** What was typed for an option, or undefined; twice is an error. */
function opt(name) {
  const at = argv.flatMap((a, i) => (a === name ? [i + 1] : []));
  if (at.length > 1) throw new Error(`dodd: ${name} is given more than once, so it is not valid for \`dodd log\`. Nothing was changed.`);
  return argv[at[0]];
}
function read() {
  const say = (text) => { throw new Error(`dodd: ${text} for \`dodd log\`. Nothing was changed.`); };
  const problem = usageProblem('log', argv);
  if (problem) throw new Error(problem);
  if (argv.includes('--')) say('nothing can follow --: it is not valid');
  if (argv[0] !== 'write') say(`${argv[0] && !argv[0].startsWith('-') ? `unknown word ${argv[0]}` : 'the word write is missing, or not the first one'}: it is not valid`);
  const file = opt('--file');
  if (!file) say('--file is missing, so it is not valid');
  if (!process.env.DODD_HOME?.trim()) say('no workspace is named (--ws <folder>, or DODD_HOME), so it is not valid');
  return { file: path.resolve(file), task: opt('--task'), if_version: opt('--if-version'), kind: opt('--kind'),
    session_id: opt('--session'), home: opt('--home'), slug: opt('--slug'), date: opt('--date') };
}

let given;
try { given = read(); } catch (e) { console.error(`${e.message}\n\n${commandHelp('log')}`); }
if (!given) process.exitCode = 2;
else {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/session-log-cli.ts', JSON.stringify(given)], {
    cwd: fileURLToPath(new URL('../../services/mcp/', import.meta.url)),
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.status === null) console.error(`dodd: the save was ended before it was done (${result.signal ?? result.error?.message}). Run the same command again: if the log is there already, it stays.`);
  process.exitCode = result.status ?? 1;
}
