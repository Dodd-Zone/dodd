// What an Edit or Write changes in the two files that the approval guard (lessons-hook.mjs) reads before it answers: this
// computer's registry (.dodd/machine.yaml) and the settings that switch Dodd's hooks on.
//
// The folders of a project are everyday work and pass. Everything else in the registry, and every change of a hook switch,
// is a question that says in words what changes. What can't be read, worked out or shown whole is null: the guard refuses
// it. Only a change that is certain gets an answer here, so each rule below is a short list of what is known. A question
// shows no secret: what looks like one is told by its name.

import fs from "node:fs";
import path from "node:path";
import { maskSecrets } from "../../../packages/core-lib/src/mask-secrets.mjs";
import { protectedBranches, protectedCheckouts, yamlLib } from "./git-guard-lib.mjs";
import { doddPart } from "./guard-program.mjs";

/** The readers of the registry take no longer file. */
const FILE_MAX = 256 * 1024;
/** A question shows every change, so a longer list isn't asked about. */
const SHOWN_MAX = 700;
const EDITS_MAX = 8;

const fold = (p) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);
const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The text of a file with plain line ends, "" when there is none yet, or null: a link, a folder, too long, or not UTF-8. */
function textNow(file) {
  try {
    const at = fs.lstatSync(file);
    if (!at.isFile() || at.size > FILE_MAX) return null;
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file)).replace(/\r\n/g, "\n");
  } catch (e) {
    return e?.code === "ENOENT" ? "" : null;
  }
}

/**
 * The texts that the file can have after the call, or null when that isn't certain. Mostly one; where an edit leaves
 * nothing in place of its text, a tool may take the end of that line away as well, so both count.
 */
function textsAfter(tool, args, before) {
  const plain = (v) => (typeof v === "string" ? v.replace(/\r\n/g, "\n") : null);
  if (tool === "Write") return typeof args.content === "string" && !("edits" in args) && !("old_string" in args) ? [plain(args.content)] : null;
  if ((tool !== "Edit" && tool !== "MultiEdit") || "content" in args || (tool === "MultiEdit") !== Array.isArray(args.edits)) return null;
  const edits = args.edits ?? [args];
  if (!edits.length || edits.length > EDITS_MAX) return null;
  let texts = [before];
  for (const edit of edits) {
    const [from, to] = [plain(edit?.old_string), plain(edit?.new_string)];
    if (!from || to === null) return null;
    const next = [];
    for (const text of texts) {
      const times = text.split(from).length - 1;
      if (!times || (times > 1 && edit.replace_all !== true)) return null;
      next.push(text.split(from).join(to));
      if (!to && !from.endsWith("\n")) next.push(text.split(`${from}\n`).join(to));
    }
    texts = [...new Set(next)];
  }
  return texts;
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/** Signs that one reader takes for the end of a line or for nothing, and another doesn't. */
const ODD_RE = /[^\P{Cc}\t\n]|[\u2028\u2029\uFEFF]/u;
/** The registry as every reader understands it, or null: one plain YAML document with names as keys, and nothing that stands for something else. */
function registryOf(text) {
  const bare = text.replace(/^\uFEFF/, "");
  const yaml = yamlLib();
  if (!yaml || Buffer.byteLength(text) > FILE_MAX || ODD_RE.test(bare) || /^%/m.test(bare)) return null;
  const docs = yaml.parseAllDocuments(bare, { logLevel: "silent" });
  if (docs.length !== 1 || docs[0].errors.length || docs[0].warnings.length) return null;
  let plain = true;
  yaml.visit(docs[0], {
    Node: (_, node) => void (plain &&= !yaml.isAlias(node) && !node.anchor && !node.tag),
    Pair: (_, { key }) => void (plain &&= yaml.isScalar(key) && typeof key.value === "string" && !/^(?:<<|__proto__)$/.test(key.value)),
  });
  const value = plain ? docs[0].toJS() : null;
  return isMap(value) && value.version === 1 ? value : null;
}

/** The parts of the registry that only hold other parts: an empty one says the same as none. */
const holdsOnly = (at) => at[0] === "projects" && (at.length <= 2 || (at[2] === "repos" && at.length <= 4));
/** Everything in which two registries differ, name by name: [{ at, from, to }]. A part that comes or goes is told by what is in it. */
function* differences(from, to, at = []) {
  if (same(from, to)) return;
  const none = (v, other) => (v === undefined && isMap(other) && (holdsOnly(at) || Object.keys(other).length) ? {} : v);
  const [a, b] = [none(from, to), none(to, from)];
  if (!isMap(a) || !isMap(b)) yield { at, from, to };
  else for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) yield* differences(a[name], b[name], [...at, name]);
}

/** Is this difference only about where a project's folders are? */
function isFolder({ at, to }) {
  if (at[0] !== "projects") return false;
  if (at.length === 3 && at[2] === "dirs") return to === undefined || (Array.isArray(to) && to.every((v) => typeof v === "string"));
  return at.length === 5 && at[2] === "repos" && at[4] === "base" && (to === undefined || typeof to === "string");
}

