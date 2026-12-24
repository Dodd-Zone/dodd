// Every program Dodd starts is started here, so that it gets the settings it needs and no secret that is
// somebody else's (docs/configuration.md, "What a started program gets").
//
//   import { spawn, spawnSync, execFile, execFileSync } from "@dodd/core-lib/child-process";
//
// They take what node:child_process takes, and two options of their own:
//   program   which program it is, when the command does not say it (a path from a setting, a script of node)
//   needs     names the program needs besides its own
//
// The rule: an inherited variable whose name says that it holds a secret stays out, unless it belongs to the
// program (TOOLS), the program's own configuration names it, or `needs` lists it. A value the caller sets in
// `env` itself, so one that differs from this process's own, is the caller's choice and goes through.
// Names count the same in upper and lower case, as on Windows.
//
// Plain ESM without dependencies: scripts load it before an install. child-process.selftest.mjs in ops/scripts
// fails for a file that starts programs another way.
import * as cp from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const BRIDGE = /^(?:DODD|JARVIS)_MCP_BRIDGE_(?:TOKEN|HEADERS)$/i;
/** Dodd's own names: a declaration in a module never opens them. */
export const RESERVED_PREFIXES = Object.freeze(["DODD_MCP_", "DODD_SERVICE_", "DODD_SUPERVISOR_", "DODD_PACK_SERVICE", "JARVIS_MCP_"]);
const reserved = (key) => RESERVED_PREFIXES.some((prefix) => key.startsWith(prefix));
/** Set for the dashboard and the scheduler: the names that were taken out when Dodd started, for a run's log. */
export const WITHHELD = "DODD_WITHHELD_NAMES";

// ---- which names hold a secret -------------------------------------------------------------
/** An address that usually holds its own password, or is the secret itself. */
const SECRET_ADDRESS = /webhook|(?:^|_)dsn$|connection_?string|(?:^|_)(?:database|db|postgres(?:ql)?|mysql|mariadb|mongo(?:db)?|redis|amqp|rabbitmq)_ur[il]$/i;
/** The name of a file, a number, a switch or a login beside a secret. */
const BESIDE_SECRET = /^(?:old)?pwd$|^corepack_enable_|[_-](?:file|path|dir|cmd|command|sock|name|type|mode|method|ttl|expiry|ur[il]|host|port|id|user|enabled|count|limit|max|budget)$|(?:max|min|limit|budget|thinking|output|input|context)\w*tokens$|^google_application_credentials$/i;
const SECRET = /token(?!i[sz])|secret(?!ar)|passw(?!ordless)|passphrase|passcode|pwd|cookie|credential|bearer|authorization|(?:api|access|private|signing|encryption|master)_?key|[_-]keys?$|(?:^|_)auth(?:$|_)|(?:^|_)(?:pass|pw|pin|otp|pat|sas)$/i;
/** user:password@ in an address. A proxy's stays: without it nothing reaches the network. */
const WITH_LOGIN = /^[a-z][a-z0-9+.-]*:\/\/[^\s/@:]*:[^\s/@]+@/i;

/** Whether a variable holds a secret, by its name, or by a login inside its address. */
export function holdsSecret(name, value = "") {
  if (BRIDGE.test(name) || SECRET_ADDRESS.test(name)) return true;
  if (!/proxy$/i.test(name) && WITH_LOGIN.test(value)) return true;
  return !BESIDE_SECRET.test(name) && SECRET.test(name);
}

// ---- which names belong to which program ---------------------------------------------------
const home = (env) => env.HOME || env.USERPROFILE || os.homedir();
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };

/** Claude Code's settings and the MCP servers it starts, those of installed plugins included. */
function claudeFiles(env, cwd) {
  const dir = env.CLAUDE_CONFIG_DIR || path.join(home(env), ".claude");
  const plugins = Object.values(readJson(path.join(dir, "plugins", "installed_plugins.json"))?.plugins ?? {})
    .flat().map((p) => p?.installPath).filter((p) => typeof p === "string");
  return [
    path.join(dir, "settings.json"), path.join(dir, "settings.local.json"), path.join(dir, ".claude.json"), path.join(home(env), ".claude.json"),
    ...[".mcp.json", ".claude/settings.json", ".claude/settings.local.json"].map((f) => path.join(cwd, f)),
    ...plugins.flatMap((p) => [path.join(p, ".mcp.json"), path.join(p, ".claude-plugin", "plugin.json")]),
  ];
}
const codexFiles = (env, cwd) => [path.join(env.CODEX_HOME || path.join(home(env), ".codex"), "config.toml"), path.join(cwd, ".codex", "config.toml")];
function agyFiles(env) {
  const dir = env.AGY_HOME || env.ANTIGRAVITY_HOME || env.GEMINI_HOME || path.join(home(env), ".gemini");
  return ["settings.json", "mcp_config.json", "config/mcp_config.json", "antigravity/mcp_config.json"].map((f) => path.join(dir, f));
}
const gitFiles = (env) => [path.join(home(env), ".gitconfig"), path.join(env.XDG_CONFIG_HOME || path.join(home(env), ".config"), "git", "config")];
const npmFiles = (env, cwd) => [path.join(home(env), ".npmrc"), path.join(cwd, ".npmrc")];

