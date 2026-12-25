// The loader of System > Versions and updates: the core and every pack with its versions and state, and what stands under the rows. What an
// open row shows is made of the same read (version.ts). Read from this PC only; the release check, a job, is what asks for new releases.
// Pinned by scripts/versions.selftest.ts.

import path from "node:path";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadedPacks, type LoadedPacks } from "@/lib/data/pack-about";
import { getInstallStatus, type InstallStatus } from "@/lib/data/install";
import { identityOf } from "@/lib/data/packs";
import { recheckContributions } from "@/lib/data/contributions";
import { loadUpdateHistory } from "@/lib/data/update-history";
import { bare, inside, real, versionSources, type Concerns, type UnreadSource } from "@/lib/data/version-sources";
import { fileProblemInWords, invalidInWords } from "@/lib/format/invalid-file";
import { packStates, type PackStateRow } from "@/lib/pack-state";
import { entriesOf } from "@/lib/readable-roots";
import { UNRELEASED_NOT_LOOKED, unreleasedRows } from "@/lib/unreleased";
import { dashboardRow, terminalRow, type UpdateHistoryRow } from "@/lib/update-history";
import { atWork, attemptDetails, installAlerts, lastCheckLine, noteInWords, waitingMigrations, type AtWork, type Detail, type FoldRow, type HistoryLine, type PageAlert, type WaitingMigration } from "@/lib/version-history";
import { getJobsService, recentRunsFor } from "@/lib/jobs";
import { lastRun, stillRuns } from "@/lib/release-check-refresh";
import { afterCheck, placedRows, type PlacedRow, type VersionRow } from "@/lib/version-rows";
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
    /** Null before the first release check: nothing is said of it then. */
    unreleased: { rows: FoldRow[]; none: string } | null;
    history: {
      check: HistoryLine & { fields: Detail[] };
      /** The newest attempts to update, and how many there are. Null: they could not be read. */
      rows: UpdateHistoryRow[] | null;
      total: number;
      /** What is known besides of the last attempt from the dashboard and from the terminal, by the id of its row. */
      details: Record<string, Detail[]>;
    };
    /** What the shared list or the manifests say of a pack without a fault: it is not on this PC, or a page of it is off. */
    packNotes: { pack: string; text: string; detail?: string }[];
  } | null;
  /** False: the workspace's settings, which name the packs, or a folder that they name could not be read. */
  packsRead: boolean;
  checkedAt: string | null;
  /** There was a release check, and its file can't be read. */
  checkUnread: boolean;
}

export const FULL_CHECK = "node ops/scripts/doctor.mjs --ws <workspace>";
/** How many attempts to update stand there at first; the others come from the route. */
export const HISTORY_ROWS = 20;
const NOTHING: LoadedPacks = { packs: [], jobs: {}, config: {}, facts: {}, cards: {}, jobsError: null, problems: [] };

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
  const { packs: loadedAt, jobs, config, facts, cards, jobsError, problems: found } = loaded ?? NOTHING;
  if (jobsError) unread.push({ of: "running", name: "Jobs", reason: `Which jobs the packs have, and which of them are on, is not known. The system says: ${bare(jobsError)}` });
  const packs = at(loadedAt);
  const sources = versionSources(s, [...states, ...packs].map((p) => p.dir));
  const { roots } = sources;
  unread.push(...sources.errors);
  // A checkout whose changes nobody could count is named: it is not the same as a clean one.
  const unchecked: { of: Concerns; name: string; uncommitted: number | null }[] = s ? [{ of: "core", name: "Dodd core", uncommitted: s.uncommitted }, ...s.packs.map(({ name, dir, uncommitted }) => ({ of: { dir }, name, uncommitted }))] : [];
  unread.push(...unchecked.filter((c) => c.uncommitted === null).map(({ of, name }) => ({ of, name, reason: "Its local changes are not known: `git status` failed or took more than 5 seconds. Run it in its folder, then retry." })));
  const unlisted: { of: Concerns; name: string }[] = s ? [...(s.tagsUnread ? [{ of: "core" as const, name: "Dodd core" }] : []), ...s.packs.filter((p) => p.tagsUnread).map(({ name, dir }) => ({ of: { dir }, name }))] : [];
  unread.push(...unlisted.map(({ of, name }) => ({ of, name: `the releases of ${name}`, reason: "Git could not list them, so whether a newer one is out is not known. To see why, run `git tag --merged refs/dodd/release-check/main` in its folder, or with origin/main where it has no such ref, then retry." })));
  if (s?.migrationsError) unread.push({ of: "list", name: "Migrations", reason: `Which migrations wait is not known. The system says: ${bare(s.migrationsError)}` });

  // The install status has what concerns an update; a file of a module or a job that is not right belongs here as much.
  const told: { module: string; message: string; file?: string; held?: boolean }[] = s?.packProblems ?? [];
  const problems = [...told, ...found.filter((p) => roots.some((r) => inside(r, p.file)) && !told.some((t) => t.message === p.message))]
    .filter((p) => !(sources.allHeld && /Pack identity cannot be checked/.test(p.message)))
    .map((p) => {
      const wrong = p.file && (p.held ? invalidInWords : fileProblemInWords)(p.message);
      return { module: p.module, file: p.file, message: wrong ? `${bare(p.file!)} can't be used. ${bare(wrong)} Correct the file, then retry.` : bare(p.message.replace(/\n\s*/g, " ")) };
    });

  const now = Date.now();
  const names = Object.fromEntries([...states, ...packs, ...(s?.packs ?? [])].flatMap(({ dir }) => {
    const { id, label } = identityOf(dir);
    return label === id ? [] : [[dir.toLowerCase(), label]];
  }));
  const ids = Object.fromEntries([...states, ...packs, ...(s?.packs ?? [])].map(({ dir }) => [dir.toLowerCase(), identityOf(dir).id]));
  // The newest run of the release check is part of a row's state, the same in the list, in an open row and on a pack's page.
  const check = { ...releaseCheckRun(now), checkedAt: s?.lastCheck?.checkedAt ?? null };
  const placed = placedRows(s, states, packs, facts, now, { names, ids, checkUnread: Boolean(sources.unread.check), contentsRead: loaded !== null, gitUnread: new Set(sources.gitUnread) })
    .map((p) => ({ ...p, row: afterCheck(p.row, check) }));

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
    /** By the pack's folder; null when they could not be read. */
    jobs: jobsError ? null : jobs,
    facts,
    /** By the module's name. */
    config,
    /** By the pack's folder. */
    cards,
    /** Why the pack of an id that has no row can be installed all the same; undefined when it is not. */
    hiding: (id: string): UnreadSource | undefined => sources.hiding.find(({ of }) => typeof of === "object" && path.basename(of.dir).toLowerCase() === id) ?? sources.hiding[0] ?? (statesRead ? undefined : unread.find((u) => u.name === "Pack states")),
  };
}

