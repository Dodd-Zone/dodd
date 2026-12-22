// What System > Versions and updates says under its rows and above them: the update history, the migrations that wait, and the
// alerts. Plain data from the install status (lib/data/install.ts). Pure; pinned by scripts/versions.selftest.ts.

import type { AlertSource } from "@dodd/ui";
import type { InstallStatus, MigrationRow } from "@/lib/data/install";
import type { VersionState } from "./version-rows";
import { CHECK_STALE_MS } from "./version-tone";

export interface Detail {
  label: string;
  value?: string | null;
  /** Several values, one a line. */
  list?: string[];
  /** A moment, shown in the owner's time zone. */
  at?: string | null;
  /** A path, an address or an id: it gets a copy button. */
  copy?: boolean;
}
/** A line that opens to everything that its status file holds. */
export interface FoldRow {
  key: string;
  title: string;
  state: VersionState;
  at?: string | null;
  fields: Detail[];
}
export interface PageAlert {
  key: string;
  tone: "info" | "warning" | "error";
  text: string;
  sources?: AlertSource[];
  /** What can be done about it here. */
  retry?: "restart";
  clear?: boolean;
}
export interface WaitingMigration {
  id: string;
  state: VersionState;
  detail: string;
  command: string | null;
}

/** "core 0.63.0 -> 0.64.0", as the updater writes it, in words. */
export const inWords = (what: string) => what.replaceAll(" -> ", " to ");

/** An update that was at work this recently is still at work; an older one stopped on the way. */
const AT_WORK_MS = 10 * 60_000;
export const BUSY_STATES: readonly string[] = ["preparing", "starting", "stopping", "upgrading", "rolling-back"];
export const updateRuns = (last: InstallStatus["lastUpdate"], now: number): boolean => Boolean(last && BUSY_STATES.includes(last.state) && now - Date.parse(last.at) < AT_WORK_MS);

const UPDATE: Record<string, VersionState> = {
  updated: { kind: "done", label: "Done" },
  restarted: { kind: "done", label: "Restarted" },
  "up-to-date": { kind: "done", label: "Nothing to update" },
  "rolled-back": { kind: "failed", label: "Failed, rolled back" },
  failed: { kind: "failed", label: "Failed" },
  blocked: { kind: "blocked", label: "Blocked" },
  "rollback-incomplete": { kind: "failed", label: "Failed, partly rolled back" },
};
const COMMAND_LINE: Record<string, VersionState> = { updated: { kind: "done", label: "Done" }, "up-to-date": { kind: "done", label: "Nothing to update" }, failed: { kind: "failed", label: "Failed" }, cancelled: { kind: "skipped", label: "Cancelled" } };

/** The last one-click update, the last command-line upgrade and the last release check. A later run that worked makes an earlier failure history. */
export function historyRows(s: InstallStatus, now: number): FoldRow[] {
  const rows: FoldRow[] = [];
  const { lastUpdate: last, lastCliUpgrade: cli, lastCheck: check } = s;
  const repo = (r: { name: string; version: string | null; revision: string | null; dir: string }) => `${r.name} ${r.version ?? "?"}${r.revision ? `, commit ${r.revision.slice(0, 9)}` : ""} (${r.dir})`;
  if (last) {
    const unfinished: VersionState = updateRuns(last, now) ? { kind: "running", label: "Running" } : { kind: "attention", label: "Did not finish" };
    rows.push({
      key: "update",
      title: "Last one-click update",
      // A state that this page does not know was written by a newer updater. It is shown as its own word, never dropped.
      state: UPDATE[last.state] ?? (BUSY_STATES.includes(last.state) ? unfinished : { kind: "unknown", label: last.state }),
      at: last.at,
      fields: [
        { label: "State", value: last.upgradeState && last.upgradeState !== last.state ? `${last.state} (the upgrade itself: ${last.upgradeState})` : last.state },
        { label: "Versions", list: (last.what ?? []).map(inWords) },
        { label: "Error", value: last.error },
        ...(last.blockers?.length ? [{ label: "Blocked by", list: last.blockers }] : []),
        { label: "Started", at: last.startedAt },
        { label: "Last change", at: last.at },
        { label: "Attempt", value: last.attempt, copy: true },
        { label: "Log", value: last.log, copy: true },
        { label: "Since then", value: s.lastUpdateSuperseded ? "A later command-line upgrade put the installed versions in place. This attempt is history." : null },
      ],
    });
  }
  if (cli) {
    rows.push({
      key: "command-line",
      title: "Last command-line upgrade",
      state: COMMAND_LINE[cli.state] ?? { kind: "unknown", label: cli.state },
      at: cli.at,
      fields: [
        { label: "State", value: cli.state },
        { label: "Run", value: cli.parentAttempt ? "Part of a one-click update, whose restart has a result of its own" : "On its own, from the command line" },
        { label: "Part of attempt", value: cli.parentAttempt, copy: true },
        { label: "Before", list: cli.before.map(repo) },
        { label: "After", list: cli.after.map(repo) },
        { label: "Error", value: cli.error },
        { label: "Started", at: cli.startedAt },
        { label: "Finished", at: cli.at },
        { label: "Log", value: cli.log, copy: true },
        { label: "Since then", value: s.lastCliUpgradeSuperseded ? "A later one-click update finished." : null },
      ],
    });
  }
  const failed = check?.repos.filter((r) => r.fetchError).length ?? 0;
  rows.push({
    key: "check",
    title: "Last release check",
    state: !check
      ? { kind: "unknown", label: "Not checked yet" }
      : failed
        ? { kind: "attention", label: failed === check.repos.length ? "Failed" : "Partly failed" }
        : now - Date.parse(check.checkedAt) > CHECK_STALE_MS ? { kind: "attention", label: "Old" } : { kind: "done", label: "Done" },
    at: check?.checkedAt,
    fields: check
      ? [
        { label: "Checked", at: check.checkedAt },
        { label: "Found", list: check.repos.map((r) => `${r.name}: ${r.current ?? "?"}${r.newer?.length ? `, ${r.latest} is out` : r.fetchError ? "" : ", up to date"}${r.atTag ? ` (at v${r.atTag})` : ""}${r.fetchError ? `, could not be reached: ${r.fetchError}` : ""}`) },
      ]
      : [],
  });
  return rows;
}

