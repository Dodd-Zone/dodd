// Pack host contract (v0.50 package 2.4): the portable pack manifest, the tracked
// `dodd.packs.lock.json`, artifact identity, host compatibility and dependency resolution.
//
// Pure data in, data out. Nothing here touches the network, the dashboard, a module loader,
// credentials, private machine overrides or a running pack: activation and installation
// are later packages. A caller passes the host facts (core version, pack API versions,
// platform, capabilities) and the manifests it found; this module says what could run and why not.
//
// Semver comes from version.mjs (the helper `requires.core` already uses), so a pack range and a
// module range mean the same thing. That grammar is x.y.z only: no pre-release tags.
//
// Selftest: node packages/core-lib/src/pack-host.selftest.mjs

import { createHash } from "node:crypto";
import fs from "node:fs";
import YAML from "yaml";
import { compareVersions, satisfiesRange } from "./version.mjs";
import { trimTrailingSlashes } from "./trim-text.mjs";
import { PACK_STATE_POLICY, isValidPackId } from "./state-layout.mjs";

export const PACK_MANIFEST_SCHEMA = "dodd.pack/1";
const LOCK_V1 = "dodd.packs.lock/1";
const LOCK_V2 = "dodd.packs.lock/2";
/** Lock schemas this core reads. Any other schema, including a later one, is invalid (fail closed). */
export const PACKS_LOCK_SCHEMAS = Object.freeze([LOCK_V1, LOCK_V2]);
/** The schema the lock writer writes. */
export const PACKS_LOCK_SCHEMA = LOCK_V2;
export const LOCK_FILE_NAME = "dodd.packs.lock.json";
/**
 * Where a `release` entry may come from: only `Dodd-Zone` repos (source id `dodd-zone`) at a tag (Q23). This table is code on purpose: no
 * config key, environment variable or lock field can add a source. Tests pass their own table as an argument.
 */
export const TRUSTED_SOURCES = Object.freeze({ "dodd-zone": Object.freeze({ kind: "github", host: "github.com", owner: "Dodd-Zone" }) });
/** The reserved source of an `adopted` entry: bytes the owner confirmed by hash, never updated from anywhere. */
export const LOCAL_SOURCE = "local";
/** Pack API versions this host can run. A manifest names the one it was written for. */
export const HOST_PACK_APIS = Object.freeze([1]);
export const CONTRIBUTION_TYPES = Object.freeze(["provider", "startup", "page", "job", "service", "command", "tool", "route"]);
export const PLATFORMS = Object.freeze(["win32", "darwin", "linux"]);
export const CONFIG_SCOPES = Object.freeze(["workspace", "project", "repo"]);
export const MAX_DOCUMENT_BYTES = 1024 * 1024;
const MAX_CONTRIBUTION_FILES = 64;

// One pack id rule for manifests and for .dodd/packs/<id>/ state folders.
const PACK_ID = PACK_STATE_POLICY.idPattern;
const CONTRIBUTION_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const CAPABILITY = /^[a-z][a-z0-9.-]{0,63}$/;
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const DIGEST = /^[0-9a-f]{64}$/;
const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const REPO_NAME = /^(?!.*\.git$)[a-z0-9][a-z0-9._-]{0,99}$/i;
const COMMIT = /^[0-9a-f]{40}$/;
// Module names are any non-empty string in a module manifest. In the portable lock a name is 1 to 128 characters
// that cannot look like a path (no slash, backslash or colon), hold a control character, be only spaces, or be . or ..
const MODULE_NAME = /^(?!\.{1,2}$)(?!\s*$)[^\\/:\x00-\x1f]{1,128}$/;

export { isValidPackId };

// ------------------------------------------------------------------ small validation kit

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** Collects { path, code, message } problems; never throws on bad input. */
function collector() {
  const errors = [];
  const add = (path, code, message) => errors.push({ path, code, message });
  return { errors, add };
}

/** Name an unknown key. Without the space after a colon YAML takes "key:value" for one key, so the name ends at the colon. */
function unknownKey(k, path, add) {
  const name = k.split(":")[0];
  const shown = /^[\w.-]{1,64}$/.test(name);
  add(shown ? `${path}.${name}` : path, "unknown-key", `unknown key${shown ? ` '${name}'` : ", and its name can't be shown"}${k.includes(":") ? " (a space may be missing after the colon)" : ""}`);
}

/** Reject unknown keys, except `x-` extensions. Strictness also keeps machine paths out of the lock. */
function onlyKeys(obj, allowed, path, add, extensions = true) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k) && !(extensions && k.startsWith("x-"))) unknownKey(k, path, add);
  }
}

function str(obj, key, path, add, { re, required = true, what } = {}) {
  const v = obj[key];
  if (v === undefined) {
    if (required) add(`${path}.${key}`, "missing", `${key} is required`);
    return undefined;
  }
  if (typeof v !== "string" || (re && !re.test(v))) {
    add(`${path}.${key}`, "invalid", `${key} must be ${what ?? "a string"}`);
    return undefined;
  }
  return v;
}

