// The loader of System > Versions and updates: the core and every pack with its versions and state, what the panel of each shows, and
// what stands under the rows. Read from this PC only; the release check, a job, is what asks for new releases.
// Pinned by scripts/versions.selftest.ts.

import { loadWorkspaceConfig } from "@dodd/jobs";
import { ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadedPacks, type PackAboutData } from "@/lib/data/pack-about";
import { getInstallStatus, type InstallStatus } from "@/lib/data/install";
import { packStates, type PackStateRow } from "@/lib/pack-state";
import { unreleasedEmptyText, unreleasedRows } from "@/lib/unreleased";
import { historyRows, installAlerts, inWords, updateRuns, waitingMigrations, type Detail, type FoldRow, type PageAlert, type WaitingMigration } from "@/lib/version-history";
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
    /** What an update that runs now installs; null when none runs. */
    running: string[] | null;
    alerts: PageAlert[];
    migrations: WaitingMigration[];
    /** Migrations that are done; null when they could not be checked. */
    migrated: number | null;
    unreleased: FoldRow[];
    noneUnreleased: string;
    history: FoldRow[];
    /** What the shared list or the manifests say of a pack without a fault: it is not on this PC, or a page of it is off. */
    packNotes: { pack: string; message: string }[];
  } | null;
  /** False: the workspace's settings, which name the packs, could not be read. */
  packsRead: boolean;
  checkedAt: string | null;
}

/** An error message without the folders of this PC, which are in the text of every failed command. */
const bare = (text: string) => [[STATE_ROOT, "the state folder"], [WORKSPACE_ROOT, "the workspace"], [ROOT, "the core"]].reduce((t, [dir, name]) => t.replaceAll(dir!, name!).replaceAll(dir!.replaceAll("\\", "/"), name!), text).split("\n")[0]!;

/** The facts of the core's own panel. */
function coreFacts(s: InstallStatus): Detail[] {
  const changed = s.uncommitted ? `, ${s.uncommitted} local change${s.uncommitted === 1 ? "" : "s"}` : "";
  return [
    { label: "Installed", value: s.version ?? "Not known" },
    { label: "Release", value: s.staging ? "The development copy" : s.atTag ? `At v${s.atTag}${changed || ", no local changes"}` : `Not at a release tag${changed}` },
    ...(s.layout === "versions" ? [] : [{ label: "Branch", value: `${s.branch ?? "None"}${s.behind == null ? ", no origin/main: releases arrive as bundles" : s.behind ? `, ${s.behind} commit${s.behind === 1 ? "" : "s"} behind origin/main` : ""}` }]),
    { label: "Instance", value: s.instance?.name ? `${s.instance.name}${s.instance.kind ? ` (${s.instance.kind})` : ""}` : null },
  ];
}

export const loadVersionsPage = pageLoader("Versions", { rows: [], about: {}, core: [], install: null, packsRead: false, checkedAt: null } as VersionsPage, async () => {
  const partial: PageError[] = [];
  const read = async <T,>(name: string, use: string, work: () => T | Promise<T>, blank: T): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      partial.push({ name, reason: `${use} The system says: ${bare(err instanceof Error ? err.message : String(err))}` });
      return blank;
    }
  };
  const s = await read<InstallStatus | null>("Installed versions", "Versions, migrations and the update history are missing. Run node ops/scripts/doctor.mjs --ws <workspace> in the core for the full check.", getInstallStatus, null);
  const states = await read<PackStateRow[]>("Pack states", "Which packs are on is not known, so none can be switched here. Check .dodd/machine.yaml, then retry.", () => packStates(ROOT, WORKSPACE_ROOT), []);
  const { packs, about, facts } = await read("Pack contents", "Pages and jobs of the packs are missing.", loadedPacks, { packs: [], about: () => ({}), facts: {} });
  if (partial.length === 3) throw new Error(partial[0]!.reason);
  // Settings that are not valid name no pack, and that must not look like "no pack is installed".
  const settings = loadWorkspaceConfig(WORKSPACE_ROOT).error;
  if (settings) partial.push({ name: "dodd.config.yaml", reason: `The settings of this workspace are not valid, so its packs are not loaded. Correct the file, then retry. The system says: ${bare(settings.replace(/\n\s*/g, " "))}` });
  if (s?.migrationsError) partial.push({ name: "Migrations", reason: `Which migrations wait is not known. The system says: ${bare(s.migrationsError)}` });

  const now = Date.now();
  const rows = versionRows(s, states, packs, facts, now);
  const loaded = about(s?.packs ?? []);
  const waiting = waitingMigrations(s?.migrations ?? []);
  return {
    rows,
    about: Object.fromEntries(rows.filter((r) => r.id !== CORE_ID).map((r): [string, PackAboutData] => {
      const row = states.find((p) => p.id === r.id);
      return [r.id, loaded[r.id] ?? (row ? { kind: "unavailable", row } : { kind: "missing", id: r.id })];
    })),
    core: s ? coreFacts(s) : [],
    install: s && {
      staging: s.staging,
      running: updateRuns(s.lastUpdate, now) ? (s.lastUpdate!.what ?? []).map(inWords) : null,
      alerts: installAlerts(s, states.filter((p) => p.state !== "active").map((p) => p.id)),
      migrations: waiting,
      migrated: s.migrationsError ? null : s.migrations.length - waiting.length,
      unreleased: unreleasedRows(s.lastCheck),
      noneUnreleased: unreleasedEmptyText(s.lastCheck),
      history: historyRows(s, now),
      packNotes: s.packNotes,
    },
    packsRead: !settings,
    checkedAt: s?.lastCheck?.checkedAt ?? null,
    counts: { waiting: s ? rows.filter((r) => r.newer).length : null },
    partial,
  };
});
