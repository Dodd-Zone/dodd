// Which secrets of the environment a program needs (docs/configuration.md, "What a started program gets"). One
// search answers that for a program, a module, the dashboard and the updater. It looks where the names really come
// from: the program's own configuration, what a module and dodd.config.yaml declare, and the files a module brings.
//
// It answers { names, open, why }: `names` were found. If a place exists but can't be read or understood, or a
// search ends at its limit, the other names are `open` and `why` says the reason: they are handed on as well, with
// a line in the log, because what worked must not stop only because Dodd could not read something.
//
// Plain ESM without a package: the launchers load it before an install.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { moduleSources, yamlReader } from "./module-roots.mjs";

const WINDOWS = process.platform === "win32";
export const BRIDGE = /^(?:DODD|JARVIS)_MCP_BRIDGE_(?:TOKEN|HEADERS)$/i;
/** Dodd's own names: a declaration in a module never opens them. */
export const RESERVED_PREFIXES = Object.freeze(["DODD_MCP_", "DODD_SERVICE_", "DODD_SUPERVISOR_", "DODD_PACK_SERVICE", "JARVIS_MCP_"]);
export const reserved = (name) => RESERVED_PREFIXES.some((prefix) => name.toUpperCase().startsWith(prefix));

// ---- which names hold a secret -------------------------------------------------------------
/** An address that usually holds its own password, or is the secret itself. */
const SECRET_ADDRESS = /webhook|(?:^|_)hook(?:_url)?$|(?:secret|private)_ur[il]$|(?:^|_)dsn$|connection_?string|(?:^|_)(?:database|db|postgres(?:ql)?|mysql|mariadb|mongo(?:db)?|redis|amqp|rabbitmq)_ur[il]$/i;
/** The name of a file, a number, a switch or a login beside a secret. */
const BESIDE_SECRET = /^(?:old)?pwd$|^corepack_enable_|[_-](?:file|path|dir|cmd|command|sock|name|type|mode|method|ttl|expiry|ur[il]|host|port|(?<!secret_)id|user|enabled|count|limit|max|budget)$|(?:^|_)(?:max|min|limit|budget|thinking|output|input|context)(?:_\w+)?_?tokens$|^google_application_credentials$/i;
const SECRET = /token(?!i[sz])|secret(?!ar)|passw(?!ordless)|passphrase|passcode|pwd|cookie|credential|bearer|authorization|(?:api|access|private|signing|encryption|master)_?key|[_-]keys?(?:_(?:live|test|prod|dev))?$|(?:^|_)auth(?:$|_)|(?:^|_)(?:pass|pw|pin|otp|pat|sas|creds?|jwt|headers)$|seed_?phrase|mnemonic/i;
/** A login in an address (user:password@, or a long key alone), and a password or a key among settings. */
const SECRET_VALUE = /^[a-z][a-z0-9+.:-]*:\/\/(?:[^\s/@:]*:[^\s/@]+|[^\s/@:]{16,})@|[?&;](?:password|passwd|pwd|token|api_?key|secret)=[^&;\s]|^(?:proxy-)?authorization:\s*\S/i;

/** Whether a variable holds a secret, by its name, or by a login inside its value. A proxy's login stays: without it nothing reaches the network. */
export function holdsSecret(name, value = "") {
  if (BRIDGE.test(name) || SECRET_ADDRESS.test(name)) return true;
  if (!/proxy$/i.test(name) && SECRET_VALUE.test(value)) return true;
  return !BESIDE_SECRET.test(name) && SECRET.test(name);
}
/** An answer of this file, and further names. */
export const andNames = (needs, names) => ({ ...needs, names: [...needs.names, ...names] });
const secretsOf = (env) => Object.keys(env).filter((name) => holdsSecret(name, env[name]));

// ---- which names a text mentions -----------------------------------------------------------
const oneOf = (names) => names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
/** The name anywhere: for the files of a module. */
const mention = (names) => new RegExp(`(?<![A-Za-z0-9_])(${oneOf(names)})(?![A-Za-z0-9_])`, "gi");
/** ${NAME}, $NAME, $env:NAME, %NAME% or "NAME": for a configuration, which also holds texts that only speak of a name. */
const usage = (names) => new RegExp(`(?:\\$\\{?|%|["']|env:)(${oneOf(names)})(?![A-Za-z0-9_])`, "gi");

const start = (program) => `(?:^|["'\`(;&|$:!=])[ \\t]*${program}(?:\\.exe|\\.cmd)?(?=["'\`\\s]|$)`;
const imports = (js, python) => `["'\`](?:${js})(?:/[^"'\`]*)?["'\`]|^[ \\t]*(?:from|import)[ \\t]+(?:${python})\\b`;
/** A script that calls one of these programs, or loads a package that signs in by itself, needs that program's names, although it never writes them. */
const CALLS = Object.entries({
  gh: "(?<![\\w./-])gh(?:\\.exe)?(?![\\w./-])|gh-accounts|outward-action",
  git: "(?<![\\w./-])git(?:\\.exe)?(?![\\w./-])",
  claude: `${start("claude")}|${imports("@anthropic-ai/[\\w-]+|@ai-sdk/anthropic|@langchain/anthropic", "anthropic|claude_agent_sdk|claude_code_sdk|langchain_anthropic|litellm")}`,
  codex: `${start("codex")}|${imports("openai|@openai/[\\w-]+|@ai-sdk/openai|@langchain/openai", "openai|agents|langchain_openai|litellm")}`,
  agy: `${start("(?:agy|gemini)")}|${imports("@google/gen(?:erative-)?ai|@ai-sdk/google", "google\\.generativeai|google\\.genai|google[ \\t]+import[ \\t]+genai|langchain_google_genai|litellm")}`,
  npm: start("(?:npm|npx|pnpm|pnpx|yarn|corepack)"),
  wrangler: `${start("wrangler")}|${imports("cloudflare", "cloudflare")}`,
  aws: `${start("aws")}|@aws-sdk|\\bboto3?\\b|@anthropic-ai/bedrock-sdk|\\bAnthropicBedrock\\b|amazon-bedrock`,
}).map(([tool, pattern]) => [tool, new RegExp(pattern, "m")]);