function range(v, path, add) {
  if (typeof v !== "string") return add(path, "invalid-range", "a version range is a string such as '>=0.50.0 <1.0.0'"), false;
  try {
    satisfiesRange("0.0.0", v);
    return true;
  } catch (e) {
    add(path, "invalid-range", e.message);
    return false;
  }
}

function stringList(v, path, add, re, what) {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return add(path, "invalid", "must be a list"), [];
  const out = [];
  const seen = new Set();
  v.forEach((x, i) => {
    if (typeof x !== "string" || !re.test(x)) return add(`${path}[${i}]`, "invalid", `must be ${what}`);
    if (seen.has(x)) return add(`${path}[${i}]`, "duplicate", `'${x}' is listed twice`);
    seen.add(x);
    out.push(x);
  });
  return out;
}

/** A relative path that stays inside the pack: no absolute path, drive, backslash or `..`. */
function isSafeRelativePath(p) {
  if (typeof p !== "string" || !p || p.length > 200 || p.includes("\\") || p.includes("\0")) return false;
  if (p.startsWith("/") || p.includes(":")) return false;
  return !p.split("/").some((s) => s === ".." || s === "");
}

function parseDocument(input, kind, { yaml }) {
  const { errors, add } = collector();
  if (typeof input === "string" || input instanceof Uint8Array) {
    const text = typeof input === "string" ? input : Buffer.from(input).toString("utf8");
    if (Buffer.byteLength(text) > MAX_DOCUMENT_BYTES) return { data: undefined, errors: [{ path: "$", code: "too-large", message: `${kind} is larger than ${MAX_DOCUMENT_BYTES} bytes` }] };
    try {
      // logLevel "error": a warning would print the text's own line, control characters included. Errors still throw ("silent" drops them).
      return { data: yaml ? YAML.parse(text, { schema: "core", uniqueKeys: true, logLevel: "error" }) : JSON.parse(text), errors };
    } catch (e) {
      add("$", "unparseable", `${kind} is not valid ${yaml ? "YAML" : "JSON"}: ${String(e.message).split("\n")[0]}`);
      return { data: undefined, errors };
    }
  }
  return { data: input, errors };
}

// ------------------------------------------------------------------ artifact identity

function validateArtifact(a, path, add, extensions = true) {
  if (!isObject(a)) return add(path, "invalid", "artifact must be an object"), undefined;
  onlyKeys(a, ["algorithm", "digest", "bytes"], path, add, extensions);
  if (a.algorithm !== "sha256") add(`${path}.algorithm`, "invalid", "algorithm must be 'sha256'");
  if (typeof a.digest !== "string" || !DIGEST.test(a.digest)) add(`${path}.digest`, "invalid", "digest must be 64 lowercase hex characters");
  if (!Number.isSafeInteger(a.bytes) || a.bytes < 0) add(`${path}.bytes`, "invalid", "bytes must be a non-negative integer");
  return { algorithm: a.algorithm, digest: a.digest, bytes: a.bytes };
}

export function artifactIdentityOf(bytes) {
  const b = Buffer.from(bytes);
  return { algorithm: "sha256", digest: createHash("sha256").update(b).digest("hex"), bytes: b.length };
}

/** Whether pinned bytes match an identity. Does not fetch or stage anything. */
export function verifyArtifact(bytes, identity) {
  const got = artifactIdentityOf(bytes);
  if (got.bytes !== identity.bytes) return { ok: false, code: "size-mismatch", message: `artifact is ${got.bytes} bytes, expected ${identity.bytes}` };
  if (got.digest !== identity.digest) return { ok: false, code: "digest-mismatch", message: "artifact digest does not match the pinned identity" };
  return { ok: true };
}

const sameArtifact = (a, b) => a.algorithm === b.algorithm && a.digest === b.digest && a.bytes === b.bytes;

// ------------------------------------------------------------------ manifest

/**
 * Parse and validate a pack manifest (YAML or JSON text, or a parsed object).
 * Returns { ok, manifest, errors }. `manifest` is a normalized copy; absent on failure.
 */