/** The row of an id, with the folder of its pack. One whose manifest can't be read has another id than usual: its folder's name leads to it. */
export const placeOf = (placed: PlacedRow[], id: string): PlacedRow | undefined => placed.find((p) => p.row.id === id) ?? placed.find((p) => p.row.repo === id);

function releaseCheckRun(now: number) {
  try {
    const run = lastRun(recentRunsFor("release-check", 10));
    const timeout = getJobsService().jobs.find((j) => j.name === "release-check")?.timeoutMin ?? 3;
    return { run, running: stillRuns(run, timeout, now) };
  } catch {
    return { run: null, running: false }; // the run store is named where the jobs are
  }
}

/** The attempts to update. Their receipts can fail to be read one by one, which is said once. `known`: the files of the last runs can be read. */
function readHistory(unread: UnreadSource[], known: boolean) {
  try {
    const { rows, total, unread: lost } = loadUpdateHistory(HISTORY_ROWS);
    const why = lost.filter((u) => u.source !== "release-check").map((u) => u.reason); // the check has a line of its own
    if (why.length) unread.push({ of: "list", name: "the update history", reason: `${why.join(" ")}${total ? " The other attempts are there." : ""}` });
    // Nothing found, and something not read: that is not "no update has run".
    return { rows: total || (known && !why.length) ? rows : null, total };
  } catch (err) {
    unread.push({ of: "list", name: "the update history", reason: `Which updates ran is not known. The system says: ${bare(err instanceof Error ? err.message : String(err))}` });
    return { rows: null, total: 0 };
  }
}

export const loadVersionsPage = pageLoader("Versions", { rows: [], install: null, packsRead: false, checkedAt: null, checkUnread: false } as VersionsPage, async () => {
  const { s, now, states, placed, problems, unread, sources } = await readVersions();
  const rows = placed.map((p) => p.row);
  const waiting = waitingMigrations(s?.migrations ?? []);
  const history = s && readHistory(unread, !sources.unread.update && !sources.unread.cli);
  const never = !s?.lastCheck && !sources.unread.check;
  return {
    rows,
    install: s && {
      staging: s.staging,
      running: atWork(s.lastUpdate, now),
      alerts: installAlerts({ ...s, packProblems: problems }, states.filter((p) => p.state !== "active").map((p) => p.id)),
      migrations: waiting,
      migrated: s.migrationsError || sources.unread.migrations ? null : s.migrations.length - waiting.length,
      unreleased: never ? null : { rows: unreleasedRows(s.lastCheck), none: sources.unread.check ? "Not known, because the last release check could not be read." : UNRELEASED_NOT_LOOKED },
      history: { check: lastCheckLine(s.lastCheck, now, Boolean(sources.unread.check)), ...history!, details: attemptDetails(s, { dashboard: dashboardRow, terminal: terminalRow }) },
      // Without the settings, or with a folder missing, a pack that is installed looks as if it were gone: no advice to forget its "off".
      packNotes: sources.settingsRead ? s.packNotes.filter((n) => !n.stale || sources.packsKnown).map((n) => ({ pack: n.pack, ...noteInWords(n) })) : [],
    },
    packsRead: sources.packsKnown,
    checkedAt: s?.lastCheck?.checkedAt ?? null,
    checkUnread: Boolean(sources.unread.check),
    counts: { waiting: s ? rows.filter((r) => r.newer).length : null },
    // Without whom each one concerns, which can be a folder of this PC.
    partial: unread.map(({ name, reason }) => ({ name, reason })),
  };
});
