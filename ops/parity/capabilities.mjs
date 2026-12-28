import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { splitFrontmatter } from "../../packages/core-lib/src/frontmatter.mjs";

export const SCHEMA_VERSION = 1;
export const HARNESSES = ["claude-code", "codex", "antigravity"];
export const OS = ["windows", "macos", "linux"];
export const KINDS = ["action", "hook", "skill", "agent", "mod", "mcp-tool", "job-runner", "module"];
/** The skills for developing Dodd itself: a plugin of their own, which a workspace enables (docs/shipping.md). */
export const MAINTAINER_SKILLS = "plugins/dodd-maintainer/skills";
const limited = ["partial", "missing", "not-possible"];
const root = fileURLToPath(new URL("../../", import.meta.url));
const object = v => v !== null && typeof v === "object" && !Array.isArray(v);
const string = v => typeof v === "string" && v.trim().length > 0;
const text = file => fs.readFileSync(file, "utf8");
const entries = dir => fs.readdirSync(dir, { withFileTypes: true });
const sortById = (a, b) => a.id < b.id ? -1 : Number(a.id > b.id);

export function readCatalog(file = new URL("./capabilities.json", import.meta.url)) {
  const catalog = JSON.parse(text(file));
  const errors = validateShape(catalog);
  if (errors.length) throw new Error(errors[0].detail);
  return catalog;
}

// Older selected cores predate the catalog. Never silently ignore an invalid declaration.
export function catalogForCore(core) {
  try { return readCatalog(path.join(core, "ops/parity/capabilities.json")); }
  catch (err) { if (err.code === "ENOENT") return null; throw err; }
}

// Public support lookup. An absent pair is unknown. A supported pair has no exception.
export function supportFor(catalog, id, harness, os) {
  const row = catalog.capabilities.find(entry => entry.id === id);
  if (!row || !HARNESSES.includes(harness) || !OS.includes(os)) return null;
  const value = catalog.profiles[row.profile][harness][os];
  if (value === "supported") return { support: value, exception: null };
  const exception = catalog.exceptions[value];
  return { support: exception.support, exception: { reasonCode: value, ...exception } };
}

export function catalogAllows(catalog, id, harness, platform) {
  const os = { win32: "windows", darwin: "macos", linux: "linux" }[platform];
  return ["supported", "partial"].includes(supportFor(catalog, id, harness, os)?.support);
}