export function parsePackManifest(input) {
  const doc = parseDocument(input, "manifest", { yaml: true });
  if (doc.errors.length) return { ok: false, errors: doc.errors };
  const { errors, add } = collector();
  const m = doc.data;
  if (!isObject(m)) return { ok: false, errors: [{ path: "$", code: "invalid", message: "manifest must be a mapping" }] };
  onlyKeys(m, ["schema", "id", "version", "label", "description", "packApi", "host", "platforms", "requires", "dependencies", "contributions", "config", "issues", "artifact"], "$", add);

  if (m.schema !== PACK_MANIFEST_SCHEMA) {
    add("$.schema", "unsupported-schema", `schema must be '${PACK_MANIFEST_SCHEMA}'`);
    return { ok: false, errors };
  }
  const id = str(m, "id", "$", add, { re: PACK_ID, what: "a lower-case id of letters, digits and hyphens (64 at most)" });
  const version = str(m, "version", "$", add, { re: SEMVER, what: "a version x.y.z" });
  const label = str(m, "label", "$", add, { required: false });
  const description = str(m, "description", "$", add, { required: false });
  if (!Number.isSafeInteger(m.packApi) || m.packApi < 1) add("$.packApi", "invalid", "packApi must be a positive integer");

  // Tested host range.
  let hostCore;
  if (!isObject(m.host)) add("$.host", "missing", "host.core, the tested core range, is required");
  else {
    onlyKeys(m.host, ["core"], "$.host", add);
    if (range(m.host.core, "$.host.core", add)) hostCore = m.host.core.trim();
  }

  const platforms = stringList(m.platforms, "$.platforms", add, /^(win32|darwin|linux)$/, "one of win32, darwin, linux");

  // requires: host capabilities and secret names (names only, never values).
  let capabilities = [];
  let secrets = [];
  if (m.requires !== undefined) {
    if (!isObject(m.requires)) add("$.requires", "invalid", "requires must be a mapping");
    else {
      onlyKeys(m.requires, ["capabilities", "secrets"], "$.requires", add);
      capabilities = stringList(m.requires.capabilities, "$.requires.capabilities", add, CAPABILITY, "a capability id such as 'task.get'");
      secrets = stringList(m.requires.secrets, "$.requires.secrets", add, SECRET_NAME, "an upper-case secret name");
    }
  }

  // dependencies: other packs, with the range of each that this pack works with.
  const dependencies = { required: {}, optional: {} };
  if (m.dependencies !== undefined) {
    if (!isObject(m.dependencies)) add("$.dependencies", "invalid", "dependencies must be a mapping");
    else {
      onlyKeys(m.dependencies, ["required", "optional"], "$.dependencies", add);
      for (const kind of ["required", "optional"]) {
        const d = m.dependencies[kind];
        if (d === undefined) continue;
        if (!isObject(d)) {
          add(`$.dependencies.${kind}`, "invalid", "must map a pack id to a version range");
          continue;
        }
        for (const [dep, r] of Object.entries(d)) {
          if (!PACK_ID.test(dep)) add(`$.dependencies.${kind}.${dep}`, "invalid", "not a pack id");
          else if (dep === id) add(`$.dependencies.${kind}.${dep}`, "self-dependency", "a pack cannot depend on itself");
          else if (range(r, `$.dependencies.${kind}.${dep}`, add)) dependencies[kind][dep] = r.trim();
        }
      }
      for (const dep of Object.keys(dependencies.required)) if (has(dependencies.optional, dep)) add(`$.dependencies.optional.${dep}`, "duplicate", `'${dep}' is both required and optional`);
    }
  }

  // contributions: stable ids; `needs` names optional dependencies the contribution cannot run without.
  const contributions = [];
  if (!Array.isArray(m.contributions)) {
    if (m.contributions !== undefined) add("$.contributions", "invalid", "contributions must be a list");
  } else {
    const seen = new Set();
    // A file-matched part (provider, startup, job) may be declared once: a second declaration would be ignored.
    const seenEntries = new Set();
    m.contributions.forEach((c, i) => {
      const p = `$.contributions[${i}]`;
      if (!isObject(c)) return add(p, "invalid", "a contribution is a mapping");
      onlyKeys(c, ["id", "type", "entry", "needs", "files"], p, add);
      const cid = str(c, "id", p, add, { re: CONTRIBUTION_ID, what: "a stable lower-case id" });
      if (cid !== undefined) {
        if (seen.has(cid)) add(`${p}.id`, "duplicate", `contribution id '${cid}' is used twice`);
        seen.add(cid);
      }
      if (!CONTRIBUTION_TYPES.includes(c.type)) add(`${p}.type`, "invalid", `type must be one of ${CONTRIBUTION_TYPES.join(", ")}`);
      if (c.type === "command" && c.entry === undefined) add(`${p}.entry`, "missing", "a command names the script it runs in entry");
      if (c.entry !== undefined && !isSafeRelativePath(c.entry)) add(`${p}.entry`, "unsafe-path", "entry must be a relative path inside the pack");
      else if (c.entry !== undefined && ["provider", "startup", "job"].includes(c.type)) {
        const key = `${c.type}:${c.entry.split("/").filter((x) => x !== ".").join("/").toLowerCase()}`;
        if (seenEntries.has(key)) add(`${p}.entry`, "duplicate", `a ${c.type} contribution for '${c.entry}' is already declared`);
        seenEntries.add(key);
      }
      // `files`: more pack paths (files or folders) the installed identity covers, such as a service's program.
      const files = c.files === undefined ? [] : Array.isArray(c.files) && c.files.length > MAX_CONTRIBUTION_FILES
        ? (add(`${p}.files`, "invalid", `at most ${MAX_CONTRIBUTION_FILES} paths`), [])
        : stringList(c.files, `${p}.files`, add, /^.+$/, "a path");
      files.forEach((f, j) => {
        if (/[*?[\]{}]/.test(f)) add(`${p}.files[${j}]`, "invalid", "globs are not supported: list a file, or a folder for every file in it");
        else if (!isSafeRelativePath(trimTrailingSlashes(f))) add(`${p}.files[${j}]`, "unsafe-path", "a path must be relative and stay inside the pack");
      });
      const needs = stringList(c.needs, `${p}.needs`, add, PACK_ID, "a pack id");
      for (const n of needs) if (!has(dependencies.optional, n)) add(`${p}.needs`, "unknown-dependency", `'${n}' is not listed under dependencies.optional`);
      if (cid && CONTRIBUTION_TYPES.includes(c.type)) contributions.push({ id: cid, type: c.type, ...(c.entry !== undefined ? { entry: c.entry } : {}), needs, ...(files.length ? { files } : {}) });
    });
  }

  // config schema: what the pack validates itself; core stores the data and retains it while the pack is absent.
  let config;
  if (m.config !== undefined) {
    if (!isObject(m.config)) add("$.config", "invalid", "config must be a mapping");
    else {
      onlyKeys(m.config, ["scope", "fields"], "$.config", add);
      if (!CONFIG_SCOPES.includes(m.config.scope)) add("$.config.scope", "invalid", `scope must be one of ${CONFIG_SCOPES.join(", ")}`);
      const fields = {};
      if (!isObject(m.config.fields)) add("$.config.fields", "missing", "fields must be a mapping");
      else {
        for (const [name, f] of Object.entries(m.config.fields)) {
          const p = `$.config.fields.${name}`;
          if (!FIELD_NAME.test(name)) add(p, "invalid", "field names are letters, digits and underscores");
          if (!isObject(f)) {
            add(p, "invalid", "a field is a mapping");
            continue;
          }
          onlyKeys(f, ["type", "required", "default", "secret", "values", "description"], p, add);
          if (!["string", "number", "boolean", "enum"].includes(f.type)) add(`${p}.type`, "invalid", "type must be string, number, boolean or enum");
          if (f.type === "enum" && !(Array.isArray(f.values) && f.values.length && f.values.every((x) => typeof x === "string"))) add(`${p}.values`, "invalid", "an enum needs a list of string values");
          if (f.secret === true && has(f, "default")) add(`${p}.default`, "secret-default", "a secret field is write-only and cannot carry a default");
          if (f.secret === true && f.type !== "string") add(`${p}.type`, "invalid", "a secret field is a string");
          if (has(f, "default") && f.secret !== true && f.type !== "enum" && typeof f.default !== f.type) add(`${p}.default`, "invalid", `default must be a ${f.type}`);
          fields[name] = { ...f };
        }
      }
      config = { scope: m.config.scope, fields };
    }
  }

  let issues;
  if (m.issues !== undefined) {
    if (!isObject(m.issues)) add("$.issues", "invalid", "issues must be a mapping");
    else {
      onlyKeys(m.issues, ["destination"], "$.issues", add);
      if (typeof m.issues.destination !== "string" || !/^https:\/\/[^\s/]+\/[^\s]*$/.test(m.issues.destination)) add("$.issues.destination", "invalid", "destination must be an https URL");
      else issues = { destination: m.issues.destination };
    }
  }

  const artifact = m.artifact === undefined ? undefined : validateArtifact(m.artifact, "$.artifact", add);

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    errors,
    manifest: {
      schema: PACK_MANIFEST_SCHEMA,
      id,
      version,
      ...(label !== undefined ? { label } : {}),
      ...(description !== undefined ? { description } : {}),
      packApi: m.packApi,
      host: { core: hostCore },
      platforms,
      requires: { capabilities, secrets },
      dependencies,
      contributions,
      ...(config ? { config } : {}),
      ...(issues ? { issues } : {}),
      ...(artifact ? { artifact } : {}),
    },
  };
}

