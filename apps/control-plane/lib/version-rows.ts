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
export const CHECK_FAILED = "Check failed";

/** What the Newest release cell can say: a checked value, "Not checked yet" (no release check has covered
 *  this repo), "Check failed" (the last check could not fetch it), or "—" (a folder with no release data). */
export type NewestState = "known" | "unchecked" | "failed" | "none";

/** The line under the Versions heading: when the newest releases were established, or why none were. */
export function checkCaption(c: InstallStatus["lastCheck"]): string {
  const at = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
  if (!c) return `Releases not checked yet: Newest release says "${NOT_CHECKED}" until the release-check job has run.`;
  const failed = c.repos.length ? c.repos.every((r) => r.fetchError) : c.errors.length > 0;
  if (failed) return `The last release check (${at(c.checkedAt)}) could not fetch any repo: Newest release says "${CHECK_FAILED}".`;
  return `Newest release is as of the last release check, ${at(c.checkedAt)}${c.repos.some((r) => r.fetchError) ? `; a repo that could not be fetched says "${CHECK_FAILED}"` : ""}.`;
}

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

/** Whether release `a` is later than `b` ("0.61.0" > "0.60.2"); false when either is not x.y.z. */
function laterThan(a: string, b: string): boolean {
  const parts = (v: string) => v.replace(/^v/, "").split(".").map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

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
  // "Newest release" is what a successful release check of that repo found (its `latest`); the installed
  // version is never a stand-in for it. Before a check, or when the fetch failed, the cell says so. A newer
  // release the checkout's own tags show (`newer`, what "Update waiting" reads) wins over an older check.
  const newestOf = (name: string, newer: string | null): { newest: string | null; newestState: NewestState } => {
    const r = s.lastCheck?.repos.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (newer && (!r?.latest || r.fetchError || laterThan(newer, r.latest))) return { newest: newer, newestState: "known" };
    if (!r) return { newest: null, newestState: "unchecked" };
    if (r.fetchError) return { newest: null, newestState: "failed" };
    return { newest: r.latest ?? newer, newestState: "known" };
  };
  const onTag = (atTag: string | null, uncommitted: number) =>
    s.staging ? "dev clone" : atTag ? `v${atTag}${uncommitted ? `, ${uncommitted} local change${uncommitted === 1 ? "" : "s"}` : ", no local changes"}` : uncommitted ? `${releaseTagText({ atTag: null })}, ${uncommitted} local change${uncommitted === 1 ? "" : "s"}` : releaseTagText({ atTag: null });
  const rows: VersionRow[] = [
    {
      key: "core",
      name: "dodd-core",
      note: coreNote(s, core.reasons),
      installed: s.version,
      ...newestOf("dodd-core", s.newerRelease),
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
      ...newestOf(p.name, p.newerRelease),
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
      newestState: "none",
      checkout: short(st.dir),
      state: PACK_WORD[st.state],
      onTag: "not a release checkout",
      pack: st,
    });
  }
  return rows;
}

