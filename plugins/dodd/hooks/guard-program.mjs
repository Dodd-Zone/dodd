// What the approval guard (lessons-hook.mjs) protects besides the approvals: the installed Dodd itself, and the part of a
// harness's settings that switches Dodd's hooks on. An agent changes Dodd in a worktree; an update installs it.
//
// It reads settings only to compare Dodd's part before and after an edit. No answer names what stands in them.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The variables that say where a harness keeps its settings. */
export const HOME_NAMES = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME", "GEMINI_HOME"];

const within = (target, root) => target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const exists = (...parts) => fs.existsSync(path.join(...parts));

/** Every folder that holds an installed Dodd: beside the workspace, and the copy of the plugin that each harness keeps. */
function installedRoots(ws, env) {
  const org = path.dirname(path.resolve(ws));
  const roots = [];
  try {
    const versions = path.join(org, "versions");
    // Only when a release of Dodd is in it: another folder can have that name too.
    if (fs.readdirSync(versions).some((name) => /^dodd-core@/i.test(name) || exists(versions, name, "plugins", "dodd") || exists(versions, name, "dodd.pack.yaml"))) roots.push(versions);
  } catch {
    /* no versions */
  }
  if (exists(org, "dodd-core", "plugins", "dodd")) roots.push(path.join(org, "dodd-core"));
  try {
    for (const name of fs.readdirSync(path.join(org, "packages"))) if (exists(org, "packages", name, "dodd.pack.yaml")) roots.push(path.join(org, "packages", name));
  } catch {
    /* no packages */
  }
  for (const home of claudeHomes(env)) for (const name of ["dodd", "dodd-mods"]) roots.push(path.join(home, "plugins", "cache", name));
  roots.push(path.join(env.AGY_HOME || env.ANTIGRAVITY_HOME || env.GEMINI_HOME || path.join(os.homedir(), ".gemini"), "config", "plugins", "dodd"));
  return roots;
}
const claudeHomes = (env) => [...new Set([env.CLAUDE_CONFIG_DIR, path.join(os.homedir(), ".claude")].filter(Boolean).map((p) => path.resolve(p)))];

/** The names of the installed folders beside the workspace, and of the settings files, in a text that can't be read step by step. */
export function namesInstalled(ws, env) {
  const org = path.dirname(path.resolve(ws));
  const names = installedRoots(ws, env).filter((root) => root.startsWith(org + path.sep)).map((root) => path.basename(root).replace(/[^\w-]/g, "\\$&"));
  return [
    ["program", new RegExp(String.raw`(?<![\w-])(?:dodd-core|${[...names, ""].join("|")}packages(?=[\s\\/*]*(?:$|\s))|plugins[\\/]cache)(?![\w-])`, "i")],
    ["hooks", /(?<![\w-])(?:settings(?:\.local)?\.json|installed_plugins\.json|hooks\.json|CLAUDE_CONFIG_DIR|CODEX_HOME)\b|(?:^|[\s\\/])\.(?:claude|codex)(?![\w-])/i],
  ];
}

/** Is there a checkout of its own (`.git`) between the file and the installed folder it is in, a worktree for example? */
function ownCheckout(file, root) {
  for (let dir = path.dirname(file); dir.length > root.length; dir = path.dirname(dir)) if (exists(dir, ".git")) return true;
  return false;
}

/** The files with which a harness switches Dodd's hooks on, for this workspace and this user. */
const switchFiles = (ws, env) => [
  ...["settings.json", "settings.local.json"].flatMap((name) => [path.join(ws, ".claude", name), ...claudeHomes(env).map((home) => path.join(home, name))]),
  ...claudeHomes(env).map((home) => path.join(home, "plugins", "installed_plugins.json")),
  path.join(env.CODEX_HOME || path.join(os.homedir(), ".codex"), "hooks.json"),
];

