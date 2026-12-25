// Run a child process with the terminal's stdin (so it can still ask a person)
// while its stdout and stderr go both to this terminal, as they arrive, and into
// a string the caller can keep. upgrade.mjs uses it so the upgrade log holds
// what each migration printed, not only "migrations: done".

import { spawn } from '../../../packages/core-lib/src/child-process.mjs';

/** Resolves to { status, output }. `write` (default: this process's stdout and
 *  stderr) receives each chunk as it comes. */
export function runTee(cmd, args, { cwd, env, write } = {}) {
  return new Promise((resolve) => {
    const chunks = [];
    const child = spawn(cmd, args, { cwd, env, stdio: ['inherit', 'pipe', 'pipe'] });
    const take = (stream, to) => (data) => {
      const s = data.toString('utf8');
      chunks.push(s);
      (write ?? ((t) => to.write(t)))(s, stream);
    };
    child.stdout.on('data', take('stdout', process.stdout));
    child.stderr.on('data', take('stderr', process.stderr));
    child.on('error', (e) => resolve({ status: 1, output: `${chunks.join('')}${e.message}\n` }));
    child.on('close', (code) => resolve({ status: code ?? 1, output: chunks.join('') }));
  });
}
