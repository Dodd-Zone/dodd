// One row of System > Versions and updates with everything about it: the core, or a pack. For the panel beside the list, and for a page of a
// pack that does not run. It is made of the same read as the list (versions.ts), so both say the same.
// Pinned by scripts/version-record.selftest.ts.

import { bare, sameFolder, type UnreadSource } from "@/lib/data/version-sources";
import type { InstallStatus } from "@/lib/data/install";
import type { PackJob } from "@/lib/data/pack-about";
import { identityOf } from "@/lib/data/packs";
import { isPackOff } from "@/lib/pack-row";
import type { Detail } from "@/lib/version-history";
import { CHECK_FAILED, NOT_CHECKED, releaseTagText, whyStopped, type VersionRow } from "@/lib/version-rows";
import { recordLoader } from "./record-view";
import { FULL_CHECK, placeOf, readVersions } from "./versions";

export interface VersionModule {
  name: string;
  config: { name: string; value: string }[];
  /** Their names only. */
  secrets: string[];
}
export interface VersionRecord {
  /** As in the list. */
  row: VersionRow;
  /** `off`: the owner turned it off. `held`: something keeps it from running. `unread`: nothing holds it, and what it has is not loaded. */
  kind: "core" | "pack" | "off" | "held" | "unread";
  /** What it says of itself. */
  description: string | null;
  /** Why it does not run, or is not loaded, in a sentence. */
  why: string | null;
  /** The words of the check about it. */
  words: { name: string; reason: string }[];
  release: Detail[];
  /** Null for the core. */
  dir: string | null;
  /** The id that the pack gives itself; that of its row can end with a number, when two have one name. */
  packId: string | null;
  pages: { id: string; label: string; description?: string; href: string }[];
  /** Null: they could not be read. */
  jobs: PackJob[] | null;
  modules: VersionModule[];
}

/** Null: nobody could count them. */
const counted = (n: number | null) => (n === null ? "local changes not known" : n ? `${n} local change${n === 1 ? "" : "s"}` : "no local changes");
const sentence = (text: string) => text[0]!.toUpperCase() + text.slice(1);
/** "At v1.4.2, no local changes". */
const releaseText = ({ atTag, uncommitted }: { atTag: string | null; uncommitted: number | null }) => (atTag ? `At v${atTag}, ${counted(uncommitted)}` : `${sentence(releaseTagText({ atTag }))}${uncommitted === 0 ? "" : `, ${counted(uncommitted)}`}`);
const newest = (row: VersionRow): Detail => ({ label: "Newest release", value: row.newest ?? row.newestNote ?? ([NOT_CHECKED, CHECK_FAILED].includes(row.state.label) ? row.state.label : "Not known") });

export function coreRelease(row: VersionRow, s: InstallStatus | null): Detail[] {
  if (!s) return [];
  const commits = [s.ahead ? `${s.ahead} not on origin/main` : "", s.behind ? `${s.behind} behind it` : ""].filter(Boolean).join(", ");
  return [
    { label: "Installed", value: s.version ?? "Not known" },
    newest(row),
    { label: "Release", value: s.staging ? "The development copy" : releaseText({ atTag: s.atTag, uncommitted: s.uncommitted }) },
    ...(s.layout === "versions" ? [] : [{ label: "Branch", value: `${s.branch ?? "None (detached)"}${s.behind == null ? ", no origin/main: releases arrive as bundles" : ""}` }, { label: "Commits", value: commits || null }]),
    { label: "Instance", value: s.instance?.name ? `${s.instance.name}${s.instance.kind ? ` (${s.instance.kind})` : ""}` : null },
  ];
}

const shown = (value: unknown): string => (value === undefined || value === null || value === "" ? "Not set" : typeof value === "string" ? value : JSON.stringify(value));

export const loadVersion = recordLoader<VersionRecord>("This version", async (id) => {
  const { s, placed, packAt, unread, contentsRead, jobs, config, hiding } = await readVersions({ withMigrations: false });
  const place = placeOf(placed, id);
  if (!place) {
    // A pack that is installed is not in the list either while the settings, or its folder, can't be read.
    const why = hiding(id);
    if (why) throw new Error(`Whether "${id}" is installed is not known: ${why.name}. ${why.reason}`);
    return null;
  }
  const { row, dir } = place;
  const none = { description: null, why: null, words: [], dir: null, packId: null, pages: [], jobs: [], modules: [] };
  /** Only what concerns this one: that another pack can't be read is on the page. */
  const concerning = (its: (of: UnreadSource["of"]) => boolean) => unread.filter(({ of }) => of === "all" || its(of)).map(({ name, reason }) => ({ name, reason }));
  if (dir === null) return { ...none, row, kind: "core", release: coreRelease(row, s), partial: concerning((of) => of === "core") };

  const { state, pack, release, faults } = packAt(dir);
  const stopped = state && state.state !== "active" ? state : null;
  /** Its checkout can't be read, so nobody knows whether it is one of a release. */
  const own = unread.some(({ of }) => typeof of === "object" && sameFolder(of.dir, dir));
  const base = {
    ...none,
    row,
    dir,
    packId: state?.id ?? pack?.id ?? identityOf(dir).id,
    description: identityOf(dir).description ?? null,
    release: [{ label: "Installed", value: row.installed ?? "Not known" }, newest(row), { label: "Release", value: release ? releaseText(release) : s && !own ? sentence(releaseTagText(null)) : "Not known" }, { label: "Updates", value: "With the core and every other pack, in one update" }],
    partial: concerning((of) => of === "packs" || (of === "running" && !stopped) || (typeof of === "object" && sameFolder(of.dir, dir))),
  };
  if (stopped) {
    if (isPackOff(stopped)) return { ...base, kind: "off" };
    const why = stopped.reasons.map((r) => whyStopped(r, "It can't be loaded.").replace(/[.]?$/, ".")).join(" ");
    return { ...base, kind: "held", why: why || null, words: stopped.reasons.map((r) => ({ name: "The check", reason: bare(r.message) })) };
  }
  if (!pack) {
    const why = faults.length ? "A file of it can't be used. Correct what Details names." : `The full check says why: ${FULL_CHECK} in the folder of the core.`;
    return { ...base, kind: "unread", why: contentsRead ? why : null, words: faults };
  }
  return {
    ...base,
    kind: "pack",
    partial: [...base.partial, ...faults],
    pages: pack.pages.map(({ id: page, label, description, href }) => ({ id: page, label, description, href })),
    jobs: jobs && (jobs[pack.id] ?? []),
    // Only this pack's: the config of another module has no place here.
    modules: pack.modules.map(({ name, secrets }) => ({ name, secrets, config: Object.entries(config[name] ?? {}).map(([key, value]) => ({ name: key, value: shown(value) })) })),
  };
});
