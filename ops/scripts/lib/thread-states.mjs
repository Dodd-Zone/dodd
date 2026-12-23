// What the threads of a stalled command do (update-acceptance.mjs, Linux only). The run waits for a command
// inside spawnSync, so it can only stop it at its limit; this watcher runs beside it and, shortly before that
// limit, writes the states of every thread of the command and its children, from which the cause can be read:
//
//   node ops/scripts/lib/thread-states.mjs <pid of the run> <limit in ms> <folder>   -> <folder>/stall-<pid>.txt
//
// A thread's `wchan` is the kernel function it sleeps in. Main thread and V8Worker threads all in futex_do_wait
// with no processor time used: they wait for each other (nodejs/node#54918, lib/no-background-compile.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isMainModule } from '../../../packages/core-lib/src/is-main.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { return `(${e.code})`; } };
/** The fields of /proc/<pid>/stat after the name, which may hold spaces and brackets: [state, ppid, ...]. */
const statOf = (file) => { const s = read(file); return s.slice(s.lastIndexOf(')') + 2).split(' '); };

/** { pid: [child pids] } of every process now. */
function childrenByParent() {
  const out = new Map();
  for (const n of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    const parent = Number(statOf(`/proc/${n}/stat`)[1]);
    if (parent) out.set(parent, [...(out.get(parent) ?? []), Number(n)]);
  }
  return out;
}

/** The threads of `pid` and of the processes below it, as text. */
export function threadStates(pid, children = childrenByParent()) {
  let threads = [];
  try { threads = fs.readdirSync(`/proc/${pid}/task`); } catch { return `process ${pid}: gone\n`; }
  const lines = threads.map((t) => {
    const dir = `/proc/${pid}/task/${t}`;
    const stat = statOf(`${dir}/stat`);
    return `  ${t} ${read(`${dir}/comm`)} state=${stat[0]} wchan=${read(`${dir}/wchan`)} ticks=${Number(stat[11]) + Number(stat[12])}`;
  });
  return `process ${pid}: ${read(`/proc/${pid}/cmdline`).replaceAll('\0', ' ')}\n${lines.join('\n')}\n${(children.get(pid) ?? []).map((c) => threadStates(c, children)).join('')}`;
}

/** Watch the children of `parent` until it ends; one that lives for most of `limitMs` gets its file, once. */
async function watch(parent, limitMs, dir) {
  const after = Math.max(limitMs / 2, limitMs - 10_000);
  const seen = new Map(); // child pid -> when it was first seen, or null once written
  for (;;) {
    await sleep(Math.min(1000, limitMs / 10));
    if (process.ppid !== parent) return;
    const children = childrenByParent();
    const now = (children.get(parent) ?? []).filter((pid) => pid !== process.pid);
    for (const pid of [...seen.keys()]) if (!now.includes(pid)) seen.delete(pid);
    for (const pid of now) {
      if (!seen.has(pid)) seen.set(pid, Date.now());
      const since = seen.get(pid);
      if (since === null || Date.now() - since < after) continue;
      seen.set(pid, null);
      try { fs.writeFileSync(path.join(dir, `stall-${pid}.txt`), threadStates(pid, children)); } catch { return; /* the run's folder is gone */ }
    }
  }
}

if (isMainModule(import.meta.url)) await watch(Number(process.argv[2]), Number(process.argv[3]), process.argv[4]);
