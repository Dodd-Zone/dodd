// Module roots that live outside the code root: an org pack checked out beside
// the core and listed in dodd.config.yaml moduleRoots. The Library shows their
// job prompts as ops-job items under the logical id prefix
// packs/<pack folder>/modules/..., the same shape an in-repo pack has, and
// resolves those ids back to the pack's real folder. A pack inside the code root
// is already scanned through VAULT_DIRS ("packs") and is not repeated here.

import path from "node:path";
import { jobSources } from "@dodd/jobs";
import { ROOT, WORKSPACE_ROOT } from "./config";

export interface ExternalModuleRoot {
  /** Logical id prefix, e.g. "packs/dodd-acme/modules". */
  prefix: string;
  /** The module root on disk, e.g. C:\...\dodd-acme\modules. */
  dir: string;
}

const inside = (p: string, base: string) => p === base || p.startsWith(base + path.sep);

export function externalModuleRoots(): ExternalModuleRoot[] {
  const extra = jobSources(ROOT, WORKSPACE_ROOT).moduleRoots.slice(1);
  return extra
    .filter((dir) => !inside(dir, ROOT))
    .map((dir) => ({ prefix: `packs/${path.basename(path.dirname(dir))}/modules`, dir }));
}

/** The real path of a logical id under an external module root, or null when the id is not one (or escapes it). */
export function resolveExternalItem(id: string): string | null {
  // The roots come from dodd.config.yaml, which is read for them: not once for every note.
  if (!id.startsWith("packs/")) return null;
  for (const r of externalModuleRoots()) {
    if (!id.startsWith(r.prefix + "/")) continue;
    const filePath = path.resolve(r.dir, id.slice(r.prefix.length + 1));
    return inside(filePath, r.dir) ? filePath : null;
  }
  return null;
}
