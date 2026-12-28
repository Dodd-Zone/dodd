// Small helpers the lesson modules share. No heavy imports: the hooks load this file.
import fs from "node:fs";

/** A JSON file's value, or null when it is missing or broken. */
export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The value with every object's keys sorted. Stored digests are made of it: a change here changes them all. */
export const canonical = (v) => Array.isArray(v) ? v.map(canonical) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v;

export const clip = (s, n) => {
  const t = String(s ?? "").trim();
  return t.length > n ? `${t.slice(0, n - 3).trimEnd()}...` : t;
};

/** Puts several suggestions into a queue with `set`. Returns { applied, errors: [{ cid, error }] }; a bad entry does not stop the rest. */
export function suggestAll(q, entries, by, set) {
  const at = new Date().toISOString();
  const out = { applied: 0, errors: [] };
  for (const e of Array.isArray(entries) ? entries : []) {
    try {
      set(q, e?.cid, e?.action === null ? null : { ...e, by: e?.by ?? by }, at);
      out.applied++;
    } catch (err) {
      out.errors.push({ cid: e?.cid ?? null, error: err.message });
    }
  }
  return out;
}
