// What System > Versions and updates says under its rows and above them: the update history, the migrations that wait, and the
// alerts. Plain data from the install status (lib/data/install.ts). Pure; pinned by scripts/versions.selftest.ts.

import type { AlertSource } from "@dodd/ui";
import type { InstallStatus, MigrationRow, UpdateStatus } from "@/lib/data/install";
import { plainProblem } from "./format/plain-problem";
import type { UpdateHistoryRow, UpdateOutcome } from "./update-history";
import { isStep, kindOf, stillRuns, type AttemptKind } from "./update-steps";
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
/** A line that opens to all that is known of it. */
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
  /** Commands to choose from, each with what it is for. */
  commands?: { name: string; code: string }[];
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

/** What the updater does at the moment. */
export interface AtWork {
  kind: AttemptKind;
  /** What an update installs: "core 0.63.0 -> 0.64.0". */
  what: string[];
}
type Status = Pick<UpdateStatus, "state" | "at" | "what">;
/** Null: nothing is at work. That is also so where the status is gone, because somebody cleared the message of the run that ended. */
export const atWork = (last: Status | null, now: number): AtWork | null => (last && isStep(last.state) && stillRuns(last.at, now) ? { kind: kindOf(last.what), what: Array.isArray(last.what) ? last.what : [] } : null);

/** A name of the updater's files as words: what the pack calls itself, else the name of its repository without "dodd-pack-". */
export const called = (name: string, names: Record<string, string> = {}) =>
  names[name] ?? (name === "core" ? "Dodd core" : name.replace(/^dodd-pack-([a-z])(.*)$/, (_, first: string, rest: string) => first.toUpperCase() + rest.replaceAll("-", " ")));

/** `names`: what the packs call themselves, by their name in the updater's files. */
export function workInWords({ kind, what }: AtWork, names: Record<string, string> = {}): string {
  if (kind === "restart") return "The dashboard is restarting. This page loads again when it is back.";
  if (kind === "either") return "An update or a restart has just started. This page loads again when the dashboard is back.";
  const list = what.map((w) => inWords(w).replace(/^\S+/, (repo) => called(repo, names))).join(", ");
  return `An update is running${list ? `: ${list}` : ""}. The dashboard restarts, and this page loads again when it is back.`;
}

const OUTCOME: Record<UpdateOutcome, VersionState> = {
  updated: { kind: "done", label: "Done" },
  restarted: { kind: "done", label: "Done" },
  "rolled-back": { kind: "failed", label: "Failed, rolled back" },
  "rollback-incomplete": { kind: "failed", label: "Failed, partly rolled back" },
  failed: { kind: "failed", label: "Failed" },
  blocked: { kind: "blocked", label: "Blocked" },
  running: { kind: "running", label: "Running" },
  stopped: { kind: "attention", label: "Did not finish" },
  unknown: { kind: "unknown", label: "Not known" },
};
const BY: Record<UpdateHistoryRow["by"], string> = { dashboard: "From the dashboard", terminal: "From the terminal" };

/** A line of the update history. */
export interface HistoryLine {
  title: string;
  at?: string | null;
  note?: string;
  /** Null: there is nothing to say of it. */
  state: VersionState | null;
}
/** An attempt: what changed, by the names that the list has. */
export function attemptInWords({ at, by, kind, outcome, what, reason }: UpdateHistoryRow, names: Record<string, string> = {}): HistoryLine {
  const changes = what.map(({ name, from, to }) => [called(name, names), to ? (from ? `${from} to ${to}` : to) : ""].filter(Boolean).join(" ")).join(", ");
  return { title: kind === "restart" ? "Restart of the dashboard" : kind === "either" ? "Update or restart" : changes || "Update, no version recorded", at, note: [BY[by], reason].filter(Boolean).join(" · "), state: OUTCOME[outcome] };
}

/** Everything that the files of the last run of each kind hold, by the row it belongs to. A command-line upgrade that an update ran is a part of that one. */
export function attemptDetails({ lastUpdate: last, lastCliUpgrade: cli, lastUpdateSuperseded, lastCliUpgradeSuperseded }: InstallStatus, rowOf: { dashboard: (status: { attempt?: string; startedAt?: string; at?: string }) => string; terminal: (log: string) => string }): Record<string, Detail[]> {
  const repo = (r: { name: string; version: string | null; revision: string | null; dir: string }) => `${r.name} ${r.version ?? "?"}${r.revision ? `, commit ${r.revision.slice(0, 9)}` : ""} (${r.dir})`;
  const out: Record<string, Detail[]> = {};
  if (last) {
    out[rowOf.dashboard(last)] = [
      { label: "Command-line upgrade", value: last.upgradeState && last.upgradeState !== last.state ? (OUTCOME[last.upgradeState as UpdateOutcome]?.label ?? last.upgradeState) : null },
      { label: "Error", value: last.error },
      ...(last.blockers?.length ? [{ label: "Blocked by", list: last.blockers }] : []),
      { label: "Started", at: last.startedAt },
      { label: "Last change", at: last.at },
      { label: "Attempt", value: last.attempt, copy: true },
      { label: "Log", value: last.log, copy: true },
      { label: "Since then", value: lastUpdateSuperseded ? "A later command-line upgrade put the installed versions in place. This attempt is history." : null },
    ];
  }
  if (cli) {
    const versions = [{ label: "Before", list: cli.before.map(repo) }, { label: "After", list: cli.after.map(repo) }];
    if (cli.parentAttempt) {
      const id = rowOf.dashboard({ attempt: cli.parentAttempt });
      out[id] = [...(out[id] ?? []), ...versions, { label: "Upgrade error", value: cli.error }, { label: "Upgrade log", value: cli.log, copy: true }];
    }
    out[rowOf.terminal(cli.log)] = [
      { label: "Part of attempt", value: cli.parentAttempt, copy: true },
      ...versions,
      { label: "Error", value: cli.error },
      { label: "Started", at: cli.startedAt },
      { label: "Finished", at: cli.at },
      { label: "Log", value: cli.log, copy: true },
      { label: "Since then", value: lastCliUpgradeSuperseded ? "A later one-click update finished." : null },
    ];
  }
  return out;
}

