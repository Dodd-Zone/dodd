// Where a program is that Dodd starts by one fixed way: Windows PowerShell by its full path, and gh as PATH names it.
// Every other program that is started by its name alone, such as git, comes from PATH too (onlyFromPath).
// Plain ESM with only Node's own modules: scripts load it before an install. Two files keep a copy of their own, and
// child-process.selftest.mjs compares them: update.mjs (windowsPowerShell, onlyFromPath) also runs as a lone file, and
// release-fetch.mjs (findGh) is copied as one file. Types: program-paths.d.mts.
import fs from "node:fs";
import path from "node:path";

/**
 * Windows looks for a program in the current folder before PATH, unless this variable is there. Node and cmd.exe read
 * it too. Any value counts, so Dodd's own says who set it.
 */
const ONLY_PATH = "NoDefaultCurrentDirectoryInExePath";
const BY_DODD = "dodd";
const nameIn = (env) => Object.keys(env).find((k) => k.toUpperCase() === ONLY_PATH.toUpperCase());

/** Has a program that is started by its name alone looked for in PATH only. What `given` says about it already stays, also an undefined value. */
export function onlyFromPath(env = process.env, given = env, platform = process.platform) {
  if (platform === "win32" && nameIn(given) === undefined) env[ONLY_PATH] = BY_DODD;
  return env;
}

/** Takes out what onlyFromPath set: a job, a pack's program or a typed command finds its programs as it does without Dodd. */
export function asWithoutDodd(env) {
  const name = nameIn(env);
  if (name !== undefined && env[name] === BY_DODD) delete env[name];
  return env;
}

/** The full path of Windows PowerShell. Without SystemRoot and WINDIR it is the usual folder. */
export const windowsPowerShell = () =>
  path.win32.join(process.env.SystemRoot || process.env.WINDIR || "C:\\Windows", "System32\\WindowsPowerShell\\v1.0\\powershell.exe");

/**
 * The absolute path of gh from PATH's absolute entries, the current folder left out; null when there is none.
 * On Windows only a gh.exe counts, because a .cmd file needs a shell.
 */
export function findGh({ env = process.env, platform = process.platform, cwd = process.cwd() } = {}) {
  const win = platform === "win32";
  const impl = win ? path.win32 : path.posix;
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
  const absolute = (d) => (win ? /^([A-Za-z]:[\\/]|\\\\[^\\/])/.test(d) : d.startsWith("/"));
  const here = impl.resolve(cwd);
  for (const raw of (key ? env[key] : "").split(impl.delimiter)) {
    const d = raw.trim().replace(/^"(.*)"$/, "$1");
    if (!d || !absolute(d)) continue;
    const dir = impl.resolve(d);
    if (win ? dir.toLowerCase() === here.toLowerCase() : dir === here) continue;
    const p = impl.join(dir, win ? "gh.exe" : "gh");
    try {
      if (fs.statSync(p).isFile()) {
        if (!win) fs.accessSync(p, fs.constants.X_OK);
        return p;
      }
    } catch { /* not here */ }
  }
  return null;
}

/**
 * How gh is started where the current folder has no meaning for it: `{ command, cwd }`, the same folder every time
 * (Node's own), and on Windows gh's full path. A gh that is not found stays a plain "gh", so the start fails as before.
 */
export function ghStart(env = process.env) {
  return { command: (process.platform === "win32" && findGh({ env })) || "gh", cwd: path.dirname(process.execPath) };
}