const MIGRATION: Record<Exclude<MigrationRow["state"], "done">, { state: VersionState; command: (id: string) => string | null }> = {
  pending: { state: { kind: "waiting", label: "Waiting" }, command: () => "node ops/scripts/migrate.mjs --apply" },
  consent: { state: { kind: "waiting", label: "Needs your yes" }, command: (id) => `node ops/scripts/migrate.mjs --apply ${id}` },
  manual: { state: { kind: "attention", label: "Needs a decision" }, command: () => null },
  skipped: { state: { kind: "skipped", label: "Skipped" }, command: (id) => `node ops/scripts/migrate.mjs --apply ${id}` },
  error: { state: { kind: "failed", label: "Could not check" }, command: () => null },
};

export const waitingMigrations = (rows: MigrationRow[]): WaitingMigration[] =>
  rows.flatMap((m) => {
    if (m.state === "done") return [];
    const { state, command } = MIGRATION[m.state];
    return [{ id: m.id, state, detail: m.detail, command: command(m.id) }];
  });

/** What is wrong with this install, above the rows. `told`: the packs whose own row says why they do not run. An update that waits or runs is not here: its alert has the page's own button. */
export function installAlerts(s: InstallStatus, told: string[] = []): PageAlert[] {
  const problems = s.packProblems.filter((p) => !told.includes(p.module));
  const out: PageAlert[] = [];
  const last = s.lastUpdateSuperseded || s.staging ? null : s.lastUpdate;
  if (last?.state === "blocked") {
    out.push({
      key: "blocked", tone: "warning", clear: true,
      text: `The last update was blocked, so nothing was stopped or changed. ${last.error ? `${last.error} ` : ""}Close what blocks it, then update again.`,
      sources: last.blockers?.map((b) => ({ name: b, reason: "uses the folders that the update replaces" })),
    });
  } else if (last && UPDATE[last.state]?.kind === "failed") {
    out.push({ key: "failed", tone: "error", clear: true, text: `The last update failed: ${last.error || UPDATE[last.state]!.label}`, retry: last.state === "failed" || last.upgradeState === "updated" ? "restart" : undefined });
  }
  if (s.lastCliUpgrade?.state === "failed" && !s.lastCliUpgradeSuperseded) out.push({ key: "command-line", tone: "error", text: `The last command-line upgrade failed: ${s.lastCliUpgrade.error || "its log has the output"}` });
  const unreachable = s.lastCheck?.repos.filter((r) => r.fetchError) ?? [];
  if (unreachable.length) out.push({ key: "check", tone: "warning", text: "The last release check could not reach every release. The versions below may be older than what is out.", sources: unreachable.map((r) => ({ name: r.name, reason: r.fetchError })) });
  if (problems.length) out.push({ key: "packs", tone: "warning", text: `${problems.length === 1 ? "A part of a pack is" : `${problems.length} parts of packs are`} not loaded`, sources: problems.map((p) => ({ name: p.module, reason: p.message })) });
  return out;
}
