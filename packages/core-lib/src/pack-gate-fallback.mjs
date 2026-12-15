// Fail-closed fallback for bare-node scripts (ops/scripts/pack-services.mjs, lib/agy-plugin.mjs) when the pack
// gate (pack-gate.mjs) cannot be imported, for example because dependencies are not installed. It needs nothing
// but node:fs and node:path, and it parses nothing.
//
// Without the gate, hold every module root outside the core once a lock or packOverrides exists, and otherwise
// every root whose pack folder has any dodd.pack.yaml entry (released naming-file packs included).

import fs from "node:fs";
import path from "node:path";

const lexists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

/** A Set of the `roots` (module root paths, as given) that may not load. */
export function fallbackHeldRoots(ws, core, roots) {
  const held = new Set();
  const inCore = (root) => {
    const rel = path.relative(path.resolve(core), path.resolve(root));
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  };
  let evidence = lexists(path.join(ws, "dodd.packs.lock.json"));
  if (!evidence) {
    try {
      evidence = /packOverrides/.test(fs.readFileSync(path.join(ws, ".dodd", "machine.yaml"), "utf8"));
    } catch (e) {
      evidence = e.code !== "ENOENT";
    }
  }
  for (const root of roots) {
    if (inCore(root)) continue;
    if (evidence) {
      held.add(root);
      continue;
    }
    for (let dir = path.resolve(root), i = 0; i < 4; i++) {
      if (lexists(path.join(dir, "dodd.pack.yaml"))) {
        held.add(root);
        break;
      }
      if (lexists(path.join(dir, "package.json"))) break;
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return held;
}
