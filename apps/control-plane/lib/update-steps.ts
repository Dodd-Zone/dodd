// What the updater's records mean (ops/scripts/update.mjs): whether it still runs, and whether it updates or only restarts. The alert, the
// buttons and the history of System > Versions and updates ask here, so they never say two things. Pure, also for the browser.

/** The states of an attempt that is not over. The last one stays when the updater never finished. */
const STEPS: readonly string[] = ["preparing", "stopping", "upgrading", "starting", "rolling-back"];
/** Nothing records whether an updater still runs. A first install of the packages can take longer than ten minutes, and no step takes this
 *  long. A step further ahead of the clock than the second figure was written before the clock was set back: it says nothing. */
export const RUNS_MS = 30 * 60_000;
const AHEAD_MS = 5 * 60_000;

export const isStep = (state: string): boolean => STEPS.includes(state);
/** Whether the updater that wrote a step at `at` is taken to be still at work. */
export function stillRuns(at: string, now: number): boolean {
  const age = now - Date.parse(at);
  return age < RUNS_MS && age > -AHEAD_MS;
}

/** `either`: in its first second the updater's file does not say yet which of the two it is, and one that failed before it had a plan never does. */
export type AttemptKind = "update" | "restart" | "either";
/** The updater writes what an update installs; for a restart that is an empty list. */
export const kindOf = (what: unknown): AttemptKind => (Array.isArray(what) ? (what.length ? "update" : "restart") : "either");

const text = (v: unknown) => v === undefined || v === null || typeof v === "string";
const texts = (v: unknown) => v === undefined || v === null || (Array.isArray(v) && v.every((one) => typeof one === "string"));
const time = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));
type Fields = Record<string, unknown>;

/** Whether <state>/updates/status.json holds what the updater writes there: a value of another kind would end the page. */
export const isUpdateStatus = (v: Fields): boolean =>
  typeof v.state === "string" && time(v.at) && ["error", "log", "attempt", "startedAt", "upgradeState", "phase"].every((name) => text(v[name])) && texts(v.what) && texts(v.blockers) && texts(v.codex);

/** What "Clear message" leaves of the status, or null to remove it all. Under Codex's notice lies the record of a good update, which also
 *  says that an older failed upgrade is over: only the notice goes. */
export function clearedStatus(status: Fields): Fields | null {
  const { codex, ...rest } = status;
  return status.state === "updated" && Array.isArray(codex) && codex.length ? rest : null;
}

const isChange = (c: Fields | null) => typeof c?.sha === "string" && typeof c.title === "string";
const isWaiting = (u: Fields | null | undefined) => u == null || (typeof u.branch === "string" && typeof u.tip === "string" && typeof u.count === "number" && Array.isArray(u.changes) && u.changes.every(isChange) && ["base", "prepared", "url"].every((name) => text(u[name])));
/** The same of <state>/cache/updates/release-check.json. */
export const isReleaseCheck = (v: Fields): boolean =>
  time(v.checkedAt) && Array.isArray(v.repos) && v.repos.every((r: Fields | null) => typeof r?.name === "string" && ["latest", "fetchError", "unreleasedError"].every((name) => text(r[name])) && isWaiting(r.unreleased as Fields));