/** What the git guard protects with this text of the registry, as [what, name]: asked of the git guard itself. */
function guardedWith(text, ws) {
  const how = { home: ws, readFile: (file) => (path.basename(file) === "machine.yaml" ? text : fs.readFileSync(file, "utf8")) };
  return [
    ...protectedCheckouts(how).map((e) => [`${e.kind} ${fold(path.resolve(e.path))}`, `take the protection off the folder ${word(e.path)}`]),
    ...protectedBranches(how).map((e) => [`branch ${e.repo}:${e.branch}`, `take the protection off the branch ${word(e.branch)} of ${word(e.repo)}`]),
  ];
}

/** A name or value for a question: nothing in it is invisible, and words of its own stand in quotes. */
const word = (v) => (typeof v === "string" && /^[\w.@:/\\-]+$/.test(v) ? v : (JSON.stringify(v) ?? "nothing")).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);
const changed = (name, from, to) => (from === undefined ? `add ${name}: ${word(to)}` : to === undefined ? `remove ${name}, now ${word(from)}` : `change ${name} from ${word(from)} to ${word(to)}`);

function sayDifference({ at, from, to }) {
  if (at[0] === "packOverrides" && at.length === 3 && at[2] === "enabled" && typeof to === "boolean") return `turn the pack ${word(at[1])} ${to ? "on" : "off"} on this computer`;
  return changed(at.map(word).join("."), from, to);
}

function registryChange(tool, args, file, ws) {
  const own = path.join(ws, ".dodd", "machine.yaml");
  const folder = (p) => fold(fs.realpathSync.native(path.dirname(p)));
  if (fold(path.basename(file)) !== "machine.yaml" || folder(file) !== folder(own)) return null;
  const before = textNow(file);
  const was = before === null ? null : before === "" ? { version: 1 } : registryOf(before);
  const texts = was && textsAfter(tool, args, before);
  if (!texts) return null;
  const guarded = guardedWith(before, ws);
  const asks = new Set();
  for (const text of texts) {
    const now = registryOf(text);
    if (!now) return null;
    const all = [...differences(was, now)];
    const kept = new Set(guardedWith(text, ws).map(([what]) => what));
    const lost = guarded.filter(([what]) => !kept.has(what)).map(([, says]) => says);
    // One thing to ask about, and the question tells everything that the call changes.
    if (lost.length || !all.every(isFolder)) for (const says of [...lost, ...all.map(sayDifference)]) asks.add(says);
  }
  return [...asks];
}

// ---------------------------------------------------------------------------
// The settings
// ---------------------------------------------------------------------------

function switchChange(tool, args, file) {
  const before = textNow(file);
  const texts = before === null ? null : textsAfter(tool, args, before);
  const was = texts && doddPart(before);
  if (!was) return null;
  const asks = new Set();
  for (const text of texts) {
    const now = doddPart(text);
    if (now === null) return null;
    for (const says of sayParts(JSON.parse(was), JSON.parse(now))) asks.add(says);
  }
  return asks.size ? [...asks] : null; // the guard found a change, so nothing to tell means that it isn't understood
}

/** May a question show the value of this variable: a short text that nobody takes for a secret? */
const isPlain = (name, value) => typeof value === "string" && value.length <= 80 && maskSecrets(`${name}=${value}`) === `${name}=${value}`;
/** What differs between two of Dodd's parts of the settings (doddPart), in words. */
function* sayParts([offBefore, ...before], [offNow, ...now]) {
  if (!same(offBefore, offNow)) yield offNow ? "switch every hook off (disableAllHooks)" : "switch the hooks on again (disableAllHooks)";
  for (const [i, name] of ["env", "plugin", "marketplace", "installed plugin", "hooks"].entries()) {
    const [a, b] = [new Map(before[i]), new Map(now[i])];
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      const [from, to] = [a.get(key), b.get(key)];
      if (same(from, to)) continue;
      if (name === "plugin" && typeof (to ?? false) === "boolean") yield `turn the plugin ${word(key)} ${to ? "on" : "off"}`;
      // The old value stays out of the question: only names are told of what stands in the settings.
      else yield to === undefined ? `remove the ${name} entry ${word(key)}` : `${from === undefined ? "add" : "change"} the ${name} entry ${word(key)}${name === "env" && !isPlain(key, to) ? " (its value isn't shown here)" : `: ${word(to)}`}`;
    }
  }
}

/**
 * What a call of a file tool changes in such a file (`kind`: "registry" or "hooks"), as a list of sentences for one
 * question. Empty: only a project's folders, so it passes. Null: not certain, so it is refused.
 */
export function fileChange(kind, tool, args, file, ws) {
  try {
    const says = kind === "registry" ? registryChange(tool, args, file, ws) : kind === "hooks" ? switchChange(tool, args, file) : null;
    return says && says.join("; ").length <= SHOWN_MAX ? says.map((one) => maskSecrets(one)) : null;
  } catch {
    return null;
  }
}
