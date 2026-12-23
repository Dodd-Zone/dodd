// The loader of System > Versions and updates: the core and every pack with its versions and state, and what stands under the rows. What an
// open row shows is made of the same read (version.ts). Read from this PC only; the release check, a job, is what asks for new releases.
// Pinned by scripts/versions.selftest.ts.

import path from "node:path";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadedPacks, type LoadedPacks } from "@/lib/data/pack-about";
import { getInstallStatus, type InstallStatus } from "@/lib/data/install";
import { identityOf } from "@/lib/data/packs";
import { recheckContributions } from "@/lib/data/contributions";
import { bare, real, versionSources, type Concerns, type UnreadSource } from "@/lib/data/version-sources";
import { packStates, type PackStateRow } from "@/lib/pack-state";
import { entriesOf } from "@/lib/readable-roots";
import { unreleasedEmptyText, unreleasedRows } from "@/lib/unreleased";
import { atWork, historyRows, installAlerts, noteInWords, waitingMigrations, type AtWork, type FoldRow, type PageAlert, type WaitingMigration } from "@/lib/version-history";
import { placedRows, type PlacedRow, type VersionRow } from "@/lib/version-rows";
import { pageLoader } from "./page-view";

export interface VersionsPage {
  rows: VersionRow[];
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

export const FULL_CHECK = "node ops/scripts/doctor.mjs --ws <workspace>";
const inside = (dir: string, file: string) => !path.relative(dir, file).startsWith("..") && !path.isAbsolute(path.relative(dir, file));
const NOTHING: LoadedPacks = { packs: [], jobs: {}, config: {}, facts: {}, jobsError: null, problems: [] };

/** Everything that the list and an open row are made of. It throws only when none of its three parts could be read. An open row does without the migrations, which start a program of their own. */
export async function readVersions({ withMigrations = true } = {}) {
  recheckContributions(); // Retry after a repair shows it at once
  const unread: UnreadSource[] = [];
  const read = async <T,>(of: Concerns, name: string, use: string, work: () => T | Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (err) {
      unread.push({ of, name, reason: `${use} The system says: ${bare(err instanceof Error ? err.message : String(err))}` });
      return null;
    }
  };
  // The readers name the folder of one pack in different ways, where moduleRoots names a link to it. From here on it is the real one.
  const at = <T extends { dir: string }>(packs: T[]) => packs.map((p) => ({ ...p, dir: path.normalize(real(p.dir)) }));
  const status: InstallStatus | null = await read("all", "Installed versions", `Versions, migrations and the update history are missing. Run ${FULL_CHECK} in the core for the full check.`, () => getInstallStatus({ withMigrations }));
  const s = status && { ...status, packs: at(status.packs) };
  const statesRead: PackStateRow[] | null = await read("packs", "Pack states", "Which packs are on is not known, so none can be switched here. Check .dodd/machine.yaml, then retry.", () => packStates(ROOT, WORKSPACE_ROOT));
  const loaded = await read("running", "Pack contents", "Pages and jobs of the packs are missing.", loadedPacks);
  if (unread.length === 3) throw new Error(unread[0]!.reason);
  const states = at(statesRead ?? []);
  const { packs: loadedAt, jobs, config, facts, jobsError, problems: found } = loaded ?? NOTHING;
  if (jobsError) unread.push({ of: "running", name: "Jobs", reason: `Which jobs the packs have, and which of them are on, is not known. The system says: ${bare(jobsError)}` });
  const packs = at(loadedAt);
  const sources = versionSources(s, [...states, ...packs].map((p) => p.dir));
  const { roots } = sources;
  unread.push(...sources.errors);
  // A checkout whose changes nobody could count is named: it is not the same as a clean one.
  const unchecked: { of: Concerns; name: string; uncommitted: number | null }[] = s ? [{ of: "core", name: "Dodd core", uncommitted: s.uncommitted }, ...s.packs.map(({ name, dir, uncommitted }) => ({ of: { dir }, name, uncommitted }))] : [];
  unread.push(...unchecked.filter((c) => c.uncommitted === null).map(({ of, name }) => ({ of, name, reason: "Its local changes are not known: `git status` failed or took more than 5 seconds. Run it in that checkout, then retry." })));
  if (s?.migrationsError) unread.push({ of: "list", name: "Migrations", reason: `Which migrations wait is not known. The system says: ${bare(s.migrationsError)}` });

  // The install status has what concerns an update; a file of a module or a job that is not right belongs here as much.
  const told: { module: string; message: string; file?: string }[] = s?.packProblems ?? [];
  const problems = [...told, ...found.filter((p) => roots.some((r) => inside(r, p.file)) && !told.some((t) => t.message === p.message))]
    .filter((p) => !(sources.allHeld && /Pack identity cannot be checked/.test(p.message)))
    .map((p) => ({ module: p.module, file: p.file, message: bare(p.message.replace(/\n\s*/g, " ")) }));

  const now = Date.now();
  const names = Object.fromEntries([...states, ...packs, ...(s?.packs ?? [])].flatMap(({ dir }) => {
    const { id, label } = identityOf(dir);
    return label === id ? [] : [[dir.toLowerCase(), label]];
  }));
  const placed = placedRows(s, states, packs, facts, now, { names, checkUnread: Boolean(sources.unread.check), contentsRead: loaded !== null });

  /** What is known of the pack in a row. */
  const packAt = (dir: string) => {
    const id = identityOf(dir).id; // that of its row can end with a number
    const here = (p: { dir: string }) => p.dir.toLowerCase() === dir.toLowerCase();
    const own = roots.filter((r) => inside(dir, real(r))).flatMap((r) => entriesOf(r) ?? []);
    return {
      state: states.find(here),
      pack: packs.find(here),
      release: s?.packs.find(here),
      /** Its modules and jobs that are not loaded, because a file of them is not right. */
      faults: problems.filter((p) => p.module === id || own.includes(p.module) || (p.file && inside(dir, real(p.file)))).map((p) => ({ name: p.module, reason: p.message })),
    };
  };
  return {
    s, now, states, placed, packAt, problems, unread, sources,
    /** False: the pages and jobs of no pack could be read, which `unread` says already. */
    contentsRead: loaded !== null,
    /** By the pack's id; null when they could not be read. */
    jobs: jobsError ? null : jobs,
    /** By the module's name. */
    config,
    /** Why the pack of an id that has no row can be installed all the same; undefined when it is not. */
    hiding: (id: string): UnreadSource | undefined => sources.hiding.find(({ of }) => typeof of === "object" && path.basename(of.dir).toLowerCase() === id) ?? sources.hiding[0] ?? (statesRead ? undefined : unread.find((u) => u.name === "Pack states")),
  };
}

/** The row of an id, with the folder of its pack. */
export const placeOf = (placed: PlacedRow[], id: string): PlacedRow | undefined => placed.find((p) => p.row.id === id);

export const loadVersionsPage = pageLoader("Versions", { rows: [], install: null, packsRead: false, checkedAt: null, checkUnread: false } as VersionsPage, async () => {
  const { s, now, states, placed, problems, unread, sources } = await readVersions();
  const rows = placed.map((p) => p.row);
  const waiting = waitingMigrations(s?.migrations ?? []);
  return {
    rows,
    install: s && {
      staging: s.staging,
      running: atWork(s.lastUpdate, now),
      alerts: installAlerts({ ...s, packProblems: problems }, states.filter((p) => p.state !== "active").map((p) => p.id)),
      migrations: waiting,
      migrated: s.migrationsError || sources.unread.migrations ? null : s.migrations.length - waiting.length,
      unreleased: unreleasedRows(s.lastCheck),
      noneUnreleased: sources.unread.check ? "Not known, because the last release check could not be read." : unreleasedEmptyText(s.lastCheck),
      history: historyRows(s, now, sources.unread),
      // Without the settings, or with a folder missing, a pack that is installed looks as if it were gone: no advice to forget its "off".
      packNotes: sources.settingsRead ? s.packNotes.filter((n) => !n.stale || sources.packsKnown).map((n) => ({ pack: n.pack, lines: noteInWords(n) })) : [],
    },
    packsRead: sources.packsKnown,
    checkedAt: s?.lastCheck?.checkedAt ?? null,
    checkUnread: Boolean(sources.unread.check),
    counts: { waiting: s ? rows.filter((r) => r.newer).length : null },
    // Without whom each one concerns, which can be a folder of this PC.
    partial: unread.map(({ name, reason }) => ({ name, reason })),
  };
});