// ---- reading -------------------------------------------------------------------------------
const MISSING = new Set(["ENOENT", "ENOTDIR", "EISDIR", "ELOOP", "ENAMETOOLONG", "EINVAL"]);
/** A file's text, null if there is none. UTF-16, and a program unless `textOnly`, are read for the names in them. Throws for a file that is there and can't be read. */
function textOf(file, textOnly = false) {
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (e) {
    if (MISSING.has(e.code)) return null;
    throw e;
  }
  if (textOnly && bytes.includes(0) && !/^(?:\xff\xfe|\xfe\xff)/.test(bytes.toString("latin1", 0, 2))) return null;
  return bytes.includes(0) ? bytes.toString("latin1").replaceAll("\0", "") : bytes.toString("utf8").replace(/^\uFEFF/, "");
}
const real = (file) => { try { return fs.realpathSync(file); } catch { return path.resolve(file); } };
const statOf = (file) => { try { return fs.statSync(file); } catch { return null; } };

const SCRIPT = /\.(?:[cm]?[jt]sx?|py|sh|bash|ps1|psm1|cmd|bat|rb|pl|php)$/i;
/** The files a command line or a settings file names: an existing path in it, from one of the folders. */
function filesNamedIn(text, folders, home) {
  const found = new Set();
  const whole = text.includes("\n") ? [] : [[text, text.trim()]]; // a path with spaces
  for (const m of [...whole, ...text.matchAll(/"([^"\n]+)"|'([^'\n]+)'|([^\s"'`,;=()[\]{}<>|&!]+)/g)]) {
    const token = (m[1] ?? m[2] ?? m[3]).replace(/^(?:~|\$\{?HOME\}?|%USERPROFILE%)(?=[\\/])/i, () => home).replace(/\\\\/g, "\\");
    // An address is no file. "//registry…" would even be a computer in the network on Windows, and asking for it takes a minute.
    if (token.length > 1000 || !(/[\\/]/.test(token) || SCRIPT.test(token)) || /^(?:\w{2,}:)?[\\/]{2}/.test(token)) continue;
    for (const folder of folders) {
      const file = path.resolve(folder, token);
      if (statOf(file)?.isFile()) found.add(file);
    }
  }
  return found;
}

const upper = (env) => Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined).map(([k, v]) => [k.toUpperCase(), v]));
/** The home folder a program takes: on Windows USERPROFILE, only git goes by HOME first. */
function homeOf(E, git = false) {
  if (!WINDOWS) return E.HOME || os.homedir();
  return (git && (E.HOME || (E.HOMEDRIVE && E.HOMEPATH && E.HOMEDRIVE + E.HOMEPATH))) || E.USERPROFILE || E.HOME || os.homedir();
}
/** The folder and those above it: programs look for a project's settings upwards. */
function upwards(folder) {
  const out = [path.resolve(folder)];
  for (let up = path.dirname(out[0]); up !== out.at(-1); up = path.dirname(up)) out.push(up);
  return out;
}

// ---- which names belong to which program ---------------------------------------------------
const GH = /^(?:GH|GITHUB)_(?:ENTERPRISE_)?(?:TOKEN|PAT)$|^GITHUB_PERSONAL_ACCESS_TOKEN$/;
const GIT = /^(?:GIT|GCM|SSH)_/;
const AWS = /^AWS_/;
/** The names with which a program signs in to Microsoft's cloud. */
const AZURE = /^AZURE_(?:CLIENT|TENANT|FEDERATED|USERNAME$|PASSWORD$)/;

const COMMANDS = /^(?:command|args|apiKeyHelper|awsAuthRefresh|awsCredentialExport|gcpAuthRefresh|otelHeadersHelper|headersHelper)$/;
/** The command lines in a JSON configuration: they name scripts and programs that read the environment themselves. */
function commandsIn(value, inside = false) {
  if (typeof value === "string") return inside ? [JSON.stringify(value), value] : [];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) => commandsIn(v, inside || (!Array.isArray(value) && COMMANDS.test(key))));
}
/** A JSON configuration. Its names count wherever they are used; scripts and programs only in its command lines. */
function json(look, file, cwd) {
  const text = look.read(file);
  if (text === null) return null;
  look.uses(text);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    try { value = JSON.parse(text.replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/,(?=\s*[}\]])/g, "")); } catch { look.unsure(`${file} can't be understood`); }
  }
  look.commands(value === undefined ? text : commandsIn(value).join("\n"), [cwd, path.dirname(file)]);
  return value;
}