// ------------------------------------------------------------------ lock

/**
 * Keys repeated inside one object of valid JSON text, as paths such as "$.schema" or "$.packs.acme". JSON.parse keeps
 * the last value of a repeated key; the lock must not have a second, hidden pin or schema.
 */
function duplicateJsonKeys(text) {
  const stack = [];
  const dups = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const top = stack[stack.length - 1];
    if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      if (top?.obj && top.expectKey) {
        const key = JSON.parse(text.slice(i, j + 1));
        if (top.keys.has(key)) dups.push(`${top.path}.${key}`);
        top.keys.add(key);
        top.key = key;
        top.expectKey = false;
      }
      i = j;
    } else if (c === "{" || c === "[") {
      const path = !top ? "$" : top.obj ? `${top.path}.${top.key}` : `${top.path}[]`;
      stack.push({ obj: c === "{", keys: new Set(), expectKey: c === "{", path });
    } else if (c === "}" || c === "]") stack.pop();
    else if (c === "," && top?.obj) top.expectKey = true;
  }
  return dups;
}

/**
 * Parse and validate `dodd.packs.lock.json` (`/1` or `/2`). Tracked and portable: no machine paths, no
 * credentials, no private overrides. Returns { ok, lock, errors }; `lock.packs` is a Map by pack id and
 * `lock.schema` is the schema read. A `/1` entry reads as `origin: "unknown"`, with no `repo` or `commit`.
 * `sources` is the trusted-source table a `/2` entry's `source` must name (tests pass their own).
 */
