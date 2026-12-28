// Which tests can a change affect? A graph of "this file uses that file" over the tracked files of a repository, read from the
// source text, and the set of files behind each test. Nothing here knows this repository: the list of tests, the folders with
// web routes and the aliases come from the caller (lib/ci-tests.mjs). No dependency, no build step, no network.
//
// What counts as "uses" (each one only adds files, so a doubt makes a test run, never skip):
//   - import, export from, require and import() of a relative file (one that is not beside the file: from its package's folder), of a workspace package (its "exports") or of an alias ("@/");
//   - a string that names a tracked file, from the file's own folder, any folder above it, or the root: a script that is
//     started, a fixture that is read. Neighbouring strings are also joined (path.join(ROOT, "a", "b.mjs"));
//   - a string that names a folder, when the file lists folders (readdir, glob) or puts a name behind it in a template
//     (`../styles/${name}.css`): then every file below that folder. A single
//     word counts only behind a constant in capitals (path.join(ROOT, "docs")): "docs" alone is mostly a word of a fixture;
//     the caller says in which files strings count (tests and their helpers): product code names files it only offers.
//     A folder of fixtures counts without the listing: a test hands it to the code that lists it;
//   - in product code, a string that names a file of its own package that is not text for people: the data and the scripts
//     it reads or starts by path (a stylesheet it serves, a JSON catalog);
//   - a web address ("/api/x", `${base}/tasks/${id}`) that a route file answers, for the callers that pass `routes`.
// What it cannot see: a path put together from variables, and what a program outside the repository reads. The caller names
// those by hand (`also`), and a changed file that no test reaches makes the caller run everything ("unknown file").
import path from 'node:path';

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEXT = /\.(?:[cm]?[jt]s|[jt]sx|css|json|sh|ps1|bat|cmd|ya?ml)$/;
const ENDS = ['', '.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.cjs', '/index.ts', '/index.tsx', '/index.mjs', '/index.js'];
const LISTS_FOLDERS = /\b(?:readdir(?:Sync)?|opendir(?:Sync)?|glob(?:Sync)?|cpSync|ls-files|walk\w*|listFiles)\b/;

