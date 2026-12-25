// Model catalog loader for Dodd: reads packages/core-lib/src/models.json and
// merges any workspace override under `advisor.models` in dodd.config.yaml.
//
// Plain ESM with zero external dependencies so plugin hooks and core scripts can
// import it directly.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODELS_PATH = path.join(HERE, "models.json");

let cachedDefault = null;

/** The built-in model catalog from packages/core-lib/src/models.json. */
export function defaultCatalog() {
  if (!cachedDefault) {
    cachedDefault = JSON.parse(fs.readFileSync(MODELS_PATH, "utf8"));
  }
  return cachedDefault;
}

/**
 * s.replace(/(['"])?([a-zA-Z0-9_-]+)\1\s*:/g, '"$2":'): each key of a flow mapping, with or without
 * matching quotes around it, in double quotes. A run of key characters is read once.
 */
export function quoteFlowKeys(s) {
  const key = /[a-zA-Z0-9_-]/;
  const n = s.length;
  let out = "";
  let last = 0;
  let i = 0;
  while (i < n) {
    const quote = s[i] === '"' || s[i] === "'" ? s[i] : "";
    let from = i + quote.length;
    let end = from;
    while (end < n && key.test(s[end])) end++;
    let after = end;
    if (end > from && (!quote || s[end] === quote)) {
      after = quote ? end + 1 : end;
      let colon = after;
      while (colon < n && /\s/.test(s[colon])) colon++;
      if (s[colon] === ":") {
        out += `${s.slice(last, i)}"${s.slice(from, end)}":`;
        last = i = colon + 1;
        continue;
      }
    }
    // A start inside a run that failed would fail the same way: go to its end. After a failed
    // quote the run itself is still tried, with no quote.
    i = !quote && end > from ? end : i + 1;
  }
  return out + s.slice(last);
}

/** The quote that is open after the character `c`, or "". One inside a word (`don't`) opens none; `last` is the character before, without spaces. */
const quoteAfter = (quote, c, last) => (quote ? (c === quote ? "" : quote) : (c === "'" || c === '"') && "[{,:".includes(last) ? c : "");

/** `[a, 'b c']`, a list whose words need no quotes, or null when something else is nested in it. */
function plainList(s) {
  const parts = [""];
  let quote = "";
  let last = ",";
  for (const c of s.slice(1, -1)) {
    if (!quote && /[[\]{}]/.test(c)) return null;
    quote = quoteAfter(quote, c, last);
    if (c.trim()) last = c;
    if (c === "," && !quote) parts.push("");
    else parts[parts.length - 1] += c;
  }
  if (quote) return null;
  return parts.map((p) => p.trim()).filter(Boolean).map(parseScalar);
}