/** The folders of the settings that a company sets for everybody on this computer. */
const managedFolders = (E) => (WINDOWS ? [path.join(E.PROGRAMFILES ?? "C:\\Program Files", "ClaudeCode"), path.join(E.PROGRAMDATA ?? "C:\\ProgramData", "ClaudeCode")]
  : ["/etc/claude-code", "/Library/Application Support/ClaudeCode"]);
/** The files in them: the settings, their parts in managed-settings.d, and the MCP servers. */
function managedFiles(look) {
  return look.managed.flatMap((dir) => {
    let parts = [];
    try { parts = fs.readdirSync(path.join(dir, "managed-settings.d")).filter((f) => f.endsWith(".json")); } catch { /* no parts */ }
    return ["managed-settings.json", "managed-mcp.json", ...parts.map((f) => path.join("managed-settings.d", f))].map((f) => path.join(dir, f));
  });
}

/** Claude Code: its settings and the MCP servers and hooks it starts, those of installed plugins included. */
function claudeSettings(look, E, cwd) {
  const home = homeOf(E);
  const dir = E.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  for (const file of [
    ...["settings.json", "settings.local.json", ".claude.json"].map((f) => path.join(dir, f)), path.join(home, ".claude.json"),
    ...managedFiles(look),
    ...upwards(cwd).flatMap((d) => [".mcp.json", ".claude/settings.json", ".claude/settings.local.json"].map((f) => path.join(d, f))),
  ]) json(look, file, cwd);
  const installed = json(look, path.join(dir, "plugins", "installed_plugins.json"), cwd)?.plugins ?? {};
  for (const plugin of Object.values(installed).flat().map((p) => p?.installPath).filter((p) => typeof p === "string")) {
    for (const f of [".mcp.json", ".claude-plugin/plugin.json", "hooks/hooks.json"]) json(look, path.join(plugin, f), plugin);
  }
}