export function parsePacksLock(input, { sources = TRUSTED_SOURCES } = {}) {
  const doc = parseDocument(input, "lock", { yaml: false });
  if (doc.errors.length) return { ok: false, errors: doc.errors };
  const { errors, add } = collector();
  const l = doc.data;
  if (!isObject(l)) return { ok: false, errors: [{ path: "$", code: "invalid", message: "lock must be an object" }] };
  onlyKeys(l, ["schema", "packs"], "$", add, false);
  if (!PACKS_LOCK_SCHEMAS.includes(l.schema)) {
    add("$.schema", "unsupported-schema", `schema must be one of ${PACKS_LOCK_SCHEMAS.map((s) => `'${s}'`).join(", ")}`);
    return { ok: false, errors };
  }
  const v2 = l.schema === LOCK_V2;
  // A repeated key is refused in a /2 lock, and a repeated top-level key (a second `schema`) in any lock. A /1 file
  // otherwise reads as before.
  if (typeof input === "string" || input instanceof Uint8Array) {
    const text = typeof input === "string" ? input : Buffer.from(input).toString("utf8");
    for (const p of duplicateJsonKeys(text)) if (v2 || p.split(".").length === 2) add(p, "duplicate", `'${p}' appears twice; only one value may be pinned`);
    if (errors.length) return { ok: false, errors };
  }
  const packs = new Map();
  if (!isObject(l.packs)) add("$.packs", "missing", "packs must map a pack id to its pinned release");
  else {
    for (const [id, e] of Object.entries(l.packs)) {
      const p = `$.packs.${id}`;
      if (!PACK_ID.test(id)) {
        add(p, "invalid", "not a pack id");
        continue;
      }
      if (!isObject(e)) {
        add(p, "invalid", "a lock entry is a mapping");
        continue;
      }
      onlyKeys(e, v2 ? ["version", "source", "repo", "commit", "origin", "modules", "artifact", "enabled"] : ["version", "source", "modules", "artifact", "enabled"], p, add, false);
      const modules = e.modules === undefined
        ? (v2 ? (add(`${p}.modules`, "missing", "modules is required (the pack's module names; it may be [])"), undefined) : undefined)
        : stringList(e.modules, `${p}.modules`, add, MODULE_NAME, "a module name (1 to 128 characters, no slash, backslash, colon or control character, not only spaces, not . or ..)");
      const version = str(e, "version", p, add, { re: SEMVER, what: "a version x.y.z" });
      const source = str(e, "source", p, add, { re: SOURCE_ID, what: "a trusted source id, not a path or URL" });
      const artifact = e.artifact === undefined ? (add(`${p}.artifact`, "missing", "artifact identity is required"), undefined) : validateArtifact(e.artifact, `${p}.artifact`, add, false);
      if (e.enabled !== undefined && typeof e.enabled !== "boolean") add(`${p}.enabled`, "invalid", "enabled must be true or false");
      let origin = "unknown";
      let repo;
      let commit;
      if (v2) {
        origin = e.origin;
        if (origin !== "release" && origin !== "adopted") add(`${p}.origin`, "invalid", "origin must be 'release' or 'adopted'");
        if (source && source !== LOCAL_SOURCE && !has(sources, source)) add(`${p}.source`, "untrusted-source", `'${source}' is not a trusted source`);
        if (origin === "release" && source === LOCAL_SOURCE) add(`${p}.source`, "invalid", `a release entry needs a trusted source, not '${LOCAL_SOURCE}'`);
        if (origin === "adopted" && source && source !== LOCAL_SOURCE) add(`${p}.source`, "invalid", `an adopted entry has source '${LOCAL_SOURCE}'`);
        const commitRule = { re: COMMIT, what: "a 40-character lower-case commit id" };
        if (origin === "release") {
          repo = str(e, "repo", p, add, { re: REPO_NAME, what: "a repository name (no owner, path, URL or .git ending)" });
          commit = str(e, "commit", p, add, commitRule);
        } else {
          if (e.repo !== undefined) add(`${p}.repo`, "invalid", "repo is recorded only for a release entry");
          commit = str(e, "commit", p, add, { ...commitRule, required: false });
        }
      }
      if (version && source && artifact) {
        packs.set(id, { version, source, ...(repo ? { repo } : {}), ...(commit ? { commit } : {}), origin, ...(modules ? { modules } : {}), artifact, enabled: e.enabled !== false });
      }
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors, lock: { schema: l.schema, packs } };
}

/**
 * Serialize a lock deterministically: sorted ids, fixed key order (version, source, repo, commit, origin, modules,
 * artifact, enabled), two-space JSON, one trailing newline. A lock without `schema: "dodd.packs.lock/1"` is written
 * as `/2`, the only schema the writer writes; it is checked first and throws when it would not read back (for
 * example a `/1` entry with `origin: "unknown"`, which must be verified or adopted before it is carried). A `/1`
 * lock is serialized as it was read, so an existing file round-trips byte for byte; it throws when an entry carries
 * `/2` data (`repo`, `commit` or an `origin` other than `unknown`) that `/1` would drop, or would not read back.
 */
export function stringifyPacksLock(lock, { sources = TRUSTED_SOURCES } = {}) {
  const v1 = lock.schema === LOCK_V1;
  const packs = {};
  for (const id of [...lock.packs.keys()].sort()) {
    const e = lock.packs.get(id);
    if (v1 && (e.repo !== undefined || e.commit !== undefined || (e.origin !== undefined && e.origin !== "unknown"))) {
      throw new Error(`not writing '${id}' as ${LOCK_V1}: its repo, commit or origin would be lost; write the lock as ${LOCK_V2}`);
    }
    const artifact = e.artifact ? { algorithm: e.artifact.algorithm, digest: e.artifact.digest, bytes: e.artifact.bytes } : undefined;
    const enabled = e.enabled === false ? { enabled: false } : {};
    packs[id] = v1
      ? { version: e.version, source: e.source, ...(e.modules?.length ? { modules: [...e.modules].sort() } : {}), artifact, ...enabled }
      : { version: e.version, source: e.source, repo: e.repo, commit: e.commit, origin: e.origin, modules: Array.isArray(e.modules) ? [...e.modules].sort() : e.modules, artifact, ...enabled };
  }
  const text = JSON.stringify({ schema: v1 ? LOCK_V1 : LOCK_V2, packs }, null, 2) + "\n";
  const check = parsePacksLock(text, { sources });
  if (!check.ok) throw new Error(`not writing an invalid ${v1 ? LOCK_V1 : LOCK_V2} lock: ${check.errors.slice(0, 3).map((x) => `${x.path}: ${x.message}`).join("; ")}`);
  return text;
}

function readCapped(file) {
  const st = fs.statSync(file);
  if (st.size > MAX_DOCUMENT_BYTES) return { tooLarge: true };
  return { text: fs.readFileSync(file, "utf8") };
}

/** Read a manifest file. A missing or unreadable file is an error entry, never a throw. */
export function readPackManifestFile(file) {
  try {
    const r = readCapped(file);
    if (r.tooLarge) return { ok: false, errors: [{ path: "$", code: "too-large", message: "manifest is too large" }] };
    return parsePackManifest(r.text);
  } catch (e) {
    return { ok: false, errors: [{ path: "$", code: e.code === "ENOENT" ? "missing-file" : "unreadable", message: `cannot read manifest: ${e.code ?? e.message}` }] };
  }
}

/** Read the lock. An absent file is a valid empty lock (`missing: true`); an invalid one is an error. */
export function readPacksLockFile(file) {
  try {
    const r = readCapped(file);
    if (r.tooLarge) return { ok: false, errors: [{ path: "$", code: "too-large", message: "lock is too large" }] };
    return parsePacksLock(r.text);
  } catch (e) {
    if (e.code === "ENOENT") return { ok: true, errors: [], missing: true, lock: { schema: PACKS_LOCK_SCHEMA, packs: new Map() } };
    return { ok: false, errors: [{ path: "$", code: "unreadable", message: `cannot read lock: ${e.code ?? e.message}` }] };
  }
}

// ------------------------------------------------------------------ host compatibility

/**
 * Whether one manifest can run on this host. `host` = { coreVersion, packApis?, platform?, capabilities? }.
 * Compatible means: its pack API is one the host runs, the core is inside its tested range, the platform
 * is listed (or none is), and every required capability is offered. Reasons carry stable codes.
 */
export function checkHostCompatibility(manifest, host) {
  const reasons = [];
  const apis = host.packApis ?? HOST_PACK_APIS;
  if (!apis.includes(manifest.packApi)) reasons.push({ code: "pack-api-unsupported", message: `pack API ${manifest.packApi} is not supported (host supports ${apis.join(", ")})` });
  if (typeof host.coreVersion !== "string" || !SEMVER.test(host.coreVersion)) {
    reasons.push({ code: "core-version-unknown", message: "the host's core version could not be verified" });
  } else if (!satisfiesRange(host.coreVersion, manifest.host.core)) {
    reasons.push({ code: "core-out-of-range", message: `core ${host.coreVersion} is outside the tested range ${manifest.host.core}` });
  }
  if (manifest.platforms.length && !manifest.platforms.includes(host.platform)) reasons.push({ code: "platform-unsupported", message: `platform ${host.platform ?? "unknown"} is not in ${manifest.platforms.join(", ")}` });
  const offered = new Set(host.capabilities);
  for (const c of manifest.requires.capabilities) if (!offered.has(c)) reasons.push({ code: "capability-missing", message: `required capability '${c}' is not offered by this host` });
  return { compatible: reasons.length === 0, reasons };
}

// ------------------------------------------------------------------ resolution

/** Order dependencies before dependents. Required cycles make every pack in them unresolvable. */
function orderPacks(ids, edges) {
  // edges: Map id -> Set of ids it must come after (its dependencies).
  const reach = (from, to, seen = new Set()) => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    for (const n of edges.get(from) ?? []) if (reach(n, to, seen)) return true;
    return false;
  };
  const kahn = () => {
    const indeg = new Map(ids.map((i) => [i, 0]));
    const out = new Map(ids.map((i) => [i, []]));
    for (const [id, deps] of edges) for (const d of deps) if (indeg.has(d)) (indeg.set(id, indeg.get(id) + 1), out.get(d).push(id));
    const ready = ids.filter((i) => indeg.get(i) === 0).sort();
    const order = [];
    while (ready.length) {
      const n = ready.shift();
      order.push(n);
      for (const m of out.get(n)) {
        indeg.set(m, indeg.get(m) - 1);
        if (indeg.get(m) === 0) (ready.push(m), ready.sort());
      }
    }
    return { order, cyclic: ids.filter((i) => !order.includes(i)) };
  };
  return { reach, kahn };
}

