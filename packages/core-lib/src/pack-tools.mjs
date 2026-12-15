// Pack MCP tools (v0.51 package A): the `tool` contribution's descriptor contract.
//
// A contract pack declares a tool in dodd.pack.yaml. `entry` is a static JSON descriptor and the
// handler it names is listed in `files`, so the installed identity covers both:
//
//   contributions:
//     - { id: fx-echo, type: tool, entry: tools/fx-echo.json, files: [tools/fx-echo.mjs] }
//
// tools/fx-echo.json (schema dodd.tool/1, at most MAX_TOOL_DESCRIPTOR_BYTES):
//   { "schema": "dodd.tool/1", "name": "fx_echo", "description": "...",
//     "inputSchema": { "type": "object", "properties": { "text": { "type": "string", "maxLength": 200 } } },
//     "grants": ["task.get"], "handler": "tools/fx-echo.mjs" }
//
// Reading a descriptor never runs pack code. A tool is active only while its pack is active in the
// gate (pack-gate.mjs), the contribution is active, the descriptor is valid, the handler is a file
// the installed identity covers, and the name is neither reserved nor claimed twice. Two active
// tools with one name are a conflict: neither is exposed. A name the core server registers is
// reserved, so a pack can never shadow a core tool. This module only decides what could be
// exposed; the dispatcher also requires the tool's own owner grant on every list and call.
// Selftest: node packages/core-lib/src/pack-tools.selftest.mjs

import fs from "node:fs";
import path from "node:path";
import { gatePacks, identityFiles, installedIdentity } from "./pack-gate.mjs";
import { isFileInside, moduleCandidates, moduleRootsOf, readCoreVersion } from "./pack-commands.mjs";

export const TOOL_DESCRIPTOR_SCHEMA = "dodd.tool/1";
export const MAX_TOOL_DESCRIPTOR_BYTES = 64 * 1024;
export const MAX_TOOLS_PER_PACK = 32;
/** Host actions a handler may need. Exposing the tool itself takes its own owner grant (the dispatcher checks it). */
export const GRANTABLE_TOOL_ACTIONS = Object.freeze(["task.get"]);
/** Names no pack may expose: `wt_land` stays a CLI-only command by owner decision. */
export const RESERVED_TOOL_NAMES = Object.freeze(["wt_land"]);
/** The core's own namespace. */
export const RESERVED_TOOL_PREFIXES = Object.freeze(["dodd_"]);
export const DEFAULT_TOOL_TIMEOUT_MS = 30_000;
export const MAX_TOOL_TIMEOUT_MS = 120_000;

/** A tool name: 2 to 48 lower-case letters, digits and underscores, starting with a letter (clients prefix it). */
export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]{1,47}$/;
const TOOL_NAME = TOOL_NAME_PATTERN;
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const HANDLER_EXT = /\.(mjs|cjs|js)$/;
const MAX_PROPERTIES = 32;
const MAX_ENUM = 64;
const MAX_SCHEMA_TEXT = 1000;
const MAX_STRING = 100_000;
const MAX_ITEMS = 1000;
const ANNOTATIONS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isText = (v, max) => typeof v === "string" && v.trim() !== "" && v.length <= max;
const isCount = (v, max) => Number.isSafeInteger(v) && v >= 0 && v <= max;

function onlyKeys(obj, allowed, at, add, code = "unknown-key") {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) add(`${at}.${k}`, code, `unknown key '${k}'`);
}

/** A relative path that stays inside the pack: no absolute path, drive, backslash or `..`. */
function isSafeRelativePath(p) {
  if (typeof p !== "string" || !p || p.length > 200 || p.includes("\\") || p.includes("\0")) return false;
  if (p.startsWith("/") || p.includes(":")) return false;
  return !p.split("/").some((s) => s === ".." || s === "" || s === ".");
}

// ------------------------------------------------------------------ input schema subset

const SCALARS = ["string", "integer", "number", "boolean"];

/**
 * One argument's schema: a string, integer, number or boolean, or an array of those. Anything else
 * (nested objects, $ref, combinators, patterns) is rejected, so the host can check arguments itself.
 */
