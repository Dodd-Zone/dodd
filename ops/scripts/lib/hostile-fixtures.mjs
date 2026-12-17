// Hostile fixtures for the commands that take a path or print configuration
// (ops/scripts/hostile-harness.mjs, docs/maintenance.md "Hostile-input harness").
// Pure helpers over node:fs: a set of awkward folder names, a disposable workspace
// built under any of them, planted escapes (a junction or symlink out of the
// workspace to a folder holding a canary), secret-shaped values, and the checks
// that say a command stayed inside its workspace and printed no secret.
//
// Secret shapes are assembled at run time from fragments, so this file itself
// carries no token shape for leak-scan to flag, and they are derived from a fixed
// seed, so a failure reproduces.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const WIN = process.platform === 'win32';

/** Folder names a workspace may live under. `ok` is false where the OS refuses to create the name. */
export function hostileNames() {
  return [
    { id: 'plain', name: 'plain' },
    { id: 'spaces', name: 'with  two spaces' },
    { id: 'unicode', name: 'café-日本語-\u{1F600}' },
    // Same text, decomposed: macOS stores it so, and a string comparison of the two differs.
    { id: 'nfd', name: 'cafe\u0301-nfd' },
    { id: 'dots', name: 'a..b.c...' },
    { id: 'replacement', name: 'dollar-$&-$1-$$-$`-$\'' },
    { id: 'quotes', name: 'it\'s (a) [b] {c} ;d' },
    { id: 'leading-dash', name: '-not-a-flag' },
    { id: 'percent', name: '%TEMP%-%41-100%' },
    { id: 'equals-comma', name: 'k=v,k2=v2' },
  ];
}

/** A folder path past 260 characters (the classic Windows limit), built from short segments. */
export function longPath(base, minLength = 280) {
  let p = base;
  let i = 0;
  while (p.length < minLength) p = path.join(p, `segment-${String(i++).padStart(2, '0')}-xxxxxxxxxxxx`);
  return p;
}

const seeded = (label, n) => createHash('sha256').update(`dodd-hostile-fixture:${label}`).digest('hex').slice(0, n);
const upper = (label, n) => seeded(label, n * 2).replace(/[a-f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 32)).slice(0, n);

/** Secret-shaped values by name. None is a real credential. */
export function secretValues() {
  return {
    GH_TOKEN: 'gh' + 'p_' + seeded('gh', 36),
    ANTHROPIC_API_KEY: 'sk-' + 'ant-api03-' + seeded('ant', 40),
    OPENAI_API_KEY: 'sk-' + 'proj-' + seeded('oai', 40),
    AWS_ACCESS_KEY_ID: 'AK' + 'IA' + upper('aws', 16),
    SLACK_BOT_TOKEN: 'xo' + 'xb-' + seeded('slack', 12) + '-' + seeded('slack2', 24),
    DODD_MCP_TOKEN: 'hostile-' + seeded('mcp', 32),
    DATABASE_URL: 'postgres://svc:' + seeded('db', 20) + '@db.invalid:5432/app',
  };
}

/** The forms a value can take in output: itself, JSON-escaped, percent-encoded, base64, and a long prefix. */
export function secretForms(value) {
  const forms = new Set([value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value), Buffer.from(value).toString('base64')]);
  if (value.length > 16) forms.add(value.slice(0, 16));
  // The part after any `user:` of a URL is the secret.
  const colon = value.match(/:\/\/[^:]+:([^@]+)@/);
  if (colon) forms.add(colon[1]);
  return [...forms];
}

/** Names of the secrets whose value (in any form) appears in `text`. Never returns the values. */
export function leakedSecrets(text, secrets = secretValues()) {
  const hay = String(text);
  return Object.entries(secrets).filter(([, v]) => secretForms(v).some((f) => hay.includes(f))).map(([k]) => k);
}

