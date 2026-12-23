import "server-only";

// What the "Technical details" of a new feedback report start with: Dodd's version, the system and the
// packs. Only words that name no one (docs/dashboard.md, "Feedback"): no folder, no host or user name, and
// a pack that is not in the public catalog is counted, never named.

import os from "node:os";
import { coreVersion } from "@dodd/core-lib";
import { ROOT } from "@/lib/config";
import { listPacks } from "@/lib/data/packs";
import { reservedPackIds } from "../../../../ops/scripts/lib/pack-trust.mjs";

export interface FeedbackContext {
  dodd: string | null;
  system: string;
  /** null: the packs could not be read. */
  packs: string[] | null;
}

/** Windows 11 still calls itself 10.0; its builds start at 22000. */
export function systemName(platform: NodeJS.Platform, release: string, node: string): string {
  const name = platform === "win32" ? `Windows ${Number(release.split(".")[2]) >= 22000 ? "11" : "10"}` : platform === "darwin" ? "macOS" : platform === "linux" ? "Linux" : "Other";
  return `${name}, Node ${node.split(".")[0]}`;
}

export function packNames(ids: string[], known: ReadonlySet<string>): string[] {
  const others = ids.filter((id) => !known.has(id)).length;
  return [...ids.filter((id) => known.has(id)), ...(others ? [`${others} private ${others === 1 ? "pack" : "packs"}`] : [])];
}

export function feedbackContext(): FeedbackContext {
  let packs: string[] | null = null;
  try {
    packs = packNames(listPacks().map((p) => p.id), reservedPackIds());
  } catch {
    /* a broken pack: the report says nothing about them */
  }
  return { dodd: coreVersion(ROOT), system: systemName(process.platform, os.release(), process.versions.node), packs };
}