/** How many brackets of a text stay open, those in quotes left out. */
function openBrackets(s) {
  let open = 0;
  let quote = "";
  let last = ",";
  for (const c of s) {
    if (!quote) open += c === "[" || c === "{" ? 1 : c === "]" || c === "}" ? -1 : 0;
    quote = quoteAfter(quote, c, last);
    if (c.trim()) last = c;
  }
  return open;
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\(["'\\])/g, "$1");
  }
  if ((s.startsWith("{") && s.endsWith("}")) || (s.startsWith("[") && s.endsWith("]"))) {
    try {
      return JSON.parse(quoteFlowKeys(s));
    } catch {
      return (s[0] === "[" ? plainList(s) : null) ?? s;
    }
  }
  return s;
}

function stripComment(line) {
  let inS = false;
  let inD = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !inD) inS = !inS;
    else if (c === '"' && !inS && line[i - 1] !== "\\") inD = !inD;
    else if (c === "#" && !inS && !inD && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

/** Minimal indented-YAML parser for the `advisor:` block of dodd.config.yaml. */
export function parseSimpleYaml(text) {
  const lines = String(text ?? "")
    .replace(/^\ufeff/, "")
    .split(/\r?\n/)
    .map(stripComment)
    .filter((l) => l.trim().length > 0);
  let idx = 0;
  function parseBlock(minIndent) {
    let container = null;
    while (idx < lines.length) {
      const line = lines[idx];
      const indent = line.search(/\S/);
      if (indent < minIndent) break;
      const trimmed = line.trim();
      if (trimmed.startsWith("- ") || trimmed === "-") {
        if (container === null) container = [];
        if (!Array.isArray(container)) break;
        const rest = trimmed.slice(1).trim();
        idx++;
        if (!rest) {
          container.push(parseBlock(indent + 1));
        } else {
          const kv = /^([A-Za-z0-9_.-]+)(?::\s+(.*)|:\s*)$/.exec(rest);
          if (kv) {
            const obj = {};
            const val = (kv[2] ?? "").trim();
            obj[kv[1]] = val === "" ? parseBlock(indent + 3) : parseScalar(val);
            if (idx < lines.length && lines[idx].search(/\S/) > indent && !lines[idx].trim().startsWith("- ")) {
              Object.assign(obj, parseBlock(indent + 1));
            }
            container.push(obj);
          } else {
            container.push(parseScalar(rest));
          }
        }
      } else {
        const kv = /^("[^"]+"|'[^']+'|[A-Za-z0-9_.-]+)(?::\s+(.*)|:\s*)$/.exec(trimmed);
        if (!kv) {
          idx++;
          continue;
        }
        if (container === null) container = {};
        if (Array.isArray(container)) break;
        const key = kv[1].replace(/^["']|["']$/g, "");
        let val = (kv[2] ?? "").trim();
        idx++;
        if (val === "") {
          const next = idx < lines.length ? lines[idx].search(/\S/) : -1;
          // A list may stand right under its key, without an indentation of its own.
          const list = next === indent && /^-(?:\s|$)/.test(lines[idx].trim());
          container[key] = next > indent ? parseBlock(indent + 1) : list ? parseBlock(indent) : {};
        } else {
          // A list or a mapping in brackets may go on in the next lines. One that never ends stands alone,
          // and a line that is not further in than the key, a closing bracket apart, is no part of it.
          let open = /^[[{]/.test(val) ? openBrackets(val) : 0;
          let end = idx;
          while (open > 0 && end < lines.length && (lines[end].search(/\S/) > indent || /^\s*[\]}]/.test(lines[end]))) open += openBrackets(lines[end++]);
          if (open === 0 && end > idx) {
            val = [val, ...lines.slice(idx, end).map((l) => l.trim())].join(" ");
            idx = end;
          }
          container[key] = parseScalar(val);
        }
      }
    }
    return container ?? {};
  }
  return parseBlock(0);
}

/** Extract `advisor.models` from `<home>/dodd.config.yaml`, or null. */
export function readWorkspaceModelOverrides(home) {
  if (!home) return null;
  try {
    const raw = fs.readFileSync(path.join(home, "dodd.config.yaml"), "utf8");
    if (!/^advisor:\s*$/m.test(raw)) return null;
    return parseSimpleYaml(raw)?.advisor?.models ?? null;
  } catch {
    return null;
  }
}

/** Merge `override` onto `base` (custom models prepend so they match first; targets merge per archetype). */
export function mergeCatalog(base, override) {
  if (!override || typeof override !== "object") return base;
  const out = { harnesses: {} };
  const vendors = {};
  for (const src of [base.authorVendors, override.authorVendors]) {
    for (const [v, list] of Object.entries(src ?? {})) {
      if (Array.isArray(list)) vendors[v] = [...(vendors[v] ?? []), ...list];
    }
  }
  if (Object.keys(vendors).length) out.authorVendors = vendors;
  const names = new Set([...Object.keys(base.harnesses ?? {}), ...Object.keys(override.harnesses ?? {})]);
  for (const h of names) {
    const b = base.harnesses?.[h] ?? {};
    const o = override.harnesses?.[h] ?? {};
    const models = [...(Array.isArray(o.models) ? o.models : []), ...(Array.isArray(b.models) ? b.models : [])];
    const targets = { ...(b.targets ?? {}), ...(o.targets ?? {}) };
    const authorOverrides = { ...(b.authorOverrides ?? {}), ...(o.authorOverrides ?? {}) };
    out.harnesses[h] = { models, targets, ...(Object.keys(authorOverrides).length ? { authorOverrides } : {}) };
  }
  return out;
}

/** Load the model catalog for `home` (or `override` directly). */
export function loadCatalog(home = null, override = null) {
  const base = defaultCatalog();
  const ov = override ?? readWorkspaceModelOverrides(home);
  return ov ? mergeCatalog(base, ov) : base;
}

/** Match `model` in `harness` against the catalog; returns the model entry or null when unknown. */
export function matchModel(harness, model, catalog = defaultCatalog()) {
  const norm = String(model ?? "").replace(/[-_]/g, " ").trim();
  if (!norm) return null;
  const list = catalog?.harnesses?.[harness]?.models ?? [];
  for (const entry of list) {
    if (!entry?.match) continue;
    try {
      if (new RegExp(entry.match, "i").test(norm)) return entry;
    } catch {
      // skip invalid user regex
    }
  }
  return null;
}

export function modelFamily(model, harness = null, catalog = defaultCatalog()) {
  if (harness) return matchModel(harness, model, catalog)?.family ?? null;
  for (const h of Object.keys(catalog?.harnesses ?? {})) {
    const hit = matchModel(h, model, catalog);
    if (hit) return hit.family;
  }
  return null;
}

export function modelVendor(harness, model, catalog = defaultCatalog()) {
  return matchModel(harness, model, catalog)?.vendor ?? null;
}

export function modelTier(harness, model, effort = null, catalog = defaultCatalog()) {
  const m = matchModel(harness, model, catalog);
  if (!m) return null;
  const e = typeof effort === "string" ? effort.toLowerCase() : null;
  if (e && m.effortTiers && typeof m.effortTiers[e] === "number") return m.effortTiers[e];
  return typeof m.tier === "number" ? m.tier : null;
}

export function modelPool(harness, model, catalog = defaultCatalog()) {
  return matchModel(harness, model, catalog)?.pool ?? null;
}

export function modelScarce(harness, model, catalog = defaultCatalog()) {
  return matchModel(harness, model, catalog)?.scarce ?? null;
}

export function targetForModel(harness, archetype, { authorFamily = null, catalog = defaultCatalog() } = {}) {
  const h = catalog?.harnesses?.[harness];
  if (!h) return null;
  const ov = authorFamily ? h.authorOverrides?.[archetype]?.[authorFamily] : null;
  const t = ov ?? h.targets?.[archetype];
  return t ? { ...t } : null;
}

/** Map of `{ family: tier }` for a harness, derived from models.json. */
export function familyRanks(harness, catalog = defaultCatalog()) {
  const out = {};
  for (const entry of catalog?.harnesses?.[harness]?.models ?? []) {
    if (entry?.family && typeof entry.tier === "number" && !(entry.family in out)) {
      out[entry.family] = entry.tier;
    }
  }
  return out;
}

function compiles(source) {
  try {
    new RegExp(source, "i");
    return true;
  } catch {
    return false;
  }
}

/**
 * Every model `match` pattern and `authorVendors` alias in `catalog` that is not a valid
 * regular expression, as readable strings that name the bad one. Empty when all compile.
 */
export function catalogProblems(catalog = defaultCatalog()) {
  const out = [];
  for (const [h, spec] of Object.entries(catalog?.harnesses ?? {})) {
    for (const e of spec?.models ?? []) {
      if (e?.match && !compiles(e.match)) out.push(`harnesses.${h}.models match ${JSON.stringify(e.match)} is not a valid regular expression`);
    }
  }
  for (const [v, list] of Object.entries(catalog?.authorVendors ?? {})) {
    for (const a of Array.isArray(list) ? list : []) {
      if (typeof a === "string" && a && !compiles(a)) out.push(`authorVendors.${v} alias ${JSON.stringify(a)} is not a valid regular expression`);
    }
  }
  return out;
}

/** Regex matching `"written/authored/... by/in/with <vendor-or-model-alias>"` from catalog.authorVendors. */
export function authorPattern(catalog = defaultCatalog()) {
  // An alias that does not compile on its own is skipped, so one bad workspace alias cannot
  // make the whole pattern throw (the config check and doctor name it).
  const aliases = Object.values(catalog?.authorVendors ?? {})
    .flat()
    .filter((a) => typeof a === "string" && a && compiles(a));
  if (!aliases.length) return null;
  return new RegExp(`\\b(?:written|authored|made|built|done|implemented|coded|generated)\\s+(?:by|in|with)\\s+(${aliases.join("|")})\\b`, "i");
}

/** Resolve an author string (e.g. "Codex", "Opus", "Gemini") to its vendor family via catalog.authorVendors. */
export function authorVendor(text, catalog = defaultCatalog()) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  for (const [vendor, all] of Object.entries(catalog?.authorVendors ?? {})) {
    // Only the aliases that compile on their own: one bad alias must not disable its vendor.
    const patterns = Array.isArray(all) ? all.filter((x) => typeof x === "string" && x && compiles(x)) : [];
    if (!patterns.length) continue;
    try {
      if (new RegExp(`^(?:${patterns.join("|")})$`, "i").test(t) || new RegExp(`\\b(?:${patterns.join("|")})\\b`, "i").test(t)) {
        return vendor;
      }
    } catch {
      // skip invalid user pattern
    }
  }
  return null;
}
