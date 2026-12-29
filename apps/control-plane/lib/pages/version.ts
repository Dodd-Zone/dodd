// One row of System > Versions and updates with everything about it: the core, or a pack. For the panel beside the list, and for a page of a
// pack that does not run. It is made of the same read as the list (versions.ts), so both say the same.
// Pinned by scripts/version-record.selftest.ts.

import { bare, sameFolder, type UnreadSource } from "@/lib/data/version-sources";
import type { InstallStatus, ReleaseProof } from "@/lib/data/install";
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
  /** The branch and the commits of a core that is no release folder. */
  checkout: Detail[];
  /** Null for the core. */
  dir: string | null;
  /** The id that the pack gives itself; that of its row can end with a number, when two have one name. */
  packId: string | null;
  pages: { id: string; label: string; description?: string; href: string }[];
  /** A file or folder that could name one more page was not read. */
  pagesUnread: boolean;
  /** Null: they could not be read. */
  jobs: PackJob[] | null;
  /** Jobs whose file is not right; they are not among `jobs`. */
  jobsUnread: number;
  modules: VersionModule[];
  /** What it still brings for the start page that Overview replaced, and nothing shows. */
  cards: string[];
}

/** Null: nobody could count them. */
const counted = (n: number | null) => (n === null ? "local changes not known" : n ? `${n} local change${n === 1 ? "" : "s"}` : "no local changes");
const sentence = (text: string) => text[0]!.toUpperCase() + text.slice(1);
/** "At v1.4.2, no local changes". */
const releaseText = ({ atTag, headUnread, uncommitted }: Pick<InstallStatus, "atTag" | "headUnread" | "uncommitted">) => (atTag ? `At v${atTag}, ${counted(uncommitted)}` : `${sentence(releaseTagText({ atTag, headUnread }))}${uncommitted === 0 ? "" : `, ${counted(uncommitted)}`}`);
/** How a pack is updated. "Alone" only where its row can have an Update of its own (components/versions/VersionsList.tsx). `answered`:
 *  the versions and the pack's folder could be read, so that it is known that the folder is no release checkout. */
const updates = (row: VersionRow, answered: boolean): string =>
  row.only ? "Alone, or with the core and every other pack" : row.repo ? "With the core and every other pack" : answered ? "Not by Dodd: its folder is not a release checkout" : "Not known";
const newest = (row: VersionRow): Detail => ({ label: "Newest release", value: row.newest ?? row.newestNote ?? ([NOT_CHECKED, CHECK_FAILED].includes(row.state.label) ? row.state.label : "Not known") });

/** Who built the installed release, and how surely that is known. */
const NOT_CHECKED_WHY = {
  folder: "installed from files on this computer",
  form: "GitHub answered in a form that this version does not know",
  gh: "the GitHub CLI (gh) was missing, too old or not signed in",
};
export const proofText = ({ result, why }: ReleaseProof): string =>
  ({
    verified: "Checked: Dodd's release workflow built it",
    listed: "On GitHub's list of Dodd's builds. The signature was not checked",
    "not-checked": why ? `Not checked: ${NOT_CHECKED_WHY[why]}` : "Not checked",
    unknown: "Not known",
  })[result];

const commits = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;
/** Where a development checkout of the core stands; a release folder has neither. */
export function coreCheckout(s: InstallStatus | null): Detail[] {
  if (!s || s.layout === "versions") return [];
  return [
    { label: "Branch", value: s.branch ?? "None: a single commit is checked out" },
    { label: "Commits", value: s.behind === null ? "Nothing here to compare with: releases come as files" : [s.ahead ? `${commits(s.ahead)} ahead of origin/main` : "", s.behind ? `${commits(s.behind)} behind ${s.ahead ? "it" : "origin/main"}` : ""].filter(Boolean).join(", ") || "The same as origin/main" },
  ];
}
export function coreRelease(row: VersionRow, s: InstallStatus | null): Detail[] {
  if (!s) return [];
  return [
    { label: "Installed", value: s.version ?? "Not known" },
    newest(row),
    { label: "Code", value: s.staging ? "The development copy" : releaseText(s) },
    { label: "Origin", value: s.proof ? proofText(s.proof) : null },
    { label: "Instance", value: s.instance?.name ? `${s.instance.name}${s.instance.kind ? ` (${s.instance.kind})` : ""}` : null },
  ];
}

