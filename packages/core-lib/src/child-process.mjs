// Every program Dodd starts is started here, so that it gets the settings it needs and no secret that is
// somebody else's (docs/configuration.md, "What a started program gets").
//
//   import { spawn, spawnSync, execFile, execFileSync } from "@dodd/core-lib/child-process";
//
// They take what node:child_process takes, and two options of their own:
//   program   which program it is, when the command does not say it (a path from a setting, a script of node)
//   needs     names the program needs besides its own: a list, or an answer of child-needs.mjs
//
// The rule: an inherited variable whose name says that it holds a secret stays out, unless it belongs to the
// program, the program's own configuration names it, or `needs` lists it. A value the caller sets in `env`
// itself, so one that differs from this process's own, is the caller's choice and goes through. A name that the
// caller picked out of its own environment on purpose belongs in `needs`.
// Names count the same in upper and lower case, as on Windows.
//
// On Windows a program that is started by its name alone comes from PATH and never from the current folder, which can
// be somebody else's repository. git, gh, pnpm, the agents and Dodd's own scripts hand that on; a job's own command, a
// pack's program and a typed command don't get it from Dodd. `foreign: true` says so where the name would mislead: a job
// can call pnpm, and a pack's tool runs with Dodd's Node.
//
// Plain ESM without dependencies: scripts load it before an install. child-process.selftest.mjs in ops/scripts
// fails for a file that starts programs another way.
import * as cp from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { BRIDGE, holdsSecret, installedNeeds, programNeeds, reserved, shortReasons, TOOLS } from "./child-needs.mjs";
import { asWithoutDodd, onlyFromPath } from "./program-paths.mjs";

export { andNames, holdsSecret, installedNeeds, moduleNeeds, packToolNeeds, reserved, RESERVED_PREFIXES } from "./child-needs.mjs";
/** Set for the dashboard and the scheduler: the names that were taken out when Dodd started, for a run's log. */
export const WITHHELD = "DODD_WITHHELD_NAMES";
/**
 * Set for the dashboard: the switches that the supervisor turned off for it alone, because their work is a process of its own.
 * What the dashboard starts gets neither them nor this list, so a Dodd that is started that way runs everything again.
 */
export const OFF_FOR_WEB = "DODD_OFF_FOR_WEB";
/** The only names that count in it: whatever else a shell put there hides nothing. */
const WEB_SWITCHES = ["DODD_SCHEDULER", "DODD_MCP_HTTP"];

// Windows reads it from the process that starts the program, so it has to stand here and not only in the child's environment.
onlyFromPath();

/** Dodd's own scripts: they call git, gh and pnpm in turn. */
const DODD_SCRIPT = ["git", "gh", "npm"];
/** What every program needs, also when a module declares it as its own. */
const ORDINARY = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES.*|USER|USERNAME|LOGNAME|SHELL|LANG|LANGUAGE|LC_.*|TZ|TERM|.*_PROXY|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR))$/;

/** The program behind a command: `C:\…\gh.exe` and `gh auth status` (a shell's line) are both gh. */
export function programOf(command) {
  const text = String(command ?? "").trim();
  const file = /^"([^"]+)"/.exec(text)?.[1] ?? /^.*?\.(?:exe|cmd|bat|com|ps1)(?=\s|$)/i.exec(text)?.[0] ?? (/^(?:[a-z]:)?\\|^[a-z]:\//i.test(text) ? text : text.split(/\s/)[0]);
  return path.win32.basename(file).replace(/\.(?:exe|cmd|bat|com|ps1)$/i, "").toLowerCase();
}

/** Environments that are finished: made by childEnv or wholeEnv, so a start does not look at them again. */
const finished = new WeakSet();
const upper = (names) => new Set([...names].map((n) => n.toUpperCase()));

/**
 * The environment for a program, and the names (never values) that were taken out of it.
 * `opened`: names that nobody asked for and that are handed on all the same, because of `why`: a place that could
 * have named them can't be read.
 * `secret`: names that hold a secret although they don't look like it, such as another module's declared ones.
 * `inherited`: a value that differs from it was set by the caller and stays; without it everything counts as inherited.
 * `foreign`: a job or a pack chose the program, so what it starts in turn finds its programs as without Dodd.
 */
export function childEnv({ env = process.env, program = "", needs = [], secret = [], cwd = process.cwd(), inherited = null, foreign = false } = {}) {
  const own = inherited && Object.fromEntries(Object.entries(inherited).map(([k, v]) => [k.toUpperCase(), v]));
  const given = Symbol.iterator in needs ? { names: [...needs], open: [], why: [] } : needs;
  const needed = upper(given.names);
  const listed = upper(secret);
  const programs = (program === "dodd" ? DODD_SCRIPT : [program]).filter((p) => Object.hasOwn(TOOLS, p));
  const forWeb = new Set([OFF_FOR_WEB, ...(env[OFF_FOR_WEB] ?? "").split(",").filter((name) => WEB_SWITCHES.includes(name))]);
  const out = {};
  const doubtful = [];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const key = name.toUpperCase();
    if (forWeb.has(key) && !(own && own[key] !== value)) continue;
    const free = needed.has(key) || !((listed.has(key) && !ORDINARY.test(key)) || holdsSecret(name, value))
      || (own && !BRIDGE.test(key) && own[key] !== value);
    if (free) out[name] = value;
    else doubtful.push(name);
  }
  const wanted = doubtful.length && programs.length ? programNeeds(programs, doubtful, { env, cwd }) : { names: [], open: [], why: [] };
  const named = upper(wanted.names);
  const open = upper([...given.open, ...wanted.open]);
  const opened = [];
  const removed = [];
  for (const name of doubtful) {
    const key = name.toUpperCase();
    if (named.has(key)) out[name] = env[name];
    else if (open.has(key) && !reserved(key)) { out[name] = env[name]; opened.push(name); } else if (!reserved(key)) removed.push(name);
  }
  if (programs.length && !foreign) onlyFromPath(out, env);
  else asWithoutDodd(out);
  finished.add(out);
  return { env: out, removed: removed.sort(), opened: opened.sort(), why: opened.length ? [...new Set([...given.why, ...wanted.why])] : [] };
}