const known = new WeakMap();
/**
 * "program" when `file` is in an installed Dodd, "hooks" when it is one of the files that switch its hooks on, else "".
 * `look` reads a path as the file system does (or its text only). `whole`: the file or folder is deleted or moved, so
 * what is in it counts as well. The folders are looked up once for each `look`.
 */
export function programKind(file, { ws, env, look, whole = false }) {
  const target = look(file);
  if (!known.has(look)) known.set(look, [installedRoots(ws, env), switchFiles(ws, env)]);
  const [roots, switches] = known.get(look);
  const reaches = (root) => within(target, root) || (whole && within(root, target));
  for (const root of roots) {
    const real = look(root);
    if (reaches(real) && !(within(target, real) && ownCheckout(target, real))) return "program";
    // The link to a release itself.
    if (whole && look(path.dirname(root)) === look(path.dirname(file)) && path.basename(root).toLowerCase() === path.basename(file).toLowerCase()) return "program";
  }
  return switches.some((f) => reaches(look(f))) ? "hooks" : "";
}

/** Dodd's part of a settings file as one text, or null when the file can't be read as JSON. */
export function doddPart(text) {
  let all;
  try {
    all = JSON.parse(text.replace(/^﻿/, "") || "{}");
  } catch {
    return null;
  }
  if (!all || typeof all !== "object") return null;
  const named = (value) => /dodd|codex-hook\.mjs/i.test(JSON.stringify(value) ?? "");
  const pick = (value, test) => Object.entries(value && typeof value === "object" ? value : {}).filter(([k, v]) => test(k, v)).sort(([a], [b]) => (a < b ? -1 : 1));
  const own = (k, v) => /dodd/i.test(k) || named(v);
  return JSON.stringify([
    all.disableAllHooks ?? false,
    pick(all.env, (k) => /^DODD_/i.test(k)),
    pick(all.enabledPlugins, own),
    pick(all.extraKnownMarketplaces, own),
    pick(all.plugins, own),
    pick(all.hooks, (k, v) => named(v)).map(([k, v]) => [k, Array.isArray(v) ? v.filter(named) : v]),
  ]);
}

/** Words that only stand in the part of the settings that is Dodd's. */
const SWITCH_WORDS_RE = /disableAllHooks|\bDODD_|dodd|codex-hook\.mjs|enabledPlugins/i;
const SETTINGS_RE = /(?:^|[\\/])\.claude[\\/]settings(?:\.local)?\.json$/i;
/**
 * Does this call of a file tool change Dodd's part of a settings file? `file`: its full path. A project's own settings
 * count as well, because they can switch every hook off. Without a text to compare (a patch of another harness) a change
 * of the files of switchFiles counts.
 */
export function changesSwitch(tool, args, file, { ws, env, look }) {
  const listed = switchFiles(ws, env).some((f) => look(f) === look(file));
  if (!listed && !SETTINGS_RE.test(file)) return false;
  let before = "";
  try {
    before = fs.readFileSync(file, "utf8");
  } catch {
    /* a new file */
  }
  // The tools find a text with other line ends too.
  const lines = (text) => (typeof text === "string" ? text.replace(/\r\n/g, "\n") : text);
  before = lines(before);
  const edits = Array.isArray(args.edits) ? args.edits : [args];
  let after = before;
  if (typeof args.content === "string") after = lines(args.content);
  else {
    for (const { replace_all: all, ...edit } of edits) {
      const [from, to] = [lines(edit.old_string), lines(edit.new_string)];
      if (typeof from !== "string" || typeof to !== "string") return listed;
      // Not found here, but a tool may still find it: then the words decide.
      if (from && !after.includes(from) && (SWITCH_WORDS_RE.test(from) || SWITCH_WORDS_RE.test(to))) return true;
      if (from) after = all ? after.replaceAll(from, () => to) : after.replace(from, () => to);
      else after = to;
    }
  }
  const [a, b] = [doddPart(before), doddPart(after)];
  // A file that no longer can be read switches everything in it off.
  return b === null ? a !== null : b !== (a ?? doddPart("{}"));
}