function checkProperty(s, at, add, inArray = false) {
  if (!isObject(s)) return add(at, "invalid-schema", "a property schema is a mapping");
  const types = inArray ? SCALARS : [...SCALARS, "array"];
  if (!types.includes(s.type)) return add(`${at}.type`, "invalid-schema", `type must be one of ${types.join(", ")}`);
  const common = inArray ? ["type"] : ["type", "description"];
  const extra = {
    string: ["enum", "minLength", "maxLength"],
    integer: ["minimum", "maximum"],
    number: ["minimum", "maximum"],
    boolean: [],
    array: ["items", "minItems", "maxItems"],
  }[s.type];
  onlyKeys(s, [...common, ...extra], at, add, "invalid-schema");
  if (has(s, "description") && !isText(s.description, MAX_SCHEMA_TEXT)) add(`${at}.description`, "invalid-schema", `description is text of at most ${MAX_SCHEMA_TEXT} characters`);
  if (s.type === "string") {
    if (has(s, "enum") && !(Array.isArray(s.enum) && s.enum.length && s.enum.length <= MAX_ENUM && s.enum.every((x) => typeof x === "string" && x.length <= 200) && new Set(s.enum).size === s.enum.length)) {
      add(`${at}.enum`, "invalid-schema", `enum is a list of 1 to ${MAX_ENUM} distinct strings`);
    }
    for (const k of ["minLength", "maxLength"]) if (has(s, k) && !isCount(s[k], MAX_STRING)) add(`${at}.${k}`, "invalid-schema", `${k} is an integer from 0 to ${MAX_STRING}`);
    if (isCount(s.minLength, MAX_STRING) && isCount(s.maxLength, MAX_STRING) && s.minLength > s.maxLength) add(at, "invalid-schema", "minLength is above maxLength");
  }
  if (s.type === "integer" || s.type === "number") {
    for (const k of ["minimum", "maximum"]) if (has(s, k) && !Number.isFinite(s[k])) add(`${at}.${k}`, "invalid-schema", `${k} is a finite number`);
    if (Number.isFinite(s.minimum) && Number.isFinite(s.maximum) && s.minimum > s.maximum) add(at, "invalid-schema", "minimum is above maximum");
  }
  if (s.type === "array") {
    if (!has(s, "items")) add(`${at}.items`, "invalid-schema", "an array names its items");
    else checkProperty(s.items, `${at}.items`, add, true);
    for (const k of ["minItems", "maxItems"]) if (has(s, k) && !isCount(s[k], MAX_ITEMS)) add(`${at}.${k}`, "invalid-schema", `${k} is an integer from 0 to ${MAX_ITEMS}`);
    if (isCount(s.minItems, MAX_ITEMS) && isCount(s.maxItems, MAX_ITEMS) && s.minItems > s.maxItems) add(at, "invalid-schema", "minItems is above maxItems");
  }
}

function checkInputSchema(s, at, add) {
  if (!isObject(s)) return add(at, "invalid-schema", "inputSchema is a mapping");
  onlyKeys(s, ["type", "properties", "required", "additionalProperties"], at, add, "invalid-schema");
  if (s.type !== "object") add(`${at}.type`, "invalid-schema", "inputSchema.type must be 'object'");
  if (has(s, "additionalProperties") && s.additionalProperties !== false) add(`${at}.additionalProperties`, "invalid-schema", "additionalProperties may only be false: arguments are closed");
  const props = has(s, "properties") ? s.properties : {};
  if (!isObject(props)) return add(`${at}.properties`, "invalid-schema", "properties is a mapping");
  const names = Object.keys(props);
  if (names.length > MAX_PROPERTIES) add(`${at}.properties`, "invalid-schema", `at most ${MAX_PROPERTIES} properties`);
  for (const n of names) {
    if (!FIELD.test(n)) add(`${at}.properties.${n}`, "invalid-schema", "a property name is letters, digits and underscores");
    else checkProperty(props[n], `${at}.properties.${n}`, add);
  }
  if (has(s, "required")) {
    const req = s.required;
    if (!Array.isArray(req) || req.some((x) => typeof x !== "string" || !has(props, x)) || new Set(req).size !== req.length) {
      add(`${at}.required`, "invalid-schema", "required lists distinct declared property names");
    }
  }
}