/**
 * Resolve what could run. Input:
 *   host:      { coreVersion, packApis?, platform?, capabilities? }
 *   installed: [{ manifest, artifact?, enabled? }]  (manifest from parsePackManifest; artifact = identity of the installed bytes;
 *     enabled overrides the portable lock default when explicitly configured on this host)
 *   lock:      the parsed lock ({ packs: Map }) or null when there is none
 * Returns { order, packs: Map id -> { id, version, state, reasons, contributions } }.
 * state: active | disabled | incompatible | broken. A pack stopped for a reason keeps `contributions`
 * all disabled, so a caller can stop services and routes while configuration, archives and history stay.
 */
export function resolvePacks({ host, installed, lock = null }) {
  const byId = new Map();
  const result = new Map();
  const dupes = new Set();
  for (const i of installed) {
    const id = i.manifest.id;
    if (byId.has(id)) dupes.add(id);
    else byId.set(id, i);
  }
  const ids = [...byId.keys()].sort();

  // Edges: required first; optional added only when they close no cycle.
  const edges = new Map(ids.map((i) => [i, new Set()]));
  for (const id of ids) for (const d of Object.keys(byId.get(id).manifest.dependencies.required)) if (byId.has(d)) edges.get(id).add(d);
  const { reach, kahn } = orderPacks(ids, edges);
  const optionalCycles = new Set(); // "from>to"
  for (const id of ids) {
    for (const d of Object.keys(byId.get(id).manifest.dependencies.optional).sort()) {
      if (!byId.has(d)) continue;
      if (reach(d, id)) optionalCycles.add(`${id}>${d}`);
      else edges.get(id).add(d);
    }
  }
  const first = kahn();
  // Only packs that can reach themselves are in a cycle; the other leftovers merely depend on one.
  const cyclic = new Set(first.cyclic.filter((i) => [...edges.get(i)].some((d) => reach(d, i))));
  const order = [...first.order];
  const placed = new Set(order);
  for (const i of [...cyclic].sort()) (order.push(i), placed.add(i));
  const pending = first.cyclic.filter((i) => !cyclic.has(i)).sort();
  while (pending.length) {
    const k = pending.findIndex((i) => [...edges.get(i)].every((d) => placed.has(d)));
    if (k < 0) break;
    const [i] = pending.splice(k, 1);
    order.push(i);
    placed.add(i);
  }
  order.push(...pending); // cannot happen once cycle members are placed; keeps the output total

  const inactive = (id) => result.get(id)?.state !== "active";

  for (const id of order) {
    const { manifest, artifact, enabled } = byId.get(id);
    const locked = lock?.packs.get(id);
    const wanted = enabled ?? locked?.enabled ?? true;
    const reasons = [];
    const entry = { id, version: manifest.version, state: "active", reasons, contributions: new Map() };
    result.set(id, entry);
    const stop = (state, code, message) => {
      reasons.push({ code, message });
      if (entry.state === "active" || (entry.state === "disabled" && state !== "disabled")) entry.state = state;
    };

    if (dupes.has(id)) stop("broken", "duplicate-pack", `pack '${id}' is installed more than once`);
    if (cyclic.has(id)) stop("broken", "dependency-cycle", `pack '${id}' is in a required-dependency cycle`);

    const compat = checkHostCompatibility(manifest, host);
    if (!compat.compatible) for (const r of compat.reasons) stop("incompatible", r.code, r.message);

    // The lock is the working selection: version and artifact identity must match it.
    if (lock) {
      if (!locked) stop("broken", "not-locked", `pack '${id}' is not in ${LOCK_FILE_NAME}`);
      else {
        if (locked.version !== manifest.version) stop("broken", "lock-version-mismatch", `lock pins ${locked.version}, installed is ${manifest.version}`);
        if (artifact && !sameArtifact(artifact, locked.artifact)) stop("broken", "artifact-mismatch", "installed artifact does not match the lock's identity");
        else if (!artifact) stop("broken", "artifact-unverified", "no artifact identity was provided for the installed bytes");
        if (manifest.artifact && !sameArtifact(manifest.artifact, locked.artifact)) stop("broken", "artifact-mismatch", "manifest artifact does not match the lock's identity");
      }
    }

    // Required dependencies: present, in range and themselves running.
    for (const [dep, r] of Object.entries(manifest.dependencies.required)) {
      const d = byId.get(dep);
      if (!d) stop("broken", "missing-required-dependency", `requires pack '${dep}' (${r}), which is not installed`);
      else if (!satisfiesRange(d.manifest.version, r)) stop("broken", "dependency-version", `requires '${dep}' ${r}, installed is ${d.manifest.version}`);
      else if (!cyclic.has(id) && inactive(dep)) stop("broken", "dependency-unavailable", `required pack '${dep}' is ${result.get(dep).state}`);
    }

    if (!wanted && entry.state === "active") stop("disabled", "disabled", "turned off by the owner; configuration, state and history are kept");
    else if (!wanted) reasons.push({ code: "disabled", message: "also turned off by the owner" });

    // Optional dependencies disable only the contributions that need them.
    const optionalGap = new Map();
    for (const [dep, r] of Object.entries(manifest.dependencies.optional)) {
      const d = byId.get(dep);
      let why;
      if (optionalCycles.has(`${id}>${dep}`)) why = ["optional-dependency-cycle", `optional pack '${dep}' would close a dependency cycle`];
      else if (!d) why = ["missing-optional-dependency", `optional pack '${dep}' is not installed`];
      else if (!satisfiesRange(d.manifest.version, r)) why = ["optional-dependency-version", `optional '${dep}' needs ${r}, installed is ${d.manifest.version}`];
      else if (inactive(dep)) why = ["optional-dependency-unavailable", `optional pack '${dep}' is ${result.get(dep).state}`];
      if (why) optionalGap.set(dep, why);
    }
    for (const c of manifest.contributions) {
      let state = "active";
      let reason;
      if (entry.state !== "active") {
        state = "disabled";
        reason = { code: `pack-${entry.state}`, message: `pack is ${entry.state}` };
      } else {
        const gap = c.needs.find((n) => optionalGap.has(n));
        if (gap) {
          state = "disabled";
          const [code, message] = optionalGap.get(gap);
          reason = { code, message };
        }
      }
      entry.contributions.set(c.id, { type: c.type, state, ...(reason ? { reason } : {}) });
    }
  }
  return { order, packs: result };
}