/** The sentences a log gets about an environment: [] when nothing was kept back and everything could be read. All names of settings, but not every place that can't be read. */
export function settingsNotes(who, { removed = [], opened = [], why = [] }, because = "nothing names them for it") {
  return [
    ...(opened.length ? [`handed to ${who} although nothing was found that names them, because ${shortReasons(why).join("; ")}: ${opened.join(", ")}`] : []),
    ...(removed.length ? [`not handed to ${who}, because ${because}: ${removed.join(", ")}`] : []),
  ];
}

/**
 * A whole environment, for the two cases that are no other program: Dodd starting itself (the new process
 * hands on what its own children need), and a command that a person typed in a shell of their own.
 */
export function wholeEnv(env = process.env) {
  const out = asWithoutDodd({ ...env });
  finished.add(out);
  return out;
}

/** The names that were kept back go along, so that the logs of the Dodd which is started can say them. */
export function withWithheld(env, removed) {
  const names = new Set([...(env[WITHHELD] ?? "").split(",").filter(Boolean), ...removed]);
  if (names.size) env[WITHHELD] = [...names].join(",");
  return env;
}

/** For a program that starts Dodd (the updater, a pack's launcher): its own calls, and what that Dodd needs. Dodd sets its Windows setting itself once it runs. */
export function restartEnv(workspace, coreRoot, env = process.env) {
  const made = childEnv({ env, program: "dodd", needs: installedNeeds(workspace, coreRoot, { env }), foreign: true });
  for (const line of settingsNotes("what starts Dodd", { ...made, removed: [] })) say(line);
  return withWithheld(made.env, made.removed);
}

// ---- starting programs ---------------------------------------------------------------------
const said = new Set();
/** One line on standard error, once in this process. */
function say(line) {
  if (said.has(line)) return;
  said.add(line);
  console.error(`[dodd] ${line}`);
}

/** The folder git works in: `git -C <folder>`, also behind other options. */
function gitFolder(args, cwd) {
  let folder = cwd;
  for (let i = 0; i < args.length && String(args[i]).startsWith("-"); i++) {
    if (args[i] === "-C" && args[i + 1]) folder = path.resolve(String(folder ?? "."), args[i + 1]);
    if (/^(?:-C|-c|--git-dir|--work-tree|--namespace|--super-prefix|--config-env)$/.test(args[i])) i++;
  }
  return folder;
}

/** The options for node, and `failed`, which names what was kept back once the program has failed; undefined when there is nothing to say. */
function prepared(command, args, options) {
  const { program, needs, foreign, ...rest } = options ?? {};
  if (rest.env && finished.has(rest.env)) return { options: rest };
  const name = program ?? (command === process.execPath ? "dodd" : programOf(command));
  const cwd = name === "git" ? gitFolder(args, rest.cwd) : rest.cwd;
  const made = childEnv({ env: rest.env ?? process.env, program: name, needs, cwd, foreign, inherited: process.env });
  const who = name === "dodd" ? "a script of Dodd" : name;
  for (const line of settingsNotes(who, { ...made, removed: [] })) say(line);
  // Only for programs that sign in somewhere: for `ps` it would say nothing.
  const tells = made.removed.length > 0 && (name === "dodd" || Object.hasOwn(TOOLS, name) || needs !== undefined);
  return { options: { ...rest, env: made.env }, failed: tells ? (code) => {
    // git ends with 1 as a plain answer, such as "there is a difference" or "no such setting".
    if (name !== "git" || code !== 1) settingsNotes(`${who}, which failed`, { removed: made.removed }).forEach(say);
  } : undefined };
}
const split = (args, options) => (Array.isArray(args) ? [args, options] : [[], args ?? options]);
/** Listens for a bad end of a program that runs beside this one. Only a message hangs on it, so a stand-in in a test, which has no events, is fine too. */
function watched(child, failed) {
  if (failed) child?.once?.("exit", (code) => { if (code) failed(code); });
  return child;
}

export function spawn(command, args, options) {
  const [list, opts] = split(args, options);
  const p = prepared(command, list, opts);
  return watched(cp.spawn(command, list, p.options), p.failed);
}
export function spawnSync(command, args, options) {
  const [list, opts] = split(args, options);
  const p = prepared(command, list, opts);
  const result = cp.spawnSync(command, list, p.options);
  if (result.status) p.failed?.(result.status);
  return result;
}
export function execFileSync(command, args, options) {
  const [list, opts] = split(args, options);
  const p = prepared(command, list, opts);
  try {
    return cp.execFileSync(command, list, p.options);
  } catch (e) {
    p.failed?.(e.status);
    throw e;
  }
}
export function execFile(command, args, options, callback) {
  const done = [args, options, callback].find((a) => typeof a === "function");
  const [list, opts] = split(typeof args === "function" ? [] : args, typeof options === "function" ? undefined : options);
  const p = prepared(command, list, opts);
  return watched(cp.execFile(command, list, p.options, done), p.failed);
}
// promisify(execFile) answers { stdout, stderr }, as node's own does.
execFile[promisify.custom] = (command, args, options) => {
  const [list, opts] = split(args, options);
  const p = prepared(command, list, opts);
  const answer = promisify(cp.execFile)(command, list, p.options);
  watched(answer.child, p.failed);
  return answer;
};