/** Check a closed input schema on its own (a project app's save or trigger schema). Returns the error messages. */
export function checkToolInputSchema(schema) {
  const errors = [];
  checkInputSchema(schema, "$", (p, _code, message) => errors.push(`${p}: ${message}`));
  return errors;
}

// ------------------------------------------------------------------ descriptor

/**
 * Parse and validate a tool descriptor (JSON text, bytes, or a parsed object).
 * Returns { ok, descriptor?, errors }. `descriptor` is a normalized copy; absent on failure.
 */
export function parseToolDescriptor(input) {
  const errors = [];
  const add = (p, code, message) => errors.push({ path: p, code, message });
  let d = input;
  if (typeof input === "string" || input instanceof Uint8Array) {
    const bytes = typeof input === "string" ? Buffer.from(input, "utf8") : Buffer.from(input);
    if (bytes.length > MAX_TOOL_DESCRIPTOR_BYTES) return { ok: false, errors: [{ path: "$", code: "too-large", message: `a tool descriptor is at most ${MAX_TOOL_DESCRIPTOR_BYTES} bytes` }] };
    try {
      d = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      return { ok: false, errors: [{ path: "$", code: "unparseable", message: "a tool descriptor is UTF-8 JSON" }] };
    }
  }
  if (!isObject(d)) return { ok: false, errors: [{ path: "$", code: "invalid", message: "a tool descriptor is a JSON object" }] };
  if (d.schema !== TOOL_DESCRIPTOR_SCHEMA) {
    return { ok: false, errors: [{ path: "$.schema", code: "unsupported-schema", message: `schema must be '${TOOL_DESCRIPTOR_SCHEMA}'` }] };
  }
  onlyKeys(d, ["schema", "name", "title", "description", "inputSchema", "grants", "handler", "timeoutMs", "annotations"], "$", add);
  if (typeof d.name !== "string" || !TOOL_NAME.test(d.name)) add("$.name", "invalid", "name is 2 to 48 lower-case letters, digits and underscores, starting with a letter");
  if (has(d, "title") && !isText(d.title, 100)) add("$.title", "invalid", "title is text of at most 100 characters");
  if (!isText(d.description, 2000)) add("$.description", "invalid", "description is text of at most 2000 characters");
  checkInputSchema(d.inputSchema, "$.inputSchema", add);
  if (d.grants !== undefined && (!Array.isArray(d.grants) || new Set(d.grants).size !== d.grants.length || d.grants.some((g) => !GRANTABLE_TOOL_ACTIONS.includes(g)))) {
    add("$.grants", "invalid", `grants lists distinct host actions the handler needs, from: ${GRANTABLE_TOOL_ACTIONS.join(", ")}`);
  }
  if (!isSafeRelativePath(d.handler) || !HANDLER_EXT.test(d.handler)) add("$.handler", "unsafe-path", "handler is a relative .mjs, .cjs or .js path inside the pack");
  if (has(d, "timeoutMs") && !(Number.isSafeInteger(d.timeoutMs) && d.timeoutMs >= 1000 && d.timeoutMs <= MAX_TOOL_TIMEOUT_MS)) {
    add("$.timeoutMs", "invalid", `timeoutMs is an integer from 1000 to ${MAX_TOOL_TIMEOUT_MS}`);
  }
  if (has(d, "annotations")) {
    if (!isObject(d.annotations)) add("$.annotations", "invalid", "annotations is a mapping");
    else {
      onlyKeys(d.annotations, ANNOTATIONS, "$.annotations", add);
      for (const k of ANNOTATIONS) if (has(d.annotations, k) && typeof d.annotations[k] !== "boolean") add(`$.annotations.${k}`, "invalid", `${k} is true or false`);
    }
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    errors,
    descriptor: {
      schema: TOOL_DESCRIPTOR_SCHEMA,
      name: d.name,
      ...(d.title !== undefined ? { title: d.title } : {}),
      description: d.description,
      inputSchema: structuredClone({ ...d.inputSchema, additionalProperties: false }),
      grants: [...(d.grants ?? [])],
      handler: d.handler,
      timeoutMs: d.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS,
      ...(d.annotations !== undefined ? { annotations: { ...d.annotations } } : {}),
    },
  };
}