/**
 * What stopping a pack touches. Contributions stop; configuration, state, archives, work links and
 * history are listed as preserved. Pure: it performs nothing.
 */
export function planDisable(resolution, id) {
  const p = resolution.packs.get(id);
  if (!p) return { ok: false, code: "unknown-pack", message: `pack '${id}' is not installed` };
  const stops = [...p.contributions].filter(([, c]) => c.state === "active").map(([cid, c]) => ({ pack: id, contribution: cid, type: c.type }));
  return { ok: true, stops, preserved: ["configuration", "state", "archives", "work-links", "history"] };
}

// ------------------------------------------------------------------ version choice and fallback

/**
 * Pick which of a pack's available manifests to run. Prefer the highest that is compatible with this host;
 * when none is, keep the locked version if it is available, and say why. This stages the safe fallback
 * for the update flow; it does not install or switch anything.
 * Returns { chosen, locked, fallback, reasons }. `chosen` is null when nothing can run.
 */
export function chooseVersion({ host, available, lockedVersion = null }) {
  const sorted = [...available].sort((a, b) => compareVersions(b.version, a.version));
  const checked = sorted.map((m) => ({ m, c: checkHostCompatibility(m, host) }));
  const best = checked.find((x) => x.c.compatible);
  const locked = lockedVersion ? sorted.find((m) => m.version === lockedVersion) ?? null : null;
  if (best) return { chosen: best.m, locked, fallback: false, reasons: [] };
  const why = checked.length ? checked[0].c.reasons : [{ code: "no-release", message: "no release is available" }];
  // Keep the previous working release only while this host can still run it; otherwise nothing runs and the pack stays visible as incompatible.
  if (locked && checkHostCompatibility(locked, host).compatible) return { chosen: locked, locked, fallback: true, reasons: [{ code: "kept-previous", message: `no newer release is compatible; keeping locked ${locked.version}` }, ...why] };
  return { chosen: null, locked, fallback: false, reasons: why };
}