const GH = /^(?:GH|GITHUB)_(?:ENTERPRISE_)?(?:TOKEN|PAT)$|^GITHUB_PERSONAL_ACCESS_TOKEN$/;
const GIT = /^(?:GIT|GCM|SSH)_/;
const NPM = /^(?:NPM|PNPM|YARN|COREPACK_NPM)_|^NODE_AUTH_TOKEN$/;
const AWS = /^AWS_/;
/** `names`: the program's own. `files`: its configuration, which can name more. */
const TOOLS = {
  gh: { names: [GH] },
  // git asks gh for a login where `gh auth setup-git` was run.
  git: { names: [GIT, GH], files: gitFiles },
  // A package can come from a private repository, over git.
  npm: { names: [NPM, GIT], files: npmFiles },
  claude: { names: [/^(?:ANTHROPIC|CLAUDE)_/], files: claudeFiles, cloud: /CLAUDE_CODE_USE_BEDROCK/ },
  codex: { names: [/^(?:OPENAI|AZURE_OPENAI|CODEX)_/], files: codexFiles },
  agy: { names: [/^(?:GEMINI|GOOGLE|ANTIGRAVITY|AGY)_/], files: agyFiles },
  aws: { names: [AWS] },
  wrangler: { names: [/^(?:CLOUDFLARE|CF|WRANGLER)_/] },
};
Object.assign(TOOLS, { pnpm: TOOLS.npm, npx: TOOLS.npm, yarn: TOOLS.npm, corepack: TOOLS.npm, gemini: TOOLS.agy, ssh: TOOLS.git, "git-remote-https": TOOLS.git });
/** Dodd's own scripts: they call git, gh and pnpm in turn. */
const DODD_SCRIPT = ["git", "gh", "npm"];

/** The program behind a command: `C:\…\gh.exe` and `gh auth status` (a shell's line) are both gh. */
export function programOf(command) {
  const text = String(command ?? "").trim();
  const quoted = /^"([^"]+)"/.exec(text)?.[1];
  const file = quoted ?? (/[\\/]/.test(text) ? text : text.split(/\s/)[0]);
  return path.win32.basename(file).replace(/\.(?:exe|cmd|bat|com|ps1)$/i, "").toLowerCase();
}

// ---- which names a text mentions -----------------------------------------------------------
const escaped = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mention = (names) => new RegExp(`(?<![A-Za-z0-9_])(?:${names.map(escaped).join("|")})(?![A-Za-z0-9_])`, "gi");
/** ${NAME}, $NAME, %NAME% or "NAME": a configuration that uses the variable, not a text that speaks of it. */
const usage = (names) => new RegExp(`(?:\\$\\{?|%|["'])(${names.map(escaped).join("|")})(?![A-Za-z0-9_])`, "gi");

function namesInFiles(files, names) {
  const found = new Set();
  const pattern = names.length ? usage(names) : null;
  for (const file of pattern ? files : []) {
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
    for (const m of text.matchAll(pattern)) found.add(m[1].toUpperCase());
  }
  return found;
}

/** Environments that are finished: made by childEnv or wholeEnv, so a start does not look at them again. */
const finished = new WeakSet();

/**
 * The environment for a program, and the names (never values) that were taken out of it.
 * `secret`: names that hold a secret although they don't look like it, such as another module's declared ones.
 * `inherited`: a value that differs from it was set by the caller and stays; without it everything counts as inherited.
 */
