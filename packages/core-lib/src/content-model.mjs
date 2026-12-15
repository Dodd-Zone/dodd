// The shared content model has no dependency on dashboard state.
import fs from "node:fs";
import { createRequire } from "node:module";
import { DEFAULT_CONTENT_MODEL } from "./content-model-defaults.mjs";

const require = createRequire(import.meta.url);
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isStrArr = (v) => Array.isArray(v) && v.every((s) => typeof s === "string");

function validate(raw) {
  const problems = [];
  if (!isObj(raw)) return { problems: ["top level must be a mapping"] };
  const allowed = new Set(["classify", "kinds", "statuses", "stale"]);
  for (const k of Object.keys(raw)) if (!allowed.has(k)) problems.push(`unknown top-level key: ${k}`);

  const classify = [];
  if (!Array.isArray(raw.classify)) problems.push("classify: must be a list");
  else
    raw.classify.forEach((r, i) => {
      if (!isObj(r) || typeof r.match !== "string") return problems.push(`classify[${i}]: needs a string 'match'`);
      if (!r.skip && typeof r.kind !== "string") problems.push(`classify[${i}]: needs 'kind' or 'skip: true'`);
      if (r.fields !== undefined && !isObj(r.fields)) problems.push(`classify[${i}].fields: must be a mapping`);
      classify.push(r);
    });

  const kinds = [];
  if (!Array.isArray(raw.kinds)) problems.push("kinds: must be a list");
  else
    raw.kinds.forEach((k, i) => {
      if (!isObj(k) || typeof k.id !== "string" || typeof k.label !== "string") {
        return problems.push(`kinds[${i}]: needs string 'id' and 'label'`);
      }
      if (k.capture !== undefined) {
        const c = k.capture;
        if (!isObj(c) || typeof c.folder !== "string" || typeof c.file !== "string" || !isObj(c.frontmatter)) {
          problems.push(`kinds[${i}] (${k.id}).capture: needs 'folder', 'file' and a 'frontmatter' mapping`);
        } else if (typeof c.destination !== "string") {
          problems.push(`kinds[${i}] (${k.id}).capture: needs a 'destination' hint`);
        } else if (c.domains !== undefined && !isStrArr(c.domains)) {
          problems.push(`kinds[${i}] (${k.id}).capture.domains: must be a list of strings`);
        }
      }
      kinds.push(k);
    });
  const kindIds = new Set(kinds.map((k) => k.id));
  classify.forEach((r, i) => {
    if (r.kind && !kindIds.has(r.kind)) problems.push(`classify[${i}]: kind '${r.kind}' is not declared under kinds`);
  });

  if (!isStrArr(raw.statuses) || raw.statuses.length === 0) problems.push("statuses: must be a non-empty list of strings");
  if (!Array.isArray(raw.stale)) problems.push("stale: must be a list");
  else
    raw.stale.forEach((s, i) => {
      if (!isObj(s) || typeof s.kind !== "string" || typeof s.days !== "number") {
        problems.push(`stale[${i}]: needs string 'kind' and number 'days'`);
      }
    });

  if (problems.length) return { problems };
  return {
    model: { classify, kinds, statuses: raw.statuses, stale: raw.stale },
    problems,
  };
}

export function readContentModel(file, present) {
  let loaded;
  if (!present) {
    loaded = { model: DEFAULT_CONTENT_MODEL, source: "defaults", path: file, error: null };
  } else {
    try {
      const { model, problems } = validate(require("js-yaml-v4").load(fs.readFileSync(file, "utf8")));
      loaded = model
        ? { model, source: "workspace", path: file, error: null }
        : {
            model: DEFAULT_CONTENT_MODEL,
            source: "defaults",
            path: file,
            error: `content.yaml is invalid, using the built-in defaults:\n  - ${problems.join("\n  - ")}`,
          };
    } catch (e) {
      loaded = {
        model: DEFAULT_CONTENT_MODEL,
        source: "defaults",
        path: file,
        error: `content.yaml cannot be read, using the built-in defaults: ${e.message}`,
      };
    }
  }
  return loaded;
}

function matchSegments(pat, parts, pi, si, out) {
  if (pi === pat.length) return si === parts.length;
  const p = pat[pi];
  if (p === "**") {
    for (let k = si; k <= parts.length; k++) {
      const trial = { ...out };
      if (matchSegments(pat, parts, pi + 1, k, trial)) {
        Object.assign(out, trial);
        return true;
      }
    }
    return false;
  }
  if (si >= parts.length) return false;
  const seg = parts[si];
  if (p === "*") return matchSegments(pat, parts, pi + 1, si + 1, out);
  const cap = /^\{([a-zA-Z][\w-]*)\}$/.exec(p);
  if (cap) {
    const trial = { ...out, [cap[1]]: seg };
    if (matchSegments(pat, parts, pi + 1, si + 1, trial)) {
      Object.assign(out, trial);
      return true;
    }
    return false;
  }
  return p === seg && matchSegments(pat, parts, pi + 1, si + 1, out);
}

/** Match a "/"-separated path against a pattern; returns captured fields or null. */
export function matchPattern(pattern, relPath) {
  const out = {};
  return matchSegments(pattern.split("/"), relPath.split("/"), 0, 0, out) ? out : null;
}

/** Classify a logical path with the model's ordered rules: { kind, ...fields } or null to skip. */
export function classifyPath(relPath, model) {
  for (const rule of model.classify) {
    const fields = matchPattern(rule.match, relPath);
    if (!fields) continue;
    if (rule.skip || !rule.kind) return null;
    return { ...fields, ...(rule.fields ?? {}), kind: rule.kind };
  }
  return null;
}

export function captureSpecFor(kind, model) {
  return model.kinds.find((k) => k.id === kind)?.capture ?? null;
}