function checkValue(s, v, at, add) {
  if (s.type === "string") {
    if (typeof v !== "string") return add(at, `${at} must be a string`);
    if (s.enum && !s.enum.includes(v)) return add(at, `${at} must be one of ${s.enum.join(", ")}`);
    if (v.length > (s.maxLength ?? MAX_STRING) || v.length < (s.minLength ?? 0)) add(at, `${at} has the wrong length`);
  } else if (s.type === "integer" || s.type === "number") {
    if (typeof v !== "number" || !Number.isFinite(v) || (s.type === "integer" && !Number.isSafeInteger(v))) return add(at, `${at} must be ${s.type === "integer" ? "an integer" : "a number"}`);
    if ((s.minimum !== undefined && v < s.minimum) || (s.maximum !== undefined && v > s.maximum)) add(at, `${at} is out of range`);
  } else if (s.type === "boolean") {
    if (typeof v !== "boolean") add(at, `${at} must be true or false`);
  } else if (s.type === "array") {
    if (!Array.isArray(v)) return add(at, `${at} must be a list`);
    if (v.length > (s.maxItems ?? MAX_ITEMS) || v.length < (s.minItems ?? 0)) return add(at, `${at} has the wrong number of items`);
    v.forEach((x, i) => checkValue(s.items, x, `${at}[${i}]`, add));
  }
}

/** Check call arguments against a validated descriptor's input schema. Returns { ok, errors: [{ path, message }] }. */
export function validateToolArguments(inputSchema, args) {
  const errors = [];
  const add = (p, message) => errors.push({ path: p, message });
  const value = args === undefined || args === null ? {} : args;
  if (!isObject(value)) return { ok: false, errors: [{ path: "arguments", message: "arguments must be an object" }] };
  const props = inputSchema.properties ?? {};
  for (const k of Object.keys(value)) if (!has(props, k)) add(k, `unknown argument '${k}'`);
  for (const k of inputSchema.required ?? []) if (!has(value, k) || value[k] === undefined) add(k, `'${k}' is required`);
  for (const [k, s] of Object.entries(props)) if (has(value, k) && value[k] !== undefined) checkValue(s, value[k], k, add);
  return { ok: !errors.length, errors };
}

// ------------------------------------------------------------------ discovery

function readDescriptor(packDir, entry) {
  const file = path.resolve(packDir, entry);
  if (!isFileInside(file, packDir)) return { ok: false, errors: [{ path: "entry", code: "entry-missing", message: `'${entry}' is not a file inside the pack` }] };
  const st = fs.statSync(file);
  if (st.size > MAX_TOOL_DESCRIPTOR_BYTES) return { ok: false, errors: [{ path: "$", code: "too-large", message: `a tool descriptor is at most ${MAX_TOOL_DESCRIPTOR_BYTES} bytes` }] };
  return parseToolDescriptor(fs.readFileSync(file));
}

const off = (code, message) => ({ state: "off", reason: { code, message } });

/**
 * Every tool the installed packs declare, with its state. `reserved` lists the names the core
 * server registers. With `identity`, each active tool (each named `only`, when given) carries its
 * pack's installed `artifact` identity from this same gate pass. Returns { tools: [{ name, contribution, pack, version, packDir, entry, handlerFile,
 * descriptor, state, reason }], errors } where `state` is "active" or "off"; `name` is null when the
 * descriptor cannot be read. Never runs pack code.
 */