/** The skills, agents and commands of Claude Code and Codex, by name. A prompt only names one, and the program loads its files itself. */
function partsFor(look, E, cwds) {
  const home = homeOf(E);
  const claude = E.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  let plugins = {};
  try { plugins = JSON.parse(look.read(path.join(claude, "plugins", "installed_plugins.json")) ?? "{}")?.plugins ?? {}; } catch { /* claudeSettings says it */ }
  const parts = new Map();
  const add = (name, file) => parts.set(name, [...(parts.get(name) ?? []), file]);
  // Agents and commands can lie in subfolders, and an agent goes by the name in its front matter.
  const nested = (file, depth = 0) => {
    if (statOf(file)?.isDirectory()) { if (depth < 5) for (const f of inside(file, look)) nested(f, depth + 1); return; }
    if (!/\.md$/i.test(file)) return;
    const own = /^---\r?\n(?:(?!---).*\r?\n)*?name:[ \t]*["']?([\w-]+)/.exec(look.read(file) ?? "")?.[1];
    for (const name of new Set([path.basename(file).replace(/\.md$/i, ""), own])) if (name) add(name, file);
  };
  for (const dir of new Set([claude, E.CODEX_HOME || path.join(home, ".codex"), path.join(home, ".agents"), ...cwds.flatMap(upwards).flatMap((d) => [".claude", ".codex", ".agents"].map((f) => path.join(d, f))),
    ...Object.values(plugins).flat().map((p) => p?.installPath).filter((p) => typeof p === "string")])) {
    for (const file of inside(path.join(dir, "skills"), look)) add(path.basename(file).replace(/\.md$/i, ""), file);
    for (const kind of ["agents", "commands"]) for (const file of inside(path.join(dir, kind), look)) nested(file);
  }
  return parts;
}

function codexSettings(look, E, cwd) {
  for (const dir of [E.CODEX_HOME || path.join(homeOf(E), ".codex"), ...upwards(cwd).map((d) => path.join(d, ".codex")), ...(WINDOWS ? [] : ["/etc/codex"])]) {
    look.settings(path.join(dir, "config.toml"), [cwd, dir]);
  }
}

function agySettings(look, E, cwd) {
  const dir = E.AGY_HOME || E.ANTIGRAVITY_HOME || E.GEMINI_HOME || path.join(homeOf(E), ".gemini");
  for (const f of ["settings.json", "mcp_config.json", "config/mcp_config.json", "antigravity/mcp_config.json"]) json(look, path.join(dir, f), cwd);
  for (const d of upwards(cwd)) json(look, path.join(d, ".gemini", "settings.json"), cwd);
}

function npmSettings(look, E, cwd) {
  const home = homeOf(E);
  const above = upwards(cwd);
  const config = E.XDG_CONFIG_HOME || path.join(home, ".config");
  for (const file of [
    E.NPM_CONFIG_USERCONFIG || path.join(home, ".npmrc"), E.NPM_CONFIG_GLOBALCONFIG,
    E.APPDATA && path.join(E.APPDATA, "npm", "etc", "npmrc"), !WINDOWS && "/etc/npmrc", path.join(path.dirname(process.execPath), "..", "etc", "npmrc"),
    ...[path.join(config, "pnpm"), E.LOCALAPPDATA && path.join(E.LOCALAPPDATA, "pnpm", "config"), path.join(home, "Library", "Preferences", "pnpm")].filter(Boolean).flatMap((d) => [path.join(d, "rc"), path.join(d, "config.yaml")]),
    path.join(home, ".yarnrc.yml"), ...above.flatMap((d) => [".npmrc", ".yarnrc.yml"].map((f) => path.join(d, f))),
  ]) if (file) look.settings(file, [path.dirname(file)]);
  for (const d of above) look.uses(look.read(path.join(d, "pnpm-workspace.yaml")) ?? "");
}

/** The folders of the repository around `cwd`: its own and the shared one of its worktrees. */
function repositoryOf(E, cwd, look) {
  let dir = E.GIT_DIR && path.resolve(cwd, E.GIT_DIR);
  for (const d of dir ? [] : upwards(cwd)) {
    const at = path.join(d, ".git");
    const st = statOf(at);
    if (st?.isDirectory()) dir = at;
    else if (st) dir = path.resolve(d, /^gitdir:\s*(.+?)\s*$/m.exec(look.read(at) ?? "")?.[1] ?? ".git");
    else if (fs.existsSync(path.join(d, "HEAD")) && fs.existsSync(path.join(d, "objects"))) dir = d; // a bare one
    if (dir) break;
  }
  if (!dir) return [];
  const common = look.read(path.join(dir, "commondir"));
  return [dir, ...(common ? [path.resolve(dir, common.trim())] : [])];
}

/** git: its settings with what they include, the repository's own, and the hooks and helpers that they start. */
function gitSettings(look, E, cwd, withHooks = true) {
  const home = homeOf(E, true);
  const at = (value, from) => path.resolve(from, value.trim().replace(/^"(.*)"$/, "$1").replace(/\\\\/g, "\\").replace(/^~(?=[\\/])/, () => home));
  const repository = repositoryOf(E, cwd, look);
  const todo = [
    ...(E.GIT_CONFIG_GLOBAL !== undefined ? [E.GIT_CONFIG_GLOBAL].filter(Boolean) : [path.join(home, ".gitconfig"), path.join(E.XDG_CONFIG_HOME || path.join(home, ".config"), "git", "config")]),
    ...(E.GIT_CONFIG_NOSYSTEM ? [] : [E.GIT_CONFIG_SYSTEM || (WINDOWS ? path.join(E.PROGRAMFILES ?? "C:\\Program Files", "Git", "etc", "gitconfig") : "/etc/gitconfig")]),
    ...repository.flatMap((dir) => [path.join(dir, "config"), path.join(dir, "config.worktree")]),
  ].map((file) => path.resolve(cwd, file));
  const hooks = withHooks ? repository.map((dir) => path.join(dir, "hooks")) : [];
  const helpers = new Set();
  const seen = new Set();
  for (const file of todo) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (seen.size > 200) { look.unsure(`${file} includes too many files`); break; }
    const text = look.read(file);
    if (text === null) continue;
    let section = "";
    const commands = []; // not the branches and addresses, which can be thousands of lines and start nothing
    for (const line of text.split(/\r?\n/)) {
      const head = /^\s*\[\s*([^\]"\s]+)(?:\s+"(?:[^"\\]|\\.)*")?\s*\](.*)$/.exec(line);
      if (head) section = head[1].toLowerCase();
      if (section !== "branch" && !/^\s*(?:fetch|push|url)\s*=/i.test(line)) commands.push(line);
      const [, key, value] = /^\s*(\w+)\s*=\s*(.+)$/.exec(head ? head[2] : line) ?? [];
      if (/^include(?:if)?$/.test(section) && /^path$/i.test(key)) todo.push(at(value, path.dirname(file)));
      if (withHooks && /^hooksPath$/i.test(key)) hooks.push(at(value, cwd));
      if (/^helper$/i.test(key) && /^[\w-]+/.test(value)) helpers.add(/^[\w-]+/.exec(value)[0]);
    }
    look.uses(text);
    look.commands(commands.join("\n"), [cwd, path.dirname(file)], home);
  }
  // What the environment itself says: a helper, an askpass program, settings by number.
  for (const [name, value] of Object.entries(E)) if (/^(?:GIT|SSH)_/.test(name)) look.commands(value, [cwd], home, look.uses);
  const known = /^(?:store|cache|manager(?:-core)?|osxkeychain|wincred|libsecret|gnome-keyring|oauth)$/;
  for (const dir of (E.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    for (const helper of helpers) if (!known.test(helper)) for (const end of ["", ".cmd", ".ps1", ".sh"]) look.script(path.join(dir, `git-credential-${helper}${end}`));
  }
  // Husky's own folder "_" calls the hooks beside it.
  for (const dir of hooks.flatMap((d) => (path.basename(d) === "_" ? [d, path.dirname(d)] : [d]))) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { /* no hooks */ }
    for (const name of names) if (!name.endsWith(".sample")) look.script(path.join(dir, name));
  }
}

/** `names`: the program's own. `settings`: looks through its configuration, which can name more. */
export const TOOLS = {
  gh: { names: [GH] },
  // git asks gh for a login where `gh auth setup-git` was run.
  git: { names: [GIT, GH], settings: gitSettings },
  // A package can come from a private repository, over git.
  npm: { names: [/^(?:NPM|PNPM|YARN|COREPACK_NPM)_|^NODE_AUTH_TOKEN$/, GIT], settings: npmSettings },
  claude: { names: [/^(?:ANTHROPIC|CLAUDE|OTEL)_/], settings: claudeSettings },
  codex: { names: [/^(?:OPENAI|AZURE_OPENAI|CODEX|OTEL)_/], settings: codexSettings },
  agy: { names: [/^(?:GEMINI|GOOGLE|ANTIGRAVITY|AGY|OTEL)_/], settings: agySettings },
  aws: { names: [AWS] },
  azure: { names: [AZURE] },
  wrangler: { names: [/^(?:CLOUDFLARE|CF|WRANGLER)_/] },
};
Object.assign(TOOLS, { npx: TOOLS.npm, pnpm: TOOLS.npm, pnpx: TOOLS.npm, yarn: TOOLS.npm, corepack: TOOLS.npm, gemini: TOOLS.agy, ssh: TOOLS.git, "git-remote-https": TOOLS.git });

// ---- the reasons, in short -----------------------------------------------------------------
/** The nearest folder around all of the paths. */
function folderAround(files) {
  const [first, ...rest] = files.map((file) => upwards(path.dirname(file)));
  return first.find((dir) => rest.every((above) => above.includes(dir)));
}
/**
 * The reasons of an answer (`why`) for one line of a log. Those that differ only in their path are said together: the
 * first three paths and how many more. Files below one folder that can't be read itself are said as that folder.
 */
export function shortReasons(why) {
  const kinds = new Map();
  for (const reason of new Set(why)) {
    const [, place, what] = /^(.+) ((?:can't be|is too|holds more|includes too) .+)$/s.exec(reason) ?? [null, reason, ""];
    kinds.set(what, [...(kinds.get(what) ?? []), place]);
  }
  return [...kinds].flatMap(([what, places]) => {
    if (!what) return places;
    if (places.length > 1 && what.startsWith("can't be read (") && places.every((p) => path.isAbsolute(p))) {
      const folder = folderAround(places);
      try { if (folder) fs.readdirSync(folder); } catch (e) { if (!MISSING.has(e.code)) return [`${folder} can't be read (${e.code ?? "error"})`]; }
    }
    const named = places.length > 3 ? [...places.slice(0, 3), `${places.length - 3} more`] : places;
    return [`${[named.slice(0, -1).join(", "), named.at(-1)].filter(Boolean).join(" and ")} ${what}`];
  });
}

// ---- the search ----------------------------------------------------------------------------
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", ".dodd", "__pycache__", ".venv", "venv"]);
const NO_TEXT = /\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|db|sqlite3?|woff2?|ttf|mp[34]|wav|log|map)$/i;
/** A big file of these is data; another one could be a program. */
const DATA = /\.(?:jsonl?|ndjson|csv|tsv|txt|md|xml|html?|svg|css|sql|parquet|bin|dat)$/i;
/** A text for people. A script can have such a name too: changelog.mjs, license-check.py. */
const NOT_LOADED = /^(?:readme|changelog|license)(?:$|\b.*\.(?:md|markdown|txt|rst|adoc|html?)$)/i;
/** Lists the keys of a whole pack for a person: beside the modules it says nothing about one of them. */
const FOR_PEOPLE = new RegExp(`${NOT_LOADED.source}|^\\.env\\b.*\\.(?:example|sample|template)$`, "i");
const MAX_FILES = 5000;
const MAX_BYTES = 8 * 1024 * 1024;
/** This file and its neighbour write down every program and are no reason to need one. */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OWN = new Set(["child-needs.mjs", "child-process.mjs"].map((f) => real(path.join(HERE, f))));

/** Looks for the names of `wanted`; `cwds`: the folders a program is started in; `repositories`: further folders that git works in; `theirHooks`: whether the hooks there count. */
function search(wanted, env, cwds, repositories = [], managed, theirHooks = false) {
  const E = upper(env);
  const names = [...new Set(wanted.map((n) => n.toUpperCase()))].filter((n) => !reserved(n));
  const found = new Set();
  const why = new Set();
  const done = () => found.size === names.length;
  const [anywhere, used] = names.length ? [mention(names), usage(names)] : [];
  const tools = new Set();
  const scripts = new Set(OWN);
  let parts = null;
  const partFiles = new Set();
  const collect = (text, pattern) => { if (!done()) for (const m of text.matchAll(pattern)) found.add(m[1].toUpperCase()); };
  const look = {
    done,
    managed: managed ?? managedFolders(E),
    unsure: (reason) => why.add(reason),
    read(file, textOnly) {
      if (!names.length) return null;
      try { return textOf(file, textOnly); } catch (e) { why.add(`${file} can't be read (${e.code ?? "error"})`); return null; }
    },
    uses: (text) => collect(text, used),
    mentions: (text) => collect(text, anywhere),
    /** Programs that a text calls bring their own names and settings. */
    calls: (text) => { if (!done()) for (const [tool, re] of CALLS) if (!tools.has(tool) && re.test(text)) look.tool(tool); },
    /** A program, with its configuration: the same whether Dodd, a job or a service calls it. */
    tool(name) {
      const tool = TOOLS[name];
      if (!tool || tools.has(tool)) return;
      tools.add(tool).add(name);
      for (const n of names) if (tool.names.some((own) => own.test(n))) found.add(n);
      if (tool.settings && !done()) for (const cwd of cwds) tool.settings(look, E, cwd);
      // Dodd's own scripts call `git -C <core or pack>`, and a login can stand in that repository's settings alone.
      if (tool === TOOLS.git) for (const dir of new Set(repositories.map(real))) if (!done()) gitSettings(look, E, dir, theirHooks);
      // Claude Code on Amazon Bedrock signs in with the names of AWS, on Microsoft Foundry with those of Azure.
      if (tool === TOOLS.claude) for (const [cloud, own, on] of [["aws", AWS, "CLAUDE_CODE_USE_BEDROCK"], ["azure", AZURE, "CLAUDE_CODE_USE_FOUNDRY"]]) {
        if (names.some((n) => own.test(n)) && (!OFF.test(E[on] ?? "") || turnedOn(look, E, cwds, on))) look.tool(cloud);
      }
    },
    /** Command lines: the programs and the scripts in them. */
    commands(text, folders, home = homeOf(E), also = () => {}) {
      also(text);
      look.calls(text);
      if (!done()) for (const file of filesNamedIn(text, folders, home)) look.script(file);
    },
    /** A configuration in its own form. */
    settings(file, folders, home) {
      const text = look.read(file);
      if (text !== null) look.commands(text, folders, home, look.uses);
      return text;
    },
    /** A script that a configuration names: text only, a program is not looked through. */
    script(file) {
      const st = statOf(file);
      const at = st?.isFile() ? real(file) : null;
      if (!at || scripts.has(at) || st.size > MAX_BYTES) return;
      scripts.add(at);
      const text = look.read(at, true);
      if (text !== null) look.source(text, at);
    },
    /** A file of a module: any mention counts, and so does what it loads from beside itself. */
    source(text, file, also) {
      look.mentions(text);
      if (!NOT_LOADED.test(path.basename(file))) look.calls(text);
      also?.(text);
      if (path.basename(file) === "prompt.md" || partFiles.has(file)) {
        look.parts(text);
        if (!done()) for (const named of filesNamedIn(text, [path.dirname(file), ...cwds], homeOf(E))) if (SCRIPT.test(named)) look.script(named);
      }
      if (!done() && SCRIPT.test(file)) {
        for (const [, ref] of text.matchAll(/["'`](\.{1,2}[\\/][^"'`\s]+)["'`]/g)) {
          for (const end of ["", ".mjs", ".js", ".ts", ".cjs", "/index.js", "/index.mjs", "/index.ts"]) look.script(path.resolve(path.dirname(file), ref + end));
        }
      }
    },
    /** A prompt outside the module, under any name: what it mentions, and the skills, agents and commands it names. */
    prompt(file) {
      partFiles.add(real(file));
      look.script(file);
    },
    /** The skills, agents and commands that a prompt names, and those that these name. */
    parts(text) {
      if (done()) return;
      parts ??= partsFor(look, E, cwds);
      if (!parts.size) return;
      for (const [name] of text.matchAll(new RegExp(`(?<![\\w-])(?:${oneOf([...parts.keys()].sort((a, b) => b.length - a.length))})(?![\\w-])`, "g"))) {
        const files = parts.get(name) ?? [];
        parts.delete(name);
        for (const file of files) for (const f of [file, path.join(file, "SKILL.md")]) partFiles.add(real(f));
        look.tree(files);
      }
    },
    /** Everything below the folders, links included, up to the limit. */
    tree(entries, { skip = new Set(), also, own } = {}) {
      let left = MAX_FILES;
      const todo = entries.map(real).reverse();
      const seen = new Set();
      while (todo.length && !done()) {
        const at = todo.pop();
        if (seen.has(at) || skip.has(at) || OWN.has(at)) continue;
        seen.add(at);
        let st;
        try { st = fs.statSync(at); } catch (e) { if (!MISSING.has(e.code)) why.add(`${at} can't be read (${e.code})`); continue; }
        if (st.isDirectory()) {
          try {
            for (const d of fs.readdirSync(at, { withFileTypes: true })) if (!SKIPPED_FOLDERS.has(d.name)) todo.push(d.isSymbolicLink() ? real(path.join(at, d.name)) : path.join(at, d.name));
          } catch (e) { why.add(`${at} can't be read (${e.code ?? "error"})`); }
        } else if (st.isFile() && !NO_TEXT.test(at)) {
          if (own && FOR_PEOPLE.test(path.basename(at)) && !at.startsWith(own + path.sep)) continue;
          if (left-- <= 0) { why.add(`${entries[0]} holds more than ${MAX_FILES} files`); return; }
          if (st.size > MAX_BYTES) { if (!DATA.test(at)) why.add(`${at} is too big to look through`); continue; }
          if (scripts.has(at) && !also) continue;
          scripts.add(at);
          const text = look.read(at);
          if (text !== null) look.source(text, at, also);
        }
      }
    },
    /** A declaration (dodd.module.yaml, a job's config.yaml ...): any mention counts, and damage is a reason to be unsure. */
    declaration(file, reader) {
      const text = look.read(file);
      if (text === null) return null;
      look.mentions(text);
      if (reader) try { reader(text); } catch { why.add(`${file} can't be understood`); }
      return text;
    },
    answer: () => ({ names: [...found], open: why.size ? names.filter((n) => !found.has(n)) : [], why: done() ? [] : [...why] }),
  };
  return look;
}

/** What a switch of Claude Code says when it is off. */
const OFF = /^\s*(?:0|false|no|off)?\s*$/i;
/** Whether Claude Code's settings turn a cloud on, the company's settings included. */
function turnedOn(look, E, cwds, name) {
  const home = homeOf(E);
  const files = [E.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), ...cwds.flatMap(upwards).map((d) => path.join(d, ".claude"))].flatMap((d) => [path.join(d, "settings.json"), path.join(d, "settings.local.json")]);
  return [...files, ...managedFiles(look)].some((file) => {
    const at = new RegExp(`["']${name}["']\\s*:\\s*(?:"([^"]*)"|([\\w.]+))?`).exec(look.read(file) ?? "");
    return at && (at[1] ?? at[2]) !== undefined && !OFF.test(at[1] ?? at[2]);
  });
}

/** What programs need out of `wanted`. */
export function programNeeds(programs, wanted, { env = process.env, cwd = process.cwd(), managed } = {}) {
  const look = search(wanted, env, [String(cwd)], [], managed);
  for (const program of programs) look.tool(program);
  return look.answer();
}

// ---- what a module needs -------------------------------------------------------------------
const isModule = (dir) => fs.existsSync(path.join(dir, "dodd.module.yaml"));
/** The folders and links in a folder; `look` hears of one that can't be read. */
function inside(dir, look) {
  try {
    return fs.readdirSync(dir).map((n) => path.join(dir, n));
  } catch (e) {
    if (!MISSING.has(e.code)) look?.unsure(`${dir} can't be read (${e.code ?? "error"})`);
    return [];
  }
}

/** The folder of the pack around a module root, or `alone` for modules outside a pack. Never a workspace or the core. */
function packAround(root, alone = path.resolve(root)) {
  // From where it really is, as pack-gate.mjs does: a module root can be a link into a pack.
  let dir = real(root);
  for (let i = 0; i < 4; i++) {
    if (fs.existsSync(path.join(dir, "dodd.config.yaml")) || fs.existsSync(path.join(dir, "ops", "scripts", "dodd.mjs"))) break;
    // A package.json further up is a neighbour's, not the pack's.
    if (fs.existsSync(path.join(dir, "dodd.pack.yaml")) || (i < 2 && fs.existsSync(path.join(dir, "package.json")))) return dir;
    dir = path.dirname(dir);
  }
  return alone;
}

/** The dodd.pack.yaml that pack-gate.mjs ties to a module root: the nearest within four levels, also in a workspace that is a pack itself. */
function packFileOf(root) {
  let dir = real(root);
  for (let i = 0; i < 4; i++, dir = path.dirname(dir)) if (fs.existsSync(path.join(dir, "dodd.pack.yaml"))) return path.join(dir, "dodd.pack.yaml");
  return null;
}

/** The scripts that settings name. A job gets its settings as JSON, so they are read that way here too: a path with a space needs no quotes in YAML. */
function scriptsNamedBy(look, text, reader, folders, home) {
  let value;
  try { value = JSON.stringify(reader?.(text) ?? null); } catch { /* declaration() says it */ }
  for (const form of [text, value ?? ""]) for (const file of filesNamedIn(form, folders, home)) if (SCRIPT.test(file)) look.script(file);
}

/** What a module and its jobs declare, and the scripts its jobs start, wherever they lie. */
function declaredBy(look, moduleDir, coreRoot, reader, home) {
  const manifest = look.declaration(path.join(moduleDir, "dodd.module.yaml"), reader);
  if (home) scriptsNamedBy(look, manifest ?? "", reader, [moduleDir, coreRoot].filter(Boolean), home); // the defaults of its settings
  jobsIn(look, path.join(moduleDir, "jobs"), coreRoot, reader);
}
function jobsIn(look, dir, coreRoot, reader) {
  for (const job of inside(dir, look)) {
    const text = look.declaration(path.join(job, "config.yaml"), reader);
    if (text === null) continue;
    const [, double, single, plain] = /\bcwd["']?\s*:\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^"',}\n#]+))/.exec(text) ?? [];
    const cwd = (double ?? single ?? plain ?? "").trim();
    for (const file of filesNamedIn(text, [job, coreRoot].filter(Boolean).flatMap((base) => [base, path.join(base, cwd)]), "")) if (!NO_TEXT.test(file)) look.script(file);
  }
}

/**
 * What one module needs: what it declares, what its own files use and what the files its pack shares use. Another
 * module's folder counts only when this one reaches into it.
 * `names`: further names to look for; `files` and `texts`: further places, such as a job's script and settings;
 * `prompts`: prompts outside the module (`agent.promptFile`);
 * `cwds`: where its programs run; `repositories`: where its git can fetch besides, so their logins count, but not their hooks; `unsure`: reasons the caller already has.
 */
export function moduleNeeds(moduleDir, { env = process.env, names = [], files = [], texts = [], prompts = [], cwds = [moduleDir], repositories = [], unsure = [] } = {}) {
  const look = search([...secretsOf(env), ...names], env, cwds, repositories);
  if (look.done()) return look.answer();
  for (const reason of unsure) look.unsure(reason);
  const dir = path.resolve(moduleDir);
  const at = real(dir);
  // A linked module has two places: where it is linked, and the pack it lies in.
  const roots = [...new Set([path.dirname(dir), path.dirname(at)])];
  const siblings = new Map(roots.flatMap((root) => inside(root)).filter((d) => real(d) !== at && isModule(d)).map((d) => [real(d), path.basename(d)]));
  const reached = new Set();
  const also = (text) => {
    for (const [folder, name] of siblings) {
      if (text.includes(`/${name}/`) || text.includes(`\\${name}\\`) || (text.includes(name) && new RegExp(`["']\\.\\.["']\\s*,\\s*["']${oneOf([name])}["']`).test(text))) reached.add(folder);
    }
  };
  declaredBy(look, dir, null, yamlReader());
  for (const text of texts) {
    look.source(text, "settings", also);
    // Its settings can name a script that lies elsewhere: { "script": "/home/me/scripts/fetch.mjs" }.
    for (const file of filesNamedIn(text, [dir, ...cwds], homeOf(upper(env)))) if (SCRIPT.test(file)) look.script(file);
  }
  for (const file of prompts) look.prompt(file);
  for (const file of files) look.script(file);
  // Where a linked module lies in no pack, its neighbours there are strangers.
  look.tree([dir, packAround(roots[0]), ...roots.slice(1).map((root) => packAround(root, at))], { skip: siblings, also, own: at });
  for (const folder of reached) look.tree([folder]);
  return look.answer();
}

/**
 * What any installed module needs: for the dashboard and the scheduler, which run the jobs, and for whatever starts
 * both. A pack that is switched off counts too, because it can be switched on without a new start.
 */
export function installedNeeds(workspace, coreRoot, { env = process.env } = {}) {
  const wanted = secretsOf(env);
  if (!wanted.some((name) => !reserved(name))) return { names: [], open: [], why: [] };
  const reader = yamlReader();
  const { roots, unsure } = moduleSources(workspace, coreRoot, { reader });
  // A job runs in the core's folder or in its own, and the updater and the release check call git in the core and in each pack.
  const look = search(wanted, env, [workspace, ...(coreRoot ? [coreRoot] : [])], roots.flatMap((root) => [root, ...inside(root).filter(isModule).map((dir) => path.dirname(real(dir)))]), undefined, true); // an update can run a hook there
  // First what is declared or set, without a limit: requires.secrets, jobs.<job>.secrets, the headers of providers.http.
  for (const reason of unsure) look.unsure(reason);
  const settings = look.declaration(path.join(workspace, "dodd.config.yaml"), unsure.length ? null : reader);
  const home = homeOf(upper(env));
  scriptsNamedBy(look, settings ?? "", reader, [workspace, coreRoot].filter(Boolean), home);
  // A prompt of the workspace that takes the place of a job's own, as the job reads it: a name can hold a comma, or
  // stand behind an alias. Without a YAML reader, or in settings that it can't read, the line has to do.
  let prompts;
  try {
    if (reader) prompts = Object.values(reader(settings ?? "")?.jobs ?? {}).map((job) => job?.agent?.promptFile);
  } catch { /* declaration() says it */ }
  prompts ??= [...(settings ?? "").matchAll(/\bpromptFile["']?\s*:\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^"',}\n#]+))/g)].map(([, double, single, plain]) => (double ?? single ?? plain).trim());
  // A path that leaves the workspace is refused for a job (job-config's workspace-config.ts), so it opens nothing here.
  for (const file of prompts) if (typeof file === "string" && !file.split(/[\\/]/).includes("..")) look.prompt(path.join(workspace, file));
  look.declaration(path.join(workspace, ".dodd", "machine.yaml"), reader);
  const legacy = coreRoot && path.join(coreRoot, "services", "jobs", "definitions");
  if (legacy) jobsIn(look, legacy, coreRoot, reader);
  const packs = new Set();
  for (const root of roots) {
    for (const dir of inside(root, look).filter(isModule)) {
      declaredBy(look, dir, coreRoot, reader, home);
      const at = real(dir);
      if (path.dirname(at) !== real(root)) packs.add(real(packAround(path.dirname(at), at)));
    }
    packs.add(real(packAround(root)));
  }
  for (const file of new Set([...packs, ...roots].map(packFileOf))) if (file) look.declaration(file, reader);
  // An agent's job needs the names of its program and of its configuration as well.
  for (const program of ["claude", "codex", "agy", "git", "gh", "npm"]) look.tool(program);
  // Then the files, each pack up to its own limit.
  for (const pack of [...packs, legacy].filter(Boolean)) look.tree([pack]);
  return look.answer();
}

/** What the packs with tools for agents declare: for the MCP server, which hands each tool its own. */
export function packToolNeeds(workspace, coreRoot, { env = process.env } = {}) {
  const look = search(secretsOf(env), env, [workspace]);
  if (look.done()) return look.answer();
  const { roots, unsure } = moduleSources(workspace, coreRoot);
  for (const reason of unsure) look.unsure(reason);
  const files = roots.flatMap((root) => [root, ...inside(root, look).filter(isModule).map((dir) => path.dirname(real(dir)))]).map(packFileOf);
  for (const file of new Set(files)) {
    if (file && /\btype["']?\s*:\s*["']?tool\b/.test(look.read(file) ?? "")) look.declaration(file, yamlReader());
  }
  return look.answer();
}