export function enumerateCapabilities(coreRoot = root) {
  const absolute = rel => path.join(coreRoot, rel);
  const read = rel => text(absolute(rel));
  const json = rel => JSON.parse(read(rel));
  const { parse } = createRequire(new URL("../../packages/job-config/package.json", import.meta.url))("yaml");
  const rows = [];
  function add(kind, name, source, extra = {}) {
    if (!string(name) || !/^[a-z0-9][a-z0-9_/-]*$/.test(name)) throw new Error("invalid registration in " + source);
    if (!fs.statSync(absolute(source)).isFile()) throw new Error("missing source: " + source);
    rows.push({ id: kind + ":" + name, kind, source, ...extra });
  }

  const registry = "ops/scripts/lib/action-registry.json";
  const { actions, hooks } = json(registry);
  for (const [name, backend] of Object.entries(actions)) {
    add("action", name, backend ? "ops/scripts/" + backend + ".mjs" : "ops/scripts/dodd.mjs");
  }
  const modes = new Map();
  for (const [host, mapping] of Object.entries(hooks)) {
    if (!HARNESSES.includes(host)) throw new Error("unknown hook harness: " + host);
    for (const [mode, handler] of Object.entries(mapping)) {
      const source = "plugins/dodd/hooks/" + handler + ".mjs";
      if (!fs.statSync(absolute(source)).isFile()) throw new Error("missing hook handler: " + source);
      if (!modes.has(mode)) modes.set(mode, {});
      modes.get(mode)[host] = handler;
    }
  }
  const plugin = json("plugins/dodd/hooks/hooks.json");
  const native = new Map();
  for (const [event, groups] of Object.entries(plugin.hooks)) {
    for (const group of groups) for (const hook of group.hooks) {
      const match = /\/hooks\/([\w-]+)\.mjs"\s*(.*)$/.exec(hook.command);
      if (!match) throw new Error("unknown native hook registration: " + event);
      const [, handler, args] = match;
      const mode = args.split(/\s+/)[0] || Object.keys(hooks["claude-code"]).find(k => hooks["claude-code"][k] === handler);
      if (hooks["claude-code"][mode] !== handler && !(mode === "session-start" && handler === "checkpoint-hook"))
        throw new Error("native hook outside dispatcher mapping: " + event + "/" + handler);
      if (!native.has(mode)) native.set(mode, []);
      native.get(mode).push({ event, handler, matcher: group.matcher ?? "", args });
    }
  }
  for (const [mode, handlers] of modes) {
    add("hook", mode, registry, { handlers, native: native.get(mode) ?? [] });
  }

  for (const [kind, dir] of [["skill", "plugins/dodd/skills"], ["skill", MAINTAINER_SKILLS], ["agent", "plugins/dodd/agents"]]) {
    for (const ent of entries(absolute(dir))) {
      const skill = kind === "skill";
      if (skill ? !ent.isDirectory() : !ent.isFile() || !ent.name.endsWith(".md")) continue;
      const source = dir + "/" + ent.name + (skill ? "/SKILL.md" : "");
      if (skill && !fs.existsSync(absolute(source))) continue;
      const frontmatter = splitFrontmatter(read(source))?.yaml ?? "";
      const nameLine = /^name:[^\r\n]*$/m.exec(frontmatter);
      const name = nameLine ? parse(nameLine[0]).name : (skill ? ent.name : path.basename(ent.name, ".md"));
      if (name !== (skill ? ent.name : path.basename(ent.name, ".md"))) throw new Error("frontmatter name mismatch: " + source);
      add(kind, name, source);
    }
  }
  for (const mod of plugin.modules) {
    const source = path.posix.join("plugins/dodd/hooks", mod);
    add("mod", path.posix.parse(mod).name, source);
  }
  // Every literal server.registerTool call is counted, including multiline calls.
  // The MCP SDK fixture independently compares the public tools/list to this catalog.
  for (const ent of fs.readdirSync(absolute("services/mcp/src"), { recursive: true })) {
    if (!ent.endsWith(".ts") || ent.endsWith("selftest.ts")) continue;
    const source = "services/mcp/src/" + ent.replaceAll(path.sep, "/");
    for (const m of read(source).matchAll(/\bserver\s*\.\s*registerTool\s*\(\s*(?:(["'])([^"'\n]+)\1)?/g)) {
      add("mcp-tool", m[2], source);
    }
  }
  const schema = "packages/job-config/src/schema.ts";
  const runners = read(schema).match(/\bRunnerSchema\s*=\s*z\.enum\(\s*(\[[^\]]*\])/);
  if (!runners) throw new Error("cannot enumerate RunnerSchema");
  for (const runner of JSON.parse(runners[1])) add("job-runner", runner, schema);
  for (const dir of entries(absolute("modules")).filter(e => e.isDirectory())) {
    const prefix = "modules/" + dir.name;
    const source = prefix + "/dodd.module.yaml";
    if (!fs.existsSync(absolute(source))) continue;
    const { name } = parse(read(source));
    add("module", name, source);
    if (!fs.existsSync(absolute(prefix + "/jobs"))) continue;
    for (const job of entries(absolute(prefix + "/jobs")).filter(e => e.isDirectory())) {
      const config = prefix + "/jobs/" + job.name + "/config.yaml";
      if (!fs.existsSync(absolute(config))) continue;
      const definition = parse(read(config));
      add("job-runner", name + "/" + definition.name, config, { runner: definition.runner });
    }
  }
  return rows.sort(sortById);
}

function validateShape(catalog) {
  const errors = [];
  const fail = (code, detail) => errors.push({ code, detail });
  if (catalog?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(catalog.capabilities) ||
      !object(catalog.profiles) || !object(catalog.exceptions) || catalog.evidence !== "source") {
    fail("schema", "expected version 1 source catalog with capabilities, profiles and exceptions");
    return errors;
  }
  for (const [key, exception] of Object.entries(catalog.exceptions)) {
    if (!/^[a-z][a-z0-9-]*$/.test(key) || key === "supported" || !limited.includes(exception?.support) ||
        ![exception.explanation, exception.workaround, exception.check].every(string)) fail("reason-workaround", key);
  }
  const exactKeys = (obj, keys) => object(obj) && Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));
  for (const [name, profile] of Object.entries(catalog.profiles)) {
    if (!exactKeys(profile, HARNESSES)) fail("invalid-support-pair", name);
    for (const host of HARNESSES) {
      if (!exactKeys(profile?.[host], OS)) { fail("invalid-support-pair", name + "/" + host); continue; }
      for (const [os, value] of Object.entries(profile[host])) {
        if (!string(value) || (value !== "supported" && !Object.hasOwn(catalog.exceptions, value))) fail("invalid-support-pair", [name, host, os].join("/"));
      }
    }
  }
  const seen = new Set();
  for (const row of catalog.capabilities) {
    if (!object(row) || !KINDS.includes(row.kind) || !string(row.id) || !row.id.startsWith(row.kind + ":") ||
        !string(row.source) || !string(row.profile) || !Object.hasOwn(catalog.profiles, row.profile)) {
      fail("schema", "invalid capability row"); continue;
    }
    if (seen.has(row.id)) fail("duplicate", row.id);
    seen.add(row.id);
  }
  return errors;
}

export function validateCatalog(catalog, coreRoot = root) {
  const errors = validateShape(catalog);
  const fail = (code, detail) => errors.push({ code, detail });
  let source = [];
  try { source = enumerateCapabilities(coreRoot); } catch (err) { fail("source", err.message); }
  if (!errors.length) {
    const declared = new Map(catalog.capabilities.map(row => [row.id, row]));
    const seen = new Set();
    for (const registration of source) {
      const { id, kind, handlers, runner } = registration;
      if (seen.has(id)) fail("duplicate-registration", id);
      seen.add(id);
      const row = declared.get(id);
      if (!row) { fail("new-registration", id); continue; }
      if (row.source !== registration.source) fail("source-path", id);
      if (row.runner !== runner) fail("runner", id);
      if (kind === "hook") {
        if (JSON.stringify(row.handlers) !== JSON.stringify(handlers) || JSON.stringify(row.native) !== JSON.stringify(registration.native)) fail("hook-registration", id);
        for (const host of HARNESSES) for (const os of OS) {
          if (!handlers[host] && ["partial", "supported"].includes(supportFor(catalog, id, host, os).support)) fail("missing-handler", id + "/" + host);
        }
      }
    }
    for (const id of declared.keys()) if (!seen.has(id)) fail("missing-registration", id);
  }
  return { ok: !errors.length, errors, source, declared: catalog?.capabilities?.length ?? 0 };
}
