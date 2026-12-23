// What System > Versions and updates says under its rows and above them: the update history, the migrations that wait, and the
// alerts. Plain data from the install status (lib/data/install.ts). Pure; pinned by scripts/versions.selftest.ts.

import type { AlertSource } from "@dodd/ui";
import type { InstallStatus, MigrationRow, UpdateStatus } from "@/lib/data/install";
import { plainProblem } from "./format/plain-problem";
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

/** What the updater does at the moment. In its first second its file does not say yet whether it updates or only restarts: `either`. */
export interface AtWork {
  kind: "update" | "restart" | "either";
  /** What an update installs: "core 0.63.0 -> 0.64.0". */
  what: string[];
}
type Status = Pick<UpdateStatus, "state" | "at" | "what">;
/** An update that was at work this recently is still at work; an older one stopped on the way. */
const AT_WORK_MS = 10 * 60_000;
const BUSY_STATES: readonly string[] = ["preparing", "starting", "stopping", "upgrading", "rolling-back"];
/** The updater writes what an update installs; for a restart that is an empty list. */
const kindOf = (last: Pick<Status, "what">): AtWork["kind"] => (last.what ? (last.what.length ? "update" : "restart") : "either");
/** Null: nothing is at work. That is also so where the status is gone, because somebody cleared the message of the run that ended. */
export const atWork = (last: Status | null, now: number): AtWork | null => (last && BUSY_STATES.includes(last.state) && now - Date.parse(last.at) < AT_WORK_MS ? { kind: kindOf(last), what: last.what ?? [] } : null);

/** `names`: what the packs call themselves, by their name in the updater's files. */
export function workInWords({ kind, what }: AtWork, names: Record<string, string> = {}): string {
  if (kind === "restart") return "The dashboard is restarting. This page loads again when it is back.";
  if (kind === "either") return "An update or a restart has just started. This page loads again when the dashboard is back.";
  const list = what.map((w) => inWords(w).replace(/^\S+/, (repo) => names[repo] ?? (repo === "core" ? "Dodd core" : repo))).join(", ");
  return `An update is running${list ? `: ${list}` : ""}. The dashboard restarts, and this page loads again when it is back.`;
}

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

/** The last one-click update, the last command-line upgrade and the last release check. A later run that worked makes an earlier failure history.
 *  `unread`: why the file of one of them can't be read; it keeps its line. */
export function historyRows(s: InstallStatus, now: number, unread: { update?: string | null; cli?: string | null; check?: string | null } = {}): FoldRow[] {
  const lost = (key: string, title: string, reason: string): FoldRow => ({ key, title, state: { kind: "unknown", label: "Could not be read" }, fields: [{ label: "Reason", value: reason }] });
  const rows: FoldRow[] = [];
  const { lastUpdate: last, lastCliUpgrade: cli, lastCheck: check } = s;
  const repo = (r: { name: string; version: string | null; revision: string | null; dir: string }) => `${r.name} ${r.version ?? "?"}${r.revision ? `, commit ${r.revision.slice(0, 9)}` : ""} (${r.dir})`;
  if (last) {
    const work = atWork(last, now);
    const unfinished: VersionState = work ? { kind: "running", label: work.kind === "restart" ? "Restarting" : "Running" } : { kind: "attention", label: "Did not finish" };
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
  if (!last && unread.update) rows.push(lost("update", "Last one-click update", unread.update));
  if (!cli && unread.cli) rows.push(lost("command-line", "Last command-line upgrade", unread.cli));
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
  if (unread.check) return [...rows, lost("check", "Last release check", unread.check)];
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
        { label: "Found", list: check.repos.map((r) => `${r.name}: ${r.fetchError ? `could not be reached: ${r.fetchError}` : r.latest ? `newest release ${r.latest}` : "no release yet"}`) },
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

/** A part of a pack that is not loaded, in a sentence. The words of the check stay under Details. */
function problemInWords({ module, message }: InstallStatus["packProblems"][number]): string {
  const core = /^module '([^']+)' needs core (.+?), this core is ([^\s:]+)/.exec(message);
  return core ? `${core[1]} is not loaded: it needs core ${core[2]}, and this is ${core[3]}.` : plainProblem(message, `A part of a pack is not loaded: ${module}.`).lead;
}

/** What the check of the packs says that is no fault, in sentences; its own words follow where they say more. */
export function noteInWords({ pack, message, stale }: InstallStatus["packNotes"][number]): string[] {
  if (stale) return [`It is not installed on this PC, which still remembers that it was turned off. To forget that, delete packOverrides.${pack} from .dodd/machine.yaml.`];
  const { lead, detail } = plainProblem(message, /is not installed here/.test(message) ? "It is not installed on this PC." : "The pack has a note.");
  return detail ? [lead, detail] : [lead];
}