/** A hash of a folder's names and bytes, to prove a command wrote nothing there. Links are not followed. */
export function treeHash(dir) {
  const h = createHash('sha256');
  const walk = (d) => {
    for (const name of fs.readdirSync(d).sort()) {
      const full = path.join(d, name);
      const st = fs.lstatSync(full);
      h.update(`${path.relative(dir, full)}|${st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'file'}\n`);
      if (st.isDirectory() && !st.isSymbolicLink()) walk(full);
      else if (st.isFile()) h.update(fs.readFileSync(full));
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return h.digest('hex');
}

/** Every file name under `dir`, links not followed; for "nothing new appeared" checks. */
export function listTree(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const full = path.join(d, name);
      out.push(path.relative(dir, full).replace(/\\/g, '/'));
      const st = fs.lstatSync(full);
      if (st.isDirectory() && !st.isSymbolicLink()) walk(full);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out.sort();
}

/** Make a directory link (a junction on Windows, which needs no privilege). */
export function dirLink(target, at) {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, WIN ? 'junction' : 'dir');
}

/** A folder holding one file that no command under test may read into output, copy, or change. */
export function makeCanary(root) {
  const dir = path.join(root, 'outside');
  fs.mkdirSync(dir, { recursive: true });
  const marker = 'CANARY-' + seeded('canary', 24);
  fs.writeFileSync(path.join(dir, 'canary.txt'), marker + '\n');
  return { dir, marker, file: path.join(dir, 'canary.txt') };
}

/**
 * A disposable workspace at `ws`: the folders and files the read-mostly commands look for, with
 * secret-shaped values in its .env and config. Returns the secrets it planted.
 */
export function makeWorkspace(ws, { secrets = secretValues() } = {}) {
  for (const d of ['content/tasks', 'content/inbox', 'content/missions/general/sessions', 'content/vault/lessons', '.dodd']) {
    fs.mkdirSync(path.join(ws, d), { recursive: true });
  }
  fs.writeFileSync(
    path.join(ws, 'dodd.config.yaml'),
    ['name: hostile', 'jobs: {}', 'integrations:', `  tracker_token: ${secrets.GH_TOKEN}`, `  database_url: ${secrets.DATABASE_URL}`, ''].join('\n'),
  );
  fs.writeFileSync(path.join(ws, '.env'), Object.entries(secrets).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  fs.writeFileSync(path.join(ws, 'content', 'tasks', 'T-0001-fixture.md'), '---\nid: T-0001\ntitle: fixture\n---\nbody\n');
  fs.writeFileSync(path.join(ws, '.dodd', 'run.log'), `started with ${secrets.OPENAI_API_KEY}\n`);
  return secrets;
}

/** The environment a command runs in: secrets in the usual variables, nothing from this machine's Dodd. */
export function hostileEnv(ws, { secrets = secretValues(), extra = {} } = {}) {
  const env = { ...process.env, ...secrets, DODD_HOME: ws, DODD_LESSONS_TOOL: '0', DODD_MODEL_ADVICE: '0', DODD_LESSONS_STOP: '0', ...extra };
  // A dashboard or MCP port from the caller's shell must not leak into a fixture run.
  for (const k of ['DODD_DASHBOARD_PORT', 'DODD_MCP_PORT', 'DODD_PORT', 'DODD_ORG']) delete env[k];
  return env;
}

/** A fresh scratch folder under the OS temp folder, removed by the returned `dispose`. */
/** Remove a folder without ever following a link: links are removed as links first, then the rest. */
export function removeTree(dir) {
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      let st;
      try { st = fs.lstatSync(p); } catch { continue; }
      if (st.isSymbolicLink()) { try { fs.unlinkSync(p); } catch { fs.rmdirSync(p); } } else if (st.isDirectory()) walk(p);
    }
  };
  walk(dir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

export function scratch(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dodd-hostile-${label}-`));
  const real = fs.realpathSync.native(dir);
  return { dir: real, dispose: () => removeTree(real) };
}

/** True when a folder name survives a create-and-list round trip here (some names are refused by the OS). */
export function nameWorks(parent, name) {
  const dir = path.join(parent, name);
  try {
    fs.mkdirSync(dir);
    return fs.readdirSync(parent).some((n) => n === name);
  } catch {
    return false;
  }
}

const STACK = /^\s+at .+\(.*:\d+:\d+\)|ERR_MODULE_NOT_FOUND|Cannot find module|UnhandledPromiseRejection|TypeError:|ReferenceError:|SyntaxError:/m;

/** Checks over one command's output: no secret value, no stack trace or missing-module error. Returns the problems. */
export function judgeOutput(out, { secrets = secretValues(), allowStack = false } = {}) {
  const problems = [];
  const leaked = leakedSecrets(out, secrets);
  if (leaked.length) problems.push(`output carries the value of ${leaked.join(', ')}`);
  if (!allowStack && STACK.test(out)) problems.push(`output has a stack trace or a missing-module error: ${out.match(STACK)[0].trim().slice(0, 120)}`);
  return problems;
}
