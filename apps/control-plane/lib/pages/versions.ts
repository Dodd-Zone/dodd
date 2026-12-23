// The loader of System > Versions and updates: the core and every pack with its versions and state, what the panel of each shows, and
// what stands under the rows. Read from this PC only; the release check, a job, is what asks for new releases.
// Pinned by scripts/versions.selftest.ts.

import path from "node:path";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadedPacks, type LoadedPacks, type PackAboutData } from "@/lib/data/pack-about";
import { getInstallStatus, type InstallStatus } from "@/lib/data/install";
import { identityOf } from "@/lib/data/packs";
import { recheckContributions } from "@/lib/data/contributions";
import { bare, versionSources } from "@/lib/data/version-sources";
import { packStates, type PackStateRow } from "@/lib/pack-state";
import { entriesOf } from "@/lib/readable-roots";
import { unreleasedEmptyText, unreleasedRows } from "@/lib/unreleased";
import { atWork, historyRows, installAlerts, noteInWords, waitingMigrations, type AtWork, type Detail, type FoldRow, type PageAlert, type WaitingMigration } from "@/lib/version-history";
import { CORE_ID, versionRows, type VersionRow } from "@/lib/version-rows";
import { pageLoader, type PageError } from "./page-view";

export interface VersionsPage {
  rows: VersionRow[];
  /** By the id of the row. */
  about: Record<string, PackAboutData>;
  core: Detail[];
  /** Null when the install could not be read. */
  install: {
    /** The staging dashboard: updating is for the real one. */
    staging: boolean;
    /** An update or a restart that runs now. */
    running: AtWork | null;
    alerts: PageAlert[];
    migrations: WaitingMigration[];
    /** Migrations that are done; null when they could not be checked. */
    migrated: number | null;
    unreleased: FoldRow[];
    noneUnreleased: string;
    history: FoldRow[];
    /** What the shared list or the manifests say of a pack without a fault: it is not on this PC, or a page of it is off. */
    packNotes: { pack: string; lines: string[] }[];
  } | null;
  /** False: the workspace's settings, which name the packs, or a folder that they name could not be read. */
  packsRead: boolean;
  checkedAt: string | null;
  /** There was a release check, and its file can't be read. */
  checkUnread: boolean;
}

/** The facts of the core's own panel. */
function coreFacts(s: InstallStatus): Detail[] {
  const changed = s.uncommitted === null ? ", local changes not known" : s.uncommitted ? `, ${s.uncommitted} local change${s.uncommitted === 1 ? "" : "s"}` : "";
  const commits = [s.ahead ? `${s.ahead} not on origin/main` : "", s.behind ? `${s.behind} behind it` : ""].filter(Boolean).join(", ");
  return [
    { label: "Installed", value: s.version ?? "Not known" },
    { label: "Release", value: s.staging ? "The development copy" : s.atTag ? `At v${s.atTag}${changed || ", no local changes"}` : `Not at a release tag${changed}` },
    ...(s.layout === "versions" ? [] : [{ label: "Branch", value: `${s.branch ?? "None (detached)"}${s.behind == null ? ", no origin/main: releases arrive as bundles" : ""}` }, { label: "Commits", value: commits || null }]),
    { label: "Instance", value: s.instance?.name ? `${s.instance.name}${s.instance.kind ? ` (${s.instance.kind})` : ""}` : null },
  ];
}

const FULL_CHECK = "node ops/scripts/doctor.mjs --ws <workspace>";
const inside = (dir: string, file: string) => !path.relative(dir, file).startsWith("..") && !path.isAbsolute(path.relative(dir, file));

