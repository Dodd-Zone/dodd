// The clock for the check of a long call. A hook that runs into its time limit gives no answer, so a long call is checked
// in a worker thread (this file again), and when no answer comes in time, the call is blocked and says why.
//
// Used by lessons-hook.mjs (Claude Code), codex-hook.mjs and agy-hook.mjs around their whole check of a shell command.
import { MessageChannel, Worker, isMainThread, receiveMessageOnPort, workerData } from "node:worker_threads";

/** From this length on a command is checked against the clock. A shorter one is checked faster than a worker starts. */
const LONG = 4000;
/** And from so many changes of the folder on: each file that follows is looked up in every folder it can be in. */
const MOVES = 5;
const MOVE_RE = /\b(?:cd|pushd|chdir|sl|set-location|push-location)\b/gi;
/** Each word can be a path that is looked up: once for each `-name` of a `find`, and in twice as many folders with each change of the folder. So many lookups are checked against the clock too. */
const LOOKUPS = 2000;
const count = (text, re) => text.match(re)?.length ?? 0;
const lookups = (text, moves) => count(text, /\S+/g) * Math.max(1, count(text, /-i?name\b/g)) * 2 ** moves;
/** Under the time limit of the hook in each program (10 s and more), with room for the start and for a question to GitHub that is still open. */
const ANSWER_MS = 5500;

/** Is this the text of a command that is checked against the clock? */
export function needsClock(command) {
  if (typeof command !== "string") return false;
  if (command.length > LONG) return true;
  const moves = count(command, MOVE_RE);
  return moves >= MOVES || lookups(command, moves) > LOOKUPS;
}

/**
 * What the function `name` of the module `url` answers to `args`, worked out in a worker thread: { value }, { late: true }
 * when there is none after `ms` milliseconds, or null when the worker couldn't work it out: then the caller does it itself.
 * DODD_GUARD_CLOCK_MS makes the time shorter, never longer (for the self-tests).
 */
export function answerInTime(url, name, args, ms = Math.min(ANSWER_MS, Number(process.env.DODD_GUARD_CLOCK_MS) || ANSWER_MS)) {
  try {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const { port1, port2 } = new MessageChannel();
    const { NODE_OPTIONS: _, ...env } = process.env; // what it preloads is loaded once per hook call
    const worker = new Worker(new URL(import.meta.url), { workerData: { asked: { url, name, args }, port: port2, flag }, transferList: [port2], env, argv: process.argv.slice(2), execArgv: [], stdout: true, stderr: true });
    worker.on("error", () => {}); // it counts as not worked out
    const inTime = Atomics.wait(flag, 0, 0, ms) !== "timed-out";
    const answer = receiveMessageOnPort(port1)?.message;
    port1.close();
    worker.terminate();
    if (answer) return "value" in answer ? answer : null;
    return inTime ? null : { late: true };
  } catch {
    return null;
  }
}

if (!isMainThread && workerData?.asked) {
  const { asked, port, flag } = workerData;
  // Not awaited here: that module imports this one, and each would wait for the other.
  import(asked.url)
    .then((module) => port.postMessage({ value: module[asked.name](...asked.args) ?? null }))
    .catch(() => port.postMessage({}))
    .finally(() => {
      Atomics.store(flag, 0, 1);
      Atomics.notify(flag, 0);
    });
}
