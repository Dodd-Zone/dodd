// Turn this machine's paths and name into placeholders in text that leaves it: a PR
// body, release notes, a GitHub comment. Used where Dodd writes outward text from
// local command output (release.mjs --prepare/--finish, wt land). The leak scan
// (ops/scripts/lib/leak-rules.mjs) is the check after it; this is the fix before it.
//
//   redactLocal(text, { roots: [[<org folder>, '<org>'], [<checkout>, '<checkout>']] })
//
// In order: each root (longest first; either slash, doubled backslashes as in JSON,
// git-bash /c/ form, any case on Windows), the temp folder (<tmp>), the home folder
// (<home>), any other C:\Users\<n>, /Users/<n> or /home/<n> (<home>), and the host
// name as a whole word (<host>). What follows a root stays, so <org>\dodd-core\x
// still reads as a path. Pure apart from the os defaults, which callers can pass.
import os from 'node:os';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// After a path: a separator (the rest of the path), or anything that cannot be part
// of a file name, so <org>\dodd does not eat <org>\dodd-core. A full stop that ends a sentence, or three dots, is no part of one.
const END = '(?=[\\\\/]|[^\\w.~-]|\\.+(?![\\w.~-])|$)';
const GENERIC = /^(<[^>]+>|you|user|username|runner|me|name|public|default|[a-z]|name~\d)$/i;

/** A regex source matching `p` in every spelling a tool may print it. */
function pathPattern(p) {
  const parts = String(p).split(/[\\/]+/).filter(Boolean);
  if (!parts.length) return null;
  const sep = '[\\\\/]+';
  const drive = /^[A-Za-z]:$/.test(parts[0]) ? parts[0][0] : null;
  const rest = parts.slice(drive ? 1 : 0).map(esc).join(sep);
  if (drive) return `(?:${drive}:${sep}|/${drive}/)${rest}${END}`;
  return `/${rest}${END}`;
}

/**
 * `text` with local paths and the host name replaced. opts: roots [[path, placeholder]],
 * tmp, home, host (default: this machine's; '' turns one off).
 */
export function redactLocal(text, { roots = [], tmp = os.tmpdir(), home = os.homedir(), host = os.hostname() } = {}) {
  let out = String(text ?? '');
  const all = [...roots, [tmp, '<tmp>'], [home, '<home>']]
    .filter(([p, ph]) => p && ph && String(p).split(/[\\/]+/).filter(Boolean).length >= 2)
    .sort((a, b) => String(b[0]).length - String(a[0]).length);
  for (const [p, ph] of all) {
    const src = pathPattern(p);
    if (src) out = out.replace(new RegExp(src, 'gi'), ph);
  }
  // Any other user folder (another account, the 8.3 short form of this one).
  out = out.replace(/(\b[A-Za-z]:[\\/]+[Uu][Ss][Ee][Rr][Ss][\\/]+|(?<![\w.~/:-])\/(?:[A-Za-z]\/)?(?:Users|home)\/)([A-Za-z0-9._~-]+)/g, (m, _pre, name) => (GENERIC.test(name) ? m : '<home>'));
  if (host && host.length > 3 && host.toLowerCase() !== 'localhost') out = out.replace(new RegExp(`(?<![\\w.-])${esc(host)}(?![\\w-])`, 'gi'), '<host>');
  return out;
}
