// The rows of Dodd status's Versions table (components/system/DoddStatus.tsx): the release facts
// (lib/data/install.ts) joined with the pack state (lib/pack-state.ts) on the folder. Pure, so a selftest
// can check the wording (scripts/status-jobs.selftest.ts).

import type { Severity } from "@/components/ui/Chips";
import type { VersionRowData } from "@/components/system/VersionRow";
import type { InstallStatus, PackRelease } from "@/lib/data/install";
import type { PackStateRow } from "@/lib/pack-state";
import { versionFactsOf, versionHealth } from "@/lib/version-tone";

/** One phrase for "no release check has run" on Status (the Newest release cell and the header line). */
export const NOT_CHECKED = "Not checked yet";

/** How a checkout stands against its release tag, in one wording on Packs, a pack's About and Status. */
export function releaseTagText(release: { atTag: string | null } | null): string {
  return release ? "not at a release tag" : "not a release checkout";
}

const PACK_WORD: Record<PackStateRow["state"], { label: string; severity: Severity }> = {
  active: { label: "Running", severity: "success" },
  disabled: { label: "Off", severity: "notice" },
  incompatible: { label: "Not compatible", severity: "critical" },
  broken: { label: "Cannot run", severity: "critical" },
  legacy: { label: "Held", severity: "attention" },
};

type VersionRow = VersionRowData;

export const short = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;

/** What the core row says under its name: every reason it is not green (most serious first), the
 *  remote (versionHealth already names the branch, local commits and edits), a waiting release with
 *  how to take it, and the instance. */
function coreNote(s: InstallStatus, reasons: string[]): string | null {
  const parts = [...reasons];
  if (s.layout !== "versions") {
    if (s.behind == null) parts.push("no origin/main: releases arrive as bundles");
    else if (s.behind) parts.push(`${s.behind} commit${s.behind === 1 ? "" : "s"} behind origin/main`);
  }
  if (s.newerRelease) parts.push("Update now above, or node ops/scripts/upgrade.mjs from a plain terminal");
  if (s.instance?.name) parts.push(`instance ${s.instance.name}${s.instance.kind ? ` (${s.instance.kind})` : ""}`);
  return parts.length ? [...new Set(parts)].join(" · ") : null;
}

/** The core and every pack as one table: the release facts (lib/data/install.ts) joined with the pack state (lib/pack-state.ts) on the folder. */
export function versionRows(s: InstallStatus, packs: PackStateRow[]): VersionRow[] {
  const core = versionHealth(versionFactsOf(s, "core"));
  // "Newest release" is a fact only a successful release check of that repo establishes (the installed
  // version is not a stand-in for it); before one, or after a failed fetch, the cell says so.
  const checked = (name: string) => {
    const r = s.lastCheck?.repos.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return Boolean(r && !r.fetchError);
  };
  const onTag = (atTag: string | null, uncommitted: number) =>
    s.staging ? "dev clone" : atTag ? `v${atTag}${uncommitted ? `, ${uncommitted} local change${uncommitted === 1 ? "" : "s"}` : ", no local changes"}` : uncommitted ? `no, ${uncommitted} local change${uncommitted === 1 ? "" : "s"}` : "no";
  const rows: VersionRow[] = [
    {
      key: "core",
      name: "dodd-core",
      note: coreNote(s, core.reasons),
      installed: s.version,
      newest: s.newerRelease ?? s.version,
      checked: checked("dodd-core"),
      checkout: null,
      state:
        core.tone === "danger"
          ? { label: "Update failed", severity: "critical" }
          : s.newerRelease
            ? { label: "Update waiting", severity: "attention" }
            : !s.atTag && !s.staging
              ? { label: "Not at a release tag", severity: "attention" }
              : { label: "Running", severity: core.tone === "ok" ? "success" : "notice" },
      onTag: onTag(s.atTag, s.uncommitted),
      pack: null,
    },
  ];
  const seen = new Set<string>();
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  for (const p of s.packs as PackRelease[]) {
    const st = packs.find((x) => same(x.dir, p.dir)) ?? null;
    if (st) seen.add(st.id);
    const health = versionHealth(versionFactsOf(s, p));
    const word = st ? PACK_WORD[st.state] : PACK_WORD.active;
    const off = st?.state === "disabled";
    rows.push({
      key: p.dir,
      name: st?.id ?? p.name,
      checkout: st ? p.name : null,
      note: off ? "Turned off on this machine; keeps its settings, caches and history" : st && st.state !== "active" ? st.reasons.map((r) => r.message).join("; ") || null : health.reasons.join(" · ") || null,
      installed: p.version,
      newest: p.newerRelease ?? p.version,
      checked: checked(p.name),
      state: p.newerRelease && (!st || st.state === "active") ? { label: "Update waiting", severity: "attention" } : word,
      onTag: onTag(p.atTag, p.uncommitted),
      pack: st,
    });
  }
  for (const st of packs.filter((x) => !seen.has(x.id))) {
    rows.push({
      key: st.dir,
      name: st.id,
      note: st.state === "disabled" ? "Turned off on this machine; keeps its settings, caches and history" : st.reasons.map((r) => r.message).join("; ") || null,
      installed: st.version,
      newest: null,
      checked: true,
      checkout: short(st.dir),
      state: PACK_WORD[st.state],
      onTag: "not a release checkout",
      pack: st,
    });
  }
  return rows;
}