const join = (...parts) => path.posix.normalize(path.posix.join(...parts)).replace(/^\.\//, '').replace(/\/$/, '');

/** What one source text mentions: { imports, words, rooted, built, folders, urls }. Pure, so a caller can keep it per content hash. */
export function mentions(file, text) {
  const out = { imports: [], words: [], rooted: [], built: [], folders: false, urls: [] };
  if (!TEXT.test(file)) return out;
  // Whole-line comments only: they name many files that the code never touches.
  const src = text.replace(/^[ \t]*(?:\/\/|\*|\/\*).*$/gm, '');
  if (/\.css$/.test(file)) {
    for (const m of src.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)) out.imports.push(m[1]);
    return out;
  }
  if (CODE.test(file)) {
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire(?:\.resolve)?\s*\(\s*)["']([^"'\n]+)["']/g)) out.imports.push(m[1]);
    out.folders = LISTS_FOLDERS.test(src);
  }
  const words = new Set();
  // Strings, and runs of strings with only commas between them, which path.join() would put together.
  for (const run of src.matchAll(/(["'])(?:(?!\1)[^\\\n]|\\.)*\1(?:\s*,\s*(["'])(?:(?!\2)[^\\\n]|\\.)*\2)*/g)) {
    const parts = [...run[0].matchAll(/(["'])((?:(?!\1)[^\\\n]|\\.)*)\1/g)].map((m) => m[2]);
    for (const p of parts) words.add(p);
    for (let n = 2; n <= Math.min(parts.length, 6); n++) if (parts.slice(0, n).every((p) => /^[\w@.()[\]-]+(?:\/[\w@.()[\]-]+)*$/.test(p))) words.add(parts.slice(0, n).join('/'));
  }
  // Template strings: the plain part after the last ${...}, and what a shell line names.
  for (const m of src.matchAll(/`([^`]*)`/g)) for (const p of m[1].split(/\$\{[^}]*\}/)) for (const w of p.split(/[\s"'=]+/)) if (w.includes('/') || w.includes('.')) words.add(w.replace(/^\/+/, ''));
  for (const w of [...words]) if (/\s/.test(w)) for (const x of w.split(/\s+/)) words.add(x);
  // `../styles/${name}.css`: any file of that folder.
  for (const m of src.matchAll(/["'`}\s]((?:\.{1,2}\/|[\w@.-]+\/)[\w@./-]*\/)\$\{/g)) out.built.push(m[1]);
  if (out.folders) for (const m of src.matchAll(/\b[A-Z][A-Z0-9_]*\s*,\s*["']([\w.-]+)["']/g)) out.rooted.push(m[1]);
  out.words = [...words].filter((w) => w.length > 1 && w.length < 200 && /^[\w@./()[\]-]+$/.test(w) && !/^[./]+$/.test(w));
  const urls = new Set();
  for (const m of src.matchAll(/["'`}](\/[^"'`\s?#\\]*)/g)) urls.add(m[1].replace(/\$\{[^}]*\}?/g, '*'));
  // The page that a click leads to: waitForURL("**/review?item=*"), or page.url() held against /\/activity\?type=job$/.
  for (const m of src.matchAll(/["'`]\*\*(\/[^"'`\s?#\\*]+)/g)) urls.add(m[1]);
  for (const m of src.matchAll(/(?:waitForURL\(|page\.url\(\),\s*)\/\^?((?:\\\/[\w-]+)+)/g)) urls.add(m[1].replaceAll('\\', ''));
  out.urls = [...urls].filter((u) => /^\/[\w*[\]-]*(?:\/[\w.*[\]-]+)*\/?$/.test(u));
  return out;
}

/** The target of a package's "exports" for a subpath ("." or "./x"), as Node picks it; undefined when it has none. */
export function exportTarget(pkg, sub) {
  const plain = (t) => {
    while (t && typeof t === 'object') t = Array.isArray(t) ? t[0] : t.import ?? t.default ?? t.types ?? Object.values(t)[0];
    return t;
  };
  const e = pkg.exports;
  if (typeof e === 'string') return sub === '.' ? e : undefined;
  if (e && typeof e === 'object') {
    if (sub in e) return plain(e[sub]);
    if (sub === '.' && !Object.keys(e).some((k) => k.startsWith('.'))) return plain(e);
    const key = Object.keys(e).filter((k) => k.split('*').length === 2 && sub.length >= k.length && sub.startsWith(k.split('*')[0]) && sub.endsWith(k.split('*')[1]))
      .sort((a, b) => b.indexOf('*') - a.indexOf('*') || b.length - a.length)[0];
    if (key) return plain(e[key])?.replaceAll('*', sub.slice(key.indexOf('*'), sub.length - (key.length - key.indexOf('*') - 1)));
    return undefined;
  }
  return sub === '.' ? pkg.main ?? 'src/index' : sub;
}

/** The address pattern of a route file below `folder`: "(x)" folders do not show, "[id]" is one part, "[...id]" the rest. */
function routePattern(file, folder) {
  const parts = file.slice(folder.length + 1).split('/').slice(0, -1).filter((p) => !/^\(.*\)$/.test(p));
  const re = parts.map((p) => (/^\[\[?\.\.\./.test(p) ? '(?:/.*)?' : /^\[/.test(p) ? '/[^/]+' : `/(?:${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')}|\\*)`)).join('');
  return new RegExp(`^${re || '/'}/?$`);
}
/** An address that ends in a variable ("/tasks*" for `/tasks${query}`, "/packs/*") can stand for that text alone or for any address that starts with it. */
function startsLike(url, file, folder) {
  const start = /^(\/[\w-]+.*?)\*+$/.exec(url)?.[1];
  if (!start || start.includes('*')) return false;
  const address = file.slice(folder.length).split('/').slice(0, -1).filter((p) => !/^\(.*\)$/.test(p)).join('/');
  return address === start || address.startsWith(start.endsWith('/') ? start : `${start}/`);
}

/**
 * The graph over `files` (repo-relative paths with "/"): { files, uses(file), behind(entries, { pages }) }.
 *   read(file)      its text; mention(file) may replace mentions() with a remembered answer
 *   aliases         { "@/": "apps/web/" } : an import prefix and the folder it stands for
 *   routes          [{ folder, api, page }]: a folder of route files; `api` and `page` are the file names that answer an address
 */
export function createGraph({ files, read, mention = (f) => mentions(f, read(f)), aliases = {}, routes = [] }) {
  const has = new Set(files);
  const folders = new Set();
  for (const f of has) for (let d = path.posix.dirname(f); d !== '.' && !folders.has(d); d = path.posix.dirname(d)) folders.add(d);
  const packages = new Map();
  for (const f of has) {
    if (path.posix.basename(f) !== 'package.json') continue;
    try {
      const json = JSON.parse(read(f));
      if (json.name) packages.set(json.name, { dir: path.posix.dirname(f) === '.' ? '' : path.posix.dirname(f), json });
    } catch { /* not a package: its importers then stay unresolved */ }
  }
  const code = (p) => {
    for (const e of ENDS) if (has.has(p + e)) return p + e;
    const other = p.replace(/\.js$/, '.ts').replace(/\.mjs$/, '.mts');
    return has.has(other) ? other : has.has(`${other}x`) ? `${other}x` : null;
  };
  const fromImport = (file, spec) => {
    if (spec.startsWith('.')) return code(join(path.posix.dirname(file), spec));
    for (const [prefix, folder] of Object.entries(aliases)) if (spec.startsWith(prefix) && file.startsWith(folder)) return code(join(folder, spec.slice(prefix.length)));
    const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    const pkg = packages.get(name);
    if (!pkg) return null;
    const target = exportTarget(pkg.json, spec === name ? '.' : `.${spec.slice(name.length)}`);
    return target ? code(join(pkg.dir, target)) : null;
  };
  const known = new Map();
  const roots = new Set([...packages.values()].map((p) => p.dir).filter(Boolean));
  /** The folder of the package that <file> is in, with a "/" at the end; null outside every package. */
  const packageOf = (file) => {
    for (let d = path.posix.dirname(file); d !== '.'; d = path.posix.dirname(d)) if (roots.has(d)) return `${d}/`;
    return null;
  };
  /** What <file> uses directly: { imports, named, own }: `named` the files and folders ("a/b/") its strings name, `own` those files of its own package. */
  const uses = (file) => {
    if (known.has(file)) return known.get(file);
    const imports = new Set();
    const out = new Set();
    const m = mention(file);
    const beside = packageOf(file);
    for (const s of m.imports) {
      // `node -e "import('./lib/a.ts')"` in a test: the program starts in the package's folder, not beside the test.
      // Outside every package there is no such folder, and the text is mostly a sample (knowledge-guard.selftest.mjs).
      const f = fromImport(file, s) ?? (beside && s.startsWith('./') ? code(join(beside, s)) : null);
      if (f) imports.add(f);
    }
    const above = [];
    for (let d = path.posix.dirname(file); ; d = path.posix.dirname(d)) { above.push(d === '.' ? '' : d); if (d === '.') break; }
    for (const w of [...m.words, ...(m.built ?? [])]) {
      const clean = w.replace(/^(?:\.\/)+/, '');
      const named = clean.includes('/') || /\.\w+$/.test(clean);
      const folder = m.built?.includes(w) || /(?:^|\/)fixtures?(?:\/|$)/.test(clean) || (m.folders && (clean.includes('/') || m.rooted.includes(clean)));
      for (const base of above) {
        const p = join(base, clean);
        if (p.startsWith('..')) continue;
        if (named && has.has(p)) { out.add(p); break; }
        if (folder && folders.has(p)) { out.add(`${p}/`); break; }
      }
    }
    imports.delete(file);
    out.delete(file);
    const home = CODE.test(file) ? packageOf(file) : null; // the script lines of a package.json start everything
    const own = [...out].filter((f) => home && f.startsWith(home) && !f.endsWith('/') && !/(?:\.md|(?:^|\/)(?:package|tsconfig)\.json)$/.test(f));
    known.set(file, { imports, named: out, own });
    return known.get(file);
  };
  const table = routes.map((r) => ({ ...r, list: [...has].filter((f) => f.startsWith(`${r.folder}/`) && (r.api.test(path.posix.basename(f)) || r.page.test(path.posix.basename(f)))).map((f) => ({ file: f, api: r.api.test(path.posix.basename(f)), re: routePattern(f, r.folder) })) }));
  const answered = new Map();
  /** The route files that answer an address; `api` picks the kind. */
  const routeFiles = (url, api) => {
    const key = `${api} ${url}`;
    if (!answered.has(key)) answered.set(key, table.flatMap((r) => r.list.filter((x) => x.api === api && (x.re.test(url) || startsLike(url, x.file, r.folder))).map((x) => x.file)));
    return answered.get(key);
  };
  /**
   * Every file and folder behind the entries, the entries included: a Map from each to the file that brought it in (null for an
   * entry), so that chain() can say why. `strings(file)`: whether the names in that file's strings count (default: in the
   * entries only); `folders(file, folder)`: the same for the names of folders. With `apiCalls`, an address that an API route answers
   * adds that route's file: a page that calls /api/x stands on it.
   */
  const behind = (entries, { strings = (f) => entries.includes(f), folders: lists = strings, apiCalls = false } = {}) => {
    const seen = new Map(entries.map((f) => [f, null])); // each file with the one that brought it in
    const queue = [...seen.keys()];
    for (let i = 0; i < queue.length; i++) {
      const f = queue[i];
      if (f.endsWith('/') || !has.has(f)) continue;
      const u = uses(f);
      const next = [...u.imports, ...[...u.named].filter((n) => (n.endsWith('/') ? lists(f, n) : strings(f))), ...(strings(f) ? [] : u.own), ...(apiCalls ? mention(f).urls.flatMap((url) => routeFiles(url, true)) : [])];
      for (const n of next) if (!seen.has(n)) { seen.set(n, f); queue.push(n); }
    }
    return seen;
  };
  /** The page files for the addresses that these files name. */
  const pagesNamedIn = (list) => [...new Set(list.filter((f) => has.has(f)).flatMap((f) => mention(f).urls).flatMap((u) => routeFiles(u, false)))];
  return { files: has, uses, behind, pagesNamedIn, packages, text: read };
}

/** What in a map from behind() stands for a changed file: the file, or a folder above it ("a/b/"); null when nothing does. */
export function reached(set, file) {
  if (set.has(file)) return file;
  for (let d = path.posix.dirname(file); d !== '.'; d = path.posix.dirname(d)) if (set.has(`${d}/`)) return `${d}/`;
  return null;
}

/** The files from an entry of behind() to <file>, for the log. */
export function chain(set, file) {
  const out = [];
  for (let f = reached(set, file); f; f = set.get(f)) out.unshift(f);
  return out;
}