export const loadVersionsPage = pageLoader("Versions", { rows: [], about: {}, core: [], install: null, packsRead: false, checkedAt: null, checkUnread: false } as VersionsPage, async () => {
  recheckContributions(); // Retry after a repair shows it at once
  const partial: PageError[] = [];
  const read = async <T,>(name: string, use: string, work: () => T | Promise<T>, blank: T): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      partial.push({ name, reason: `${use} The system says: ${bare(err instanceof Error ? err.message : String(err))}` });
      return blank;
    }
  };
  const s = await read<InstallStatus | null>("Installed versions", `Versions, migrations and the update history are missing. Run ${FULL_CHECK} in the core for the full check.`, getInstallStatus, null);
  const states = await read<PackStateRow[]>("Pack states", "Which packs are on is not known, so none can be switched here. Check .dodd/machine.yaml, then retry.", () => packStates(ROOT, WORKSPACE_ROOT), []);
  const { packs, about, facts, jobsError, problems: found } = await read<LoadedPacks>("Pack contents", "Pages and jobs of the packs are missing.", loadedPacks, { packs: [], about: () => ({}), facts: {}, jobsError: null, problems: [] });
  if (partial.length === 3) throw new Error(partial[0]!.reason);
  const contents = partial.find((p) => p.name === "Pack contents")?.reason;
  if (jobsError) partial.push({ name: "Jobs", reason: `Which jobs the packs have, and which of them are on, is not known. The system says: ${bare(jobsError)}` });
  const sources = versionSources(s, [...states, ...packs].map((p) => p.dir));
  const { roots, unread } = sources;
  partial.push(...sources.errors);
  // A checkout whose changes nobody could count is named: it is not the same as a clean one.
  const unchecked = s ? [{ name: "Dodd core", dir: ROOT, uncommitted: s.uncommitted }, ...s.packs].filter((c) => c.uncommitted === null) : [];
  partial.push(...unchecked.map(({ name, dir }) => ({ name, reason: bare(`Its local changes are not known: \`git status\` failed or took more than 5 seconds in ${dir}. Run it there, then retry.`) })));
  if (s?.migrationsError) partial.push({ name: "Migrations", reason: `Which migrations wait is not known. The system says: ${bare(s.migrationsError)}` });

  // The install status has what concerns an update; a file of a module or a job that is not right belongs here as much.
  const told = s?.packProblems ?? [];
  const problems = [...told, ...found.filter((p) => roots.some((r) => inside(r, p.file)) && !told.some((t) => t.message === p.message))]
    .filter((p) => !(sources.allHeld && /Pack identity cannot be checked/.test(p.message)))
    .map((p) => ({ module: p.module, message: bare(p.message.replace(/\n\s*/g, " ")) }));

  const now = Date.now();
  const names = Object.fromEntries([...states, ...packs, ...(s?.packs ?? [])].flatMap(({ dir }) => {
    const { id, label } = identityOf(dir);
    return label === id ? [] : [[dir.toLowerCase(), label]];
  }));
  const rows = versionRows(s, states, packs, facts, now, { names, checkUnread: Boolean(unread.check) });
  /** A pack that stands in the list and has no loaded part: what is known of the reason. */
  const notLoaded = (id: string, dir: string, version: string | null): PackAboutData => {
    const own = roots.filter((r) => inside(dir, r)).flatMap((r) => entriesOf(r) ?? []);
    const why = problems.filter((p) => p.module === id || own.includes(p.module)).map((p) => p.message);
    return { kind: "unread", dir, version, why: contents ? [contents] : why.length ? why : [`The full check says why: ${FULL_CHECK} in the folder of the core.`] };
  };
  const loaded = about(s?.packs ?? []);
  const waiting = waitingMigrations(s?.migrations ?? []);
  return {
    rows,
    about: Object.fromEntries(rows.filter((r) => r.id !== CORE_ID).map((r): [string, PackAboutData] => {
      const row = states.find((p) => p.id === r.id);
      if (row && row.state !== "active") return [r.id, loaded[r.id] ?? { kind: "unavailable", row }];
      const at = row ?? s?.packs.find((p) => p.name === r.repo);
      return [r.id, loaded[r.id] ?? (at ? notLoaded(r.id, at.dir, r.installed) : { kind: "missing", id: r.id })];
    })),
    core: s ? coreFacts(s) : [],
    install: s && {
      staging: s.staging,
      running: atWork(s.lastUpdate, now),
      alerts: installAlerts({ ...s, packProblems: problems }, states.filter((p) => p.state !== "active").map((p) => p.id)),
      migrations: waiting,
      migrated: s.migrationsError || unread.migrations ? null : s.migrations.length - waiting.length,
      unreleased: unreleasedRows(s.lastCheck),
      noneUnreleased: unread.check ? "Not known, because the last release check could not be read." : unreleasedEmptyText(s.lastCheck),
      history: historyRows(s, now, unread),
      // Without the settings, or with a folder missing, a pack that is installed looks as if it were gone: no advice to forget its "off".
      packNotes: sources.settingsRead ? s.packNotes.filter((n) => !n.stale || sources.packsKnown).map((n) => ({ pack: n.pack, lines: noteInWords(n) })) : [],
    },
    packsRead: sources.packsKnown,
    checkedAt: s?.lastCheck?.checkedAt ?? null,
    checkUnread: Boolean(unread.check),
    counts: { waiting: s ? rows.filter((r) => r.newer).length : null },
    partial,
  };
});