export function listPackTools({ workspaceRoot, coreRoot = null, coreVersion = null, moduleRoots = null, reserved = [], identity = false, only = null }) {
  const roots = moduleRoots ?? moduleRootsOf(workspaceRoot, coreRoot);
  const modules = moduleCandidates(roots);
  if (!modules.length) return { tools: [], errors: [] };
  const { decisions, errors } = gatePacks({ workspaceRoot, coreRoot, coreVersion: coreVersion ?? readCoreVersion(coreRoot), modules });
  const tools = [];
  const seen = new Set();
  const folderOf = new Map();
  for (const { folder } of decisions) {
    if (!folder || folder.kind !== "contract" || !folder.manifest || seen.has(folder)) continue;
    seen.add(folder);
    const declared = folder.manifest.contributions.filter((c) => c.type === "tool");
    let covered = null;
    for (const [i, c] of declared.entries()) {
      const base = { name: null, contribution: c.id, pack: folder.id, version: folder.manifest.version, packDir: folder.dir, entry: c.entry ?? null, handlerFile: null, descriptor: null };
      const contribution = folder.contributions?.get(c.id);
      let status = { state: "active", reason: null };
      let parsed = null;
      if (c.entry) {
        try {
          parsed = readDescriptor(folder.dir, c.entry);
        } catch {
          parsed = { ok: false, errors: [{ path: "entry", code: "entry-unreadable", message: `'${c.entry}' cannot be read` }] };
        }
      }
      if (parsed?.ok) Object.assign(base, { name: parsed.descriptor.name, descriptor: parsed.descriptor, handlerFile: path.resolve(folder.dir, parsed.descriptor.handler) });
      if (folder.held) status = { state: "off", reason: folder.reasons?.[0] ?? { code: folder.state, message: `pack '${folder.id}' is ${folder.state}` } };
      else if (contribution && contribution.state !== "active") status = { state: "off", reason: contribution.reason ?? { code: "disabled", message: `tool '${c.id}' is off` } };
      else if (i >= MAX_TOOLS_PER_PACK) status = off("too-many-tools", `pack '${folder.id}' declares more than ${MAX_TOOLS_PER_PACK} tools`);
      else if (!c.entry) status = off("entry-missing", `tool '${c.id}' names no descriptor in entry`);
      else if (!parsed.ok) status = off(parsed.errors[0].code === "entry-missing" ? "entry-missing" : "invalid-descriptor", `tool '${c.id}': ${parsed.errors.slice(0, 3).map((e) => `${e.path}: ${e.message}`).join("; ")}`);
      else {
        // The handler's whole folder must be a listed folder, so what it loads beside it is hashed too.
        covered ??= identityFiles(folder.dir, folder.manifest);
        const handlerDir = parsed.descriptor.handler.split("/").slice(0, -1).join("/");
        if (!handlerDir || !covered.dirs.includes(handlerDir) || !covered.files.includes(parsed.descriptor.handler) || !isFileInside(base.handlerFile, folder.dir)) {
          status = off("handler-uncovered", `tool '${c.id}': handler '${parsed.descriptor.handler}' must be in a folder the pack lists in a contribution's files (such as ${handlerDir || "tools"}/)`);
        }
      }
      tools.push({ ...base, ...status });
      folderOf.set(tools.at(-1), folder);
    }
  }
  // Names: reserved and core names are refused; a name two active tools claim is exposed by neither.
  const taken = new Set([...RESERVED_TOOL_NAMES, ...reserved]);
  const claims = new Map();
  for (const t of tools) {
    if (t.state !== "active") continue;
    if (taken.has(t.name) || RESERVED_TOOL_PREFIXES.some((p) => t.name.startsWith(p))) {
      Object.assign(t, off("reserved-name", `tool name '${t.name}' is reserved for the core`));
    } else claims.set(t.name, [...(claims.get(t.name) ?? []), t]);
  }
  for (const [name, group] of claims) {
    if (group.length < 2) continue;
    const owners = group.map((t) => `${t.pack}/${t.contribution}`).join(", ");
    for (const t of group) Object.assign(t, off("name-conflict", `tool name '${name}' is declared by more than one active tool (${owners}); turn one off`));
  }
  // The installed identity of each active tool's pack (the bytes the gate checked against a lock, else
  // computed once per pack), for callers binding authority in this same pass. `only` limits it to one name.
  if (identity) {
    const ids = new Map();
    for (const t of tools) {
      if (t.state !== "active" || (only !== null && t.name !== only)) continue;
      const f = folderOf.get(t);
      if (!ids.has(f)) ids.set(f, f.artifact ?? installedIdentity(f.dir, f.manifest) ?? null);
      t.artifact = ids.get(f);
    }
  }
  return { tools, errors };
}