export function childEnv({ env = process.env, program = "", needs = [], secret = [], cwd = process.cwd(), inherited = null } = {}) {
  const own = inherited && Object.fromEntries(Object.entries(inherited).map(([k, v]) => [k.toUpperCase(), v]));
  const needed = new Set([...needs].map((n) => n.toUpperCase()));
  const listed = new Set([...secret].map((n) => n.toUpperCase()));
  const tools = (program === "dodd" ? DODD_SCRIPT : [program]).map((p) => TOOLS[p]).filter(Boolean);
  const out = {};
  const doubtful = [];
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const key = name.toUpperCase();
    const free = needed.has(key) || !(listed.has(key) || holdsSecret(name, value)) || tools.some((t) => t.names.some((re) => re.test(key)))
      || (own && !BRIDGE.test(key) && own[key] !== value);
    if (free) out[name] = value;
    else doubtful.push(name);
  }
  if (doubtful.length && tools.length) {
    const folder = String(cwd);
    const named = new Set();
    for (const tool of tools) {
      const files = tool.files?.(env, folder) ?? [];
      for (const name of namesInFiles(files, doubtful.filter((n) => !reserved(n.toUpperCase())))) named.add(name);
      // Claude Code on Amazon Bedrock signs in with the names of AWS.
      if (tool.cloud && doubtful.some((n) => AWS.test(n.toUpperCase())) && (env.CLAUDE_CODE_USE_BEDROCK || namesInFiles(files, ["CLAUDE_CODE_USE_BEDROCK"]).size)) {
        for (const n of doubtful) if (AWS.test(n.toUpperCase())) named.add(n.toUpperCase());
      }
    }
    for (const name of doubtful) if (named.has(name.toUpperCase())) out[name] = env[name];
  }
  const removed = doubtful.filter((name) => !(name in out) && !reserved(name.toUpperCase())).sort();
  finished.add(out);
  return { env: out, removed };
}

/**
 * A whole environment, for the two cases that are no other program: Dodd starting itself (the new process
 * hands on what its own children need), and a command that a person typed in a shell of their own.
 */
export function wholeEnv(env = process.env) {
  const out = { ...env };
  finished.add(out);
  return out;
}

// ---- what a module needs -------------------------------------------------------------------
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", ".dodd", "__pycache__", ".venv", "venv"]);
const NO_TEXT = /\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|exe|dll|node|wasm|db|sqlite3?|woff2?|ttf|mp4|log|map)$/i;
const MAX_FILES = 5000;
const MAX_BYTES = 2 * 1024 * 1024;

function* textsIn(entries, skip = new Set(), left = { files: MAX_FILES }) {
  for (const entry of entries) {
    let st;
    try { st = fs.statSync(entry); } catch { continue; }
    if (st.isDirectory()) {
      if (SKIPPED_FOLDERS.has(path.basename(entry)) || skip.has(entry)) continue;
      let names = [];
      try { names = fs.readdirSync(entry, { withFileTypes: true }).filter((d) => !d.isSymbolicLink()).map((d) => path.join(entry, d.name)); } catch { /* a folder that cannot be read names nothing */ }
      yield* textsIn(names, skip, left);
    } else if (st.isFile() && st.size <= MAX_BYTES && !NO_TEXT.test(entry) && left.files-- > 0) {
      try { yield fs.readFileSync(entry, "utf8"); } catch { /* the same for a file */ }
    }
  }
}