/** The last release check, with what it found. `unread`: there was one, and its file can't be read. */
export function lastCheckLine(check: InstallStatus["lastCheck"], now: number, unread = false): HistoryLine & { fields: Detail[] } {
  if (unread) return { title: "Last release check", state: { kind: "unknown", label: "Could not be read" }, fields: [] };
  if (!check) return { title: "No release check yet", state: null, fields: [] };
  const failed = check.repos.filter((r) => r.fetchError).length;
  return {
    title: "Last release check",
    at: check.checkedAt,
    state: failed
      ? { kind: "attention", label: failed === check.repos.length ? "Failed" : "Partly failed" }
      : now - Date.parse(check.checkedAt) > CHECK_STALE_MS ? { kind: "attention", label: "Old" } : { kind: "done", label: "Done" },
    fields: [
      { label: "Checked", at: check.checkedAt },
      { label: "Found", list: check.repos.map((r) => `${r.name}: ${r.fetchError ? `could not be reached: ${r.fetchError}` : r.latest ? `newest release ${r.latest}` : "no release yet"}`) },
    ],
  };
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

/** What the check of the packs says that is no fault, in a sentence; `detail` has its files, or the check's own words where they say more. */
export function noteInWords({ pack, message, stale }: InstallStatus["packNotes"][number]): { text: string; detail?: string } {
  if (stale) return { text: "It is not installed on this computer, which still remembers that it was turned off.", detail: `To forget that, delete packOverrides.${pack} from .dodd/machine.yaml.` };
  const { lead, detail } = plainProblem(message, /is not installed here/.test(message) ? "It is not installed on this computer." : "The pack has a note.");
  return { text: lead, detail };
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
  const kind = kindOf(last.what); // it writes no `what` while it has no plan yet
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
  const run = last && kindOf(last.what) === "restart" ? "restart" : "update";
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
      text: "The last update failed. The version from before is back, but files that changed since the update began were left alone. Decide if you restore or keep them, then run the command for it in the folder of the core.",
      sources: last.error ? [{ name: "Update", reason: last.error }] : undefined,
      commands: [{ name: "After you restored them", code: RECOVER }, { name: "To keep them as they are", code: `${RECOVER} --keep-changes` }],
    });
  } else if (last && OUTCOME[last.state as UpdateOutcome]?.kind === "failed") {
    out.push(failedAlert(last));
  }
  if (last?.state === "updated" && last.codex?.length) {
    out.push({ key: "codex", tone: "warning", clear: true, text: "Codex's settings no longer fit this version of Dodd. Details says what to change.", sources: last.codex.map((reason) => ({ name: "Codex", reason })) });
  }
  // What update.mjs wrote down from lib/core-rules-said.mjs, as `dodd update` prints it.
  const rules = last?.state === "updated" ? (last as { rules?: string[] }).rules : undefined;
  if (rules?.length) out.push({ key: "rules", tone: "info", clear: true, text: rules.join(" ") });
  if (s.lastCliUpgrade?.state === "failed" && !s.lastCliUpgradeSuperseded) {
    const { end, sources } = whyFailed(s.lastCliUpgrade.error, "Upgrade");
    out.push({ key: "command-line", tone: "error", text: `The last command-line upgrade failed${end} The log is under Update history.`, sources });
  }
  const unreachable = s.lastCheck?.repos.filter((r) => r.fetchError) ?? [];
  if (unreachable.length) out.push({ key: "check", tone: "warning", text: "The last release check could not reach every release. The versions below may be older than what is out.", sources: unreachable.map((r) => ({ name: r.name, reason: r.fetchError })) });
  if (problems.length) out.push({ key: "packs", tone: "warning", text: problems.length < 3 ? problems.map(problemInWords).join(" ") : `${problems.length} parts of packs are not loaded.`, sources: problems.map((p) => ({ name: p.module, reason: p.message })) });
  return out;
}