const shown = (value: unknown): string => (value === undefined || value === null || value === "" ? "Not set" : typeof value === "string" ? value : JSON.stringify(value));

export const loadVersion = recordLoader<VersionRecord>("Versions and updates", async (id) => {
  const { s, placed, packAt, unread, contentsRead, jobs, facts, config, cards, hiding } = await readVersions({ withMigrations: false });
  const place = placeOf(placed, id);
  if (!place) {
    // A pack that is installed is not in the list either while the settings, or its folder, can't be read.
    const why = hiding(id);
    if (why) throw new Error(`Whether "${id}" is installed is not known: ${why.name}. ${why.reason}`);
    return null;
  }
  const { row, dir } = place;
  const none = { description: null, why: null, words: [], dir: null, packId: null, checkout: [], pages: [], pagesUnread: false, jobs: [], jobsUnread: 0, modules: [], cards: [] };
  /** Only what concerns this one: that another pack can't be read is on the page. */
  const concerning = (its: (of: UnreadSource["of"]) => boolean) => unread.filter(({ of }) => of === "all" || its(of)).map(({ name, reason }) => ({ name, reason }));
  if (dir === null) return { ...none, row, kind: "core", release: coreRelease(row, s), checkout: coreCheckout(s), partial: concerning((of) => of === "core") };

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
    release: [{ label: "Installed", value: row.installed ?? "Not known" }, newest(row), { label: "Code", value: release ? releaseText(release) : s && !own ? sentence(releaseTagText(null)) : "Not known" }, { label: "Updates", value: updates(row, Boolean(s) && !own) }],
    partial: concerning((of) => of === "packs" || (of === "running" && !stopped) || (typeof of === "object" && sameFolder(of.dir, dir))),
  };
  if (stopped) {
    if (isPackOff(stopped)) return { ...base, kind: "off" };
    // Every pack is held for the one file, and the notice about that file says why, with a Retry.
    if (stopped.reasons.every((r) => ["overrides-unreadable", "lock-invalid"].includes(r.code)) && base.partial.length) return { ...base, kind: "held" };
    const why = stopped.reasons.map((r) => whyStopped(r, "It can't be loaded.").replace(/[.]?$/, ".")).join(" ");
    return { ...base, kind: "held", why: why || null, words: stopped.reasons.map((r) => ({ name: "The check", reason: bare(r.message) })) };
  }
  if (!pack) {
    const why = faults.length ? "Something in it can't be used, and Details says what." : `The full check says why: ${FULL_CHECK} in the folder of the core.`;
    return { ...base, kind: "unread", why: contentsRead ? why : null, words: faults };
  }
  return {
    ...base,
    kind: "pack",
    partial: [...base.partial, ...faults],
    pagesUnread: faults.length > 0 || unread.some(({ of, name }) => of === "packs" || (typeof of === "object" && sameFolder(of.dir, dir) && name.startsWith("the folder of "))),
    pages: pack.pages.map(({ id: page, label, description, href }) => ({ id: page, label, description, href })),
    jobs: jobs && (jobs[pack.dir] ?? []),
    jobsUnread: facts[pack.dir]?.jobsUnread ?? 0,
    cards: cards[pack.dir] ?? [],
    // Only this pack's: the config of another module has no place here.
    modules: pack.modules.map(({ name, secrets }) => ({ name, secrets, config: Object.entries(config[name] ?? {}).map(([key, value]) => ({ name: key, value: shown(value) })) })),
  };
});