const RECOVER = "node ops/scripts/upgrade.mjs --recover --ws <workspace> --yes";
/** Why a run failed: as the end of the alert's sentence where it reads as one, and what the updater said beyond that for the fold. */
function whyFailed(error: string | null | undefined, name: string): { lead: string; end: string; sources?: AlertSource[] } {
  const { lead, detail } = plainProblem(error ?? "", "");
  return { lead, end: lead ? `: ${lead.replace(/\.$/, "")}.` : ".", sources: detail ? [{ name, reason: detail }] : undefined };
}

/** The alert of an update or a restart that failed. What helps depends on how far it got (ops/scripts/update.mjs), and a restart helps only
 *  where the dashboard did not start again. */
function failedAlert(last: UpdateStatus): PageAlert {
  const kind = kindOf(last); // it writes no `what` while it has no plan yet
  const { lead, end, sources } = whyFailed(last.error, kind === "restart" ? "Restart" : "Update");
  const again = kind === "either" ? "try again" : `${kind} again`;
  const untouched = kind === "either" || last.phase === "prepare";
  const restart = last.state === "failed" && (kind === "restart" || Boolean(last.upgradeState));
  const next = last.state === "rolled-back" ? "The version from before is back."
    : last.error?.includes("--recover") ? "It has to be finished first: the command is under Details."
      : restart ? (sources ? "Read the details, then retry the restart." : "Retry the restart.")
        : `${untouched ? "Nothing was stopped or changed. " : ""}${sources ? "Correct what the details say" : lead ? "Correct this" : "Find out why"}, then ${again}.`;
  return {
    key: "failed", tone: "error", clear: true, sources,
    text: `The last ${kind === "either" ? "update or restart" : kind} failed${end} ${next}${last.log ? " The log is under Update history." : ""}`,
    retry: restart && !last.error?.includes("--recover") ? "restart" : undefined,
  };
}

/** What is wrong with this install, above the rows. `told`: the packs whose own row says why they do not run. An update that waits or runs is not here: its alert has the page's own button. */
export function installAlerts(s: InstallStatus, told: string[] = []): PageAlert[] {
  const problems = s.packProblems.filter((p) => !told.includes(p.module));
  const out: PageAlert[] = [];
  const last = s.lastUpdateSuperseded || s.staging ? null : s.lastUpdate;
  const run = last && kindOf(last) === "restart" ? "restart" : "update";
  const why = whyFailed(last?.error, run === "restart" ? "Restart" : "Update");
  if (last?.state === "blocked") {
    out.push({
      key: "blocked", tone: "warning", clear: true,
      text: `The last ${run} was blocked, so nothing was stopped or changed. ${why.lead ? `${why.lead} ` : ""}Close what blocks it, then ${run} again.`,
      sources: [...(last.blockers ?? []).map((b) => ({ name: b, reason: "uses the folders that the update replaces" })), ...(why.sources ?? [])],
    });
  } else if (last?.state === "rollback-incomplete") {
    out.push({
      key: "failed", tone: "error", clear: true,
      text: "The last update failed. The version from before is back, but files that changed since the update began were left alone. Decide if you restore or keep them; the command for each is under Details.",
      sources: [
        ...(last.error ? [{ name: "Update", reason: last.error }] : []),
        { name: "After you restored them", reason: `run ${RECOVER} in the folder of the core` },
        { name: "To keep them as they are", reason: `run ${RECOVER} --keep-changes in the folder of the core` },
      ],
    });
  } else if (last && UPDATE[last.state]?.kind === "failed") {
    out.push(failedAlert(last));
  }
  if (s.lastCliUpgrade?.state === "failed" && !s.lastCliUpgradeSuperseded) {
    const { end, sources } = whyFailed(s.lastCliUpgrade.error, "Upgrade");
    out.push({ key: "command-line", tone: "error", text: `The last command-line upgrade failed${end} The log is under Update history.`, sources });
  }
  const unreachable = s.lastCheck?.repos.filter((r) => r.fetchError) ?? [];
  if (unreachable.length) out.push({ key: "check", tone: "warning", text: "The last release check could not reach every release. The versions below may be older than what is out.", sources: unreachable.map((r) => ({ name: r.name, reason: r.fetchError })) });
  if (problems.length) out.push({ key: "packs", tone: "warning", text: problems.length < 3 ? problems.map(problemInWords).join(" ") : `${problems.length} parts of packs are not loaded.`, sources: problems.map((p) => ({ name: p.module, reason: p.message })) });
  return out;
}
