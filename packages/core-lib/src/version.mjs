// Core version helpers: the version in the code root's package.json, and the
// range check a module manifest's requires.core uses. Twin of satisfies() in
// ops/scripts/lib/changelog.mjs; keep the two in step.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/;

function parse(v) {
  const m = SEMVER.exec(v.trim());
  if (!m) throw new Error(`not a version: ${v}`);
  return m.slice(1).map(Number);
}

/** -1, 0 or 1. */
export function compareVersions(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/**
 * Whether a version meets a range: space-separated comparators, all of which
 * must hold, such as ">=0.3.0" or ">=0.3.0 <0.5.0". Throws on a malformed range.
 */
export function satisfiesRange(version, range) {
  const parts = range.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) throw new Error("empty version range");
  return parts.every((p) => {
    const m = /^(>=|<=|>|<|=)?v?(\d+\.\d+\.\d+)$/.exec(p);
    if (!m) throw new Error(`not a version comparator: ${p} (use >=, >, <=, <, = and x.y.z)`);
    const c = compareVersions(version, m[2]);
    switch (m[1] ?? "=") {
      case ">=": return c >= 0;
      case ">": return c > 0;
      case "<=": return c <= 0;
      case "<": return c < 0;
      default: return c === 0;
    }
  });
}

/** The core's version (package.json at the code root), or null when unreadable. */
export function coreVersion(codeRoot) {
  try {
    const v = JSON.parse(readFileSync(join(codeRoot, "package.json"), "utf8")).version;
    return typeof v === "string" && SEMVER.test(v) ? v : null;
  } catch {
    return null;
  }
}
