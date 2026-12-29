// Where a program is that Dodd starts by one fixed way: Windows PowerShell by its full path, and gh as PATH names it.
// Plain ESM with only Node's own modules: scripts load it before an install. Two files keep a copy of their own, and
// child-process.selftest.mjs compares them: update.mjs (windowsPowerShell) also runs as a lone file, and
// release-fetch.mjs (findGh) is copied as one file. Types: program-paths.d.mts.
import fs from "node:fs";
import path from "node:path";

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