/** A script that calls one of these programs needs that program's names, although it never writes them. */
const CALLS = [
  ["gh", /(?<![\w./-])gh(?:\.exe)?(?![\w./-])|gh-accounts|outward-action/],
  ["git", /(?<![\w./-])git(?:\.exe)?(?![\w./-])/],
  ...["claude", "codex", "agy", "gemini", "npm", "npx", "pnpm", "yarn", "wrangler"].map((p) => [p, new RegExp(`(?:^|["'\`(;&|$:])[ \\t]*${p}(?:\\.exe|\\.cmd)?(?=["'\`\\s])`, "m")]),
  ["aws", /@aws-sdk|\bboto3?\b|(?:^|["'`(;&|$:])[ \t]*aws(?:\.exe)?(?=["'`\s])/m],
];

/** The names out of `names` that the files under `entries`, or `texts`, use. */
function usedIn(entries, names, { skip, texts = [], also = () => {} } = {}) {
  const used = new Set();
  const wanted = names.map((n) => n.toUpperCase()).filter((n) => !reserved(n));
  if (!wanted.length) return used;
  const pattern = mention(wanted);
  const calls = CALLS.map(([tool, re]) => [wanted.filter((n) => TOOLS[tool].names.some((own) => own.test(n))), re]).filter(([own]) => own.length);
  const look = (text) => {
    for (const m of text.matchAll(pattern)) used.add(m[0].toUpperCase());
    for (const [own, re] of calls) if (!own.every((n) => used.has(n)) && re.test(text)) for (const n of own) used.add(n);
    also(text);
  };
  for (const text of texts) look(text);
  for (const text of textsIn(entries, skip)) look(text);
  return used;
}

const isModule = (dir) => fs.existsSync(path.join(dir, "dodd.module.yaml"));
const list = (dir) => { try { return fs.readdirSync(dir).map((n) => path.join(dir, n)); } catch { return []; } };

/** The folder of the pack around a module root, or the root itself for modules outside a pack. Never a workspace or the core. */
function packAround(root) {
  let dir = path.resolve(root);
  for (let i = 0; i < 4; i++) {
    if (fs.existsSync(path.join(dir, "dodd.config.yaml")) || fs.existsSync(path.join(dir, "ops", "scripts", "dodd.mjs"))) break;
    if (fs.existsSync(path.join(dir, "dodd.pack.yaml")) || fs.existsSync(path.join(dir, "package.json"))) return dir;
    dir = path.dirname(dir);
  }
  return path.resolve(root);
}

const secretsOf = (env) => Object.keys(env).filter((name) => holdsSecret(name, env[name]));

/**
 * The names a module needs: those its own files use, what it declares in requires.secrets included, and those
 * of the files its pack shares. Another module's folder counts only when this one reaches into it.
 * `names`: further names to look for; `files` and `texts`: further places, such as a job's script and settings.
 */
export function moduleNeeds(moduleDir, { env = process.env, names = [], files = [], texts = [] } = {}) {
  const wanted = [...new Set([...secretsOf(env), ...names])];
  if (!wanted.length) return [];
  const dir = path.resolve(moduleDir);
  const root = path.dirname(dir);
  const siblings = new Set(list(root).filter((d) => d !== dir && isModule(d)));
  const reached = new Set();
  const also = (text) => {
    for (const s of siblings) if (text.includes(`/${path.basename(s)}/`) || text.includes(`\\${path.basename(s)}\\`)) reached.add(s);
  };
  const used = usedIn([dir, packAround(root), ...files], wanted, { skip: siblings, texts, also });
  for (const s of reached) for (const n of usedIn([s], wanted)) used.add(n);
  return [...used];
}

/** The names any installed module needs: for the dashboard and the scheduler, which run the jobs, and for the updater, which starts both again. */
export function installedNeeds(moduleRoots, workspace, { env = process.env } = {}) {
  const wanted = secretsOf(env);
  // An agent's job needs the names of its program and of its configuration as well.
  const agents = ["claude", "codex", "agy", "git", "gh", "npm"].flatMap((program) => Object.keys(childEnv({ env, program, cwd: workspace }).env));
  return [...new Set([...usedIn([...moduleRoots.map(packAround), path.join(workspace, "dodd.config.yaml")], wanted),
    ...agents.filter((n) => wanted.includes(n)).map((n) => n.toUpperCase())])];
}

/** For a program that starts Dodd (the updater, a pack's launcher): its own calls, and what that Dodd needs. It learns the names of the rest, for the runs' logs. */
export function restartEnv(moduleRoots, workspace, env = process.env) {
  const { env: out, removed } = childEnv({ env, program: "dodd", needs: installedNeeds(moduleRoots, workspace, { env }) });
  const names = new Set([...(out[WITHHELD] ?? "").split(",").filter(Boolean), ...removed]);
  if (names.size) out[WITHHELD] = [...names].join(",");
  return out;
}

/** The names the packs with tools for agents declare: for the MCP server, which hands each tool its own. */
export function packToolNeeds(moduleRoots, { env = process.env } = {}) {
  const files = moduleRoots.map((root) => path.join(packAround(root), "dodd.pack.yaml"));
  return [...usedIn(files.filter((f) => { try { return /type:\s*["']?tool\b/.test(fs.readFileSync(f, "utf8")); } catch { return false; } }), secretsOf(env))];
}

// ---- starting programs ---------------------------------------------------------------------
function prepared(command, options) {
  const { program, needs, ...rest } = options ?? {};
  if (rest.env && finished.has(rest.env)) return rest;
  const name = program ?? (command === process.execPath ? "dodd" : programOf(command));
  return { ...rest, env: childEnv({ env: rest.env ?? process.env, program: name, needs, cwd: rest.cwd, inherited: process.env }).env };
}
const split = (args, options) => (Array.isArray(args) ? [args, options] : [[], args ?? options]);

export function spawn(command, args, options) {
  const [list, opts] = split(args, options);
  return cp.spawn(command, list, prepared(command, opts));
}
export function spawnSync(command, args, options) {
  const [list, opts] = split(args, options);
  return cp.spawnSync(command, list, prepared(command, opts));
}
export function execFileSync(command, args, options) {
  const [list, opts] = split(args, options);
  return cp.execFileSync(command, list, prepared(command, opts));
}
export function execFile(command, args, options, callback) {
  const done = [args, options, callback].find((a) => typeof a === "function");
  const [list, opts] = split(typeof args === "function" ? [] : args, typeof options === "function" ? undefined : options);
  return cp.execFile(command, list, prepared(command, opts), done);
}
// promisify(execFile) answers { stdout, stderr }, as node's own does.
execFile[promisify.custom] = (command, args, options) => {
  const [list, opts] = split(args, options);
  return promisify(cp.execFile)(command, list, prepared(command, opts));
};
