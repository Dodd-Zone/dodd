// The rows of System > Versions and updates: the core, then every pack, each with its installed version, the newest release that a
// check found, and one state. It joins the release facts (lib/data/install.ts), the pack state (lib/pack-state.ts) and the loaded packs
// (lib/data/packs.ts) on the pack's folder. Pure; pinned by scripts/versions.selftest.ts.

import type { StatusName } from "@dodd/ui";
import type { InstallStatus, PackRelease } from "@/lib/data/install";
import type { PackInfo } from "@/lib/data/packs";
import type { PackStateRow } from "@/lib/pack-state";
import { versionFactsOf, versionHealth, type VersionFacts } from "@/lib/version-tone";
import { withoutContent } from "./format/invalid-file";
import { plainProblem } from "./format/plain-problem";
import { isPackOff } from "./pack-row";
import { counted } from "./pages/words";

export const CORE_ID = "core";
export const NOT_CHECKED = "Not checked yet";
export const CHECK_FAILED = "Check failed";
const NOT_KNOWN = "Not known";

export interface VersionState {
  kind: StatusName;
  label: string;
}
export interface VersionRow {
  /** "core", or the pack's id: the open record in the address. */
  id: string;
  /** What it calls itself; the id, when it has no name of its own. */
  name: string;
  /** Its name in the updater's answers and files, where it is a checkout of its own. */
  repo: string | null;
  installed: string | null;
  /** What a check found; never the installed version in its place. */
  newest: string | null;
  /** Why there is no newest release, unless the state says it already. */
  newestNote: string | null;
  /** A release that is newer than the installed one waits. */
  newer: boolean;
  /** The id that an update of this pack alone is asked for. Null: the row has no Update of its own. */
  only: string | null;
  state: VersionState;
  /** "Not known" for want of a release check that answers: none ran yet, the last one could not reach the repository, or it does not tell. */
  unchecked?: "never" | "old" | "unreached";
  /** A release check runs now; the state is what was known before it. */
  checking?: true;
  /** "Not known" because the last run of the release check failed or never finished. */
  lost?: true;
  /** Everything that keeps the state from being "Up to date", most serious first. */
  reasons: string[];
  /** "2 pages · 3 of 5 jobs on". */
  facts: string | null;
  /** The pack's switch; null for the core and for a pack that can't be switched here. */
  switch: { state: PackStateRow["state"]; blocked: string | null } | null;
}
export interface PackFacts {
  pages: number;
  /** Null: the jobs could not be read. */
  jobs: number | null;
  jobsOn: number;
  /** Jobs whose file is not right; they are not among `jobs`. */
  jobsUnread: number;
}

/** How a checkout stands against its release tag, in one wording in the list and in a pack's own facts. */
export const releaseTagText = (release: { atTag: string | null; headUnread?: boolean } | null): string => (!release ? "not a release" : release.headUnread ? "release tag not known" : "not at a release tag");
/** "3 of 5 jobs on", "0 of 1 on, 1 can't be read". `noun`: where no heading says it. */
export function jobsText({ jobs, jobsOn, jobsUnread }: Pick<PackFacts, "jobsOn" | "jobsUnread"> & { jobs: number }, noun = false): string {
  if (!jobs) return jobsUnread ? `${counted(jobsUnread, "job")} can't be read` : "";
  return `${jobsOn} of ${noun ? counted(jobs, "job") : jobs} on${jobsUnread ? `, ${jobsUnread} can't be read` : ""}`;
}

const sentence = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether release `a` is later than `b` ("0.61.0" and "0.60.2"); false when either is not x.y.z. */
function laterThan(a: string, b: string): boolean {
  const parts = (v: string) => v.replace(/^v/, "").split(".").map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

/** The one state of a checkout that runs, and every reason that it is not "Up to date". */
export function versionState(f: VersionFacts, now?: number): Pick<VersionRow, "state" | "reasons" | "unchecked"> {
  // The branch, the commits and the changes of a development checkout of the core are in its panel. What the release check says stays.
  const copy = f.name === CORE_ID && f.layout !== "versions" && !f.staging && !f.atTag && !f.headUnread;
  const { tone, reasons: found } = versionHealth(copy ? { ...f, staging: true } : f, now);
  const reasons = copy ? ["a development copy, not a release", ...found] : found;
  // That nothing was checked yet stands once, under the title of the page.
  const is = (kind: StatusName, label: string, said?: string) => ({ state: { kind, label }, reasons: reasons.filter((r) => r !== said && r !== "releases not checked yet").map(sentence) });
  if (tone === "danger") return is("failed", "Update failed");
  if (f.newerRelease) return is("waiting", "Update ready", `${f.newerRelease} is out`);
  if (f.tagsUnread) return is("unknown", NOT_KNOWN);
  if (!f.staging && !f.atTag) return f.headUnread ? is("unknown", NOT_KNOWN) : is("attention", "Not a release");
  if (!f.staging && (f.uncommitted || f.ahead || (f.branch !== undefined && (f.layout === "versions" ? f.branch : f.branch !== "main")))) return is("attention", "Changed here");
  if (!f.staging && f.uncommitted === null) return is("unknown", NOT_KNOWN);
  if (!f.check) return { ...is("unknown", NOT_KNOWN), unchecked: "never" };
  if (f.check.fetchError) return { ...is("unknown", NOT_KNOWN), unchecked: "unreached" };
  if (!f.check.found) return { ...is("unknown", NOT_KNOWN), unchecked: "old" };
  return reasons.length ? is("attention", "Check is old") : is("done", "Up to date");
}

/** A range of versions in words; one of another form stays as written. */
const rangeWords = (range: string) => range.replace(/^>=\s*([\d.]+)$/, "$1 or newer").replace(/^>=\s*([\d.]+)\s+<\s*([\d.]+)$/, "$1 or newer, below $2");

/** Why a pack does not run, in a sentence. The words of the check are in its panel. `unknown`: for words that we have no sentence for. */
export function whyStopped({ code, message }: PackStateRow["reasons"][number], unknown = "It can't be loaded. Its panel says why."): string {
  if (code === "overrides-unreadable") return "Which packs are on is not known, so none is loaded";
  if (code === "lock-invalid") return "The shared list of packs can't be read, so none is loaded";
  const core = /^core (\S+) is outside the tested range (.+)$/.exec(message);
  return core ? `It is made for core ${rangeWords(core[2]!)}, and this is ${core[1]}` : sentence(plainProblem(withoutContent(message), unknown).lead);
}

/** The state of a pack that does not run. */
function stopped(st: PackStateRow): Pick<VersionRow, "state" | "reasons"> {
  const reasons = isPackOff(st) ? [] : st.reasons.map((r) => whyStopped(r));
  const state: Record<Exclude<PackStateRow["state"], "active">, VersionState> = {
    disabled: { kind: "off", label: "Off" },
    incompatible: { kind: "failed", label: "Not compatible" },
    broken: { kind: "failed", label: "Unavailable" },
    legacy: { kind: "attention", label: "Held" },
  };
  return { state: state[st.state as keyof typeof state], reasons };
}

/** What the update's route takes as the id of one pack. The core is none: it moves with its packs. */
export const ONE_PACK = /^(?!core$)[a-z0-9][a-z0-9-]{0,63}$/;

const above = (dir: string, file: string) => file.toLowerCase().replaceAll("\\", "/").startsWith(`${dir.toLowerCase().replaceAll("\\", "/")}/`);

/** A row with the folder of its pack, null for the core. The folder stays on the server: the list doesn't send it. */
export interface PlacedRow {
  row: VersionRow;
  dir: string | null;
}

/**
 * `s` is null when the versions could not be read: the packs are listed all the same, with the version that they name themselves.
 * `names`: what a pack calls itself, by its folder in lower case. `checkUnread`: there was a release check, and its file can't be read.
 * `contentsRead`: `packs` are all that are loaded, so one that is on and not among them has nothing loaded.
 * `gitUnread`: the folders, in lower case, whose checkout git can't read. `facts`: by the pack's folder.
 */
export function placedRows(s: InstallStatus | null, states: PackStateRow[], packs: Pick<PackInfo, "id" | "dir" | "version">[] = [], facts: Record<string, PackFacts> = {}, now?: number, { names = {}, ids = {}, checkUnread = false, contentsRead = false, gitUnread }: { names?: Record<string, string>; ids?: Record<string, string>; checkUnread?: boolean; contentsRead?: boolean; gitUnread?: ReadonlySet<string> } = {}): PlacedRow[] {
  /** A newer release that the checkout's own tags show wins over an older check. */
  const found = (name: string) => s?.lastCheck?.repos.find((x) => same(x.name, name));
  /** The installed release is later than the newest one the check found: the check is from before it was installed. */
  const overtaken = (name: string, { version, atTag }: Pick<PackRelease, "version" | "atTag">) => {
    const r = found(name);
    return Boolean(version && atTag === version && r?.latest && !r.fetchError && laterThan(version, r.latest));
  };
  const newest = (name: string, of: Pick<PackRelease, "newerRelease" | "tagsUnread" | "version" | "atTag">): Pick<VersionRow, "newest" | "newestNote"> => {
    const { newerRelease: newer, tagsUnread } = of;
    if (tagsUnread) return { newest: null, newestNote: NOT_KNOWN };
    const r = found(name);
    if (newer && (!r?.latest || r.fetchError || laterThan(newer, r.latest))) return { newest: newer, newestNote: null };
    if (!r || r.fetchError) return { newest: null, newestNote: r ? CHECK_FAILED : NOT_CHECKED };
    // The installed release counts: an older one is not the newest.
    if (overtaken(name, of)) return { newest: of.version, newestNote: null };
    return { newest: r.latest ?? newer, newestNote: null };
  };
  /** The state of a checkout, with what the version facts alone can't tell. */
  const stateOf = (name: string, repo: "core" | PackRelease, of: Pick<PackRelease, "version" | "atTag" | "offMain" | "noMain">): Pick<VersionRow, "state" | "reasons" | "unchecked"> => {
    const here = versionState(versionFactsOf(s!, repo), now);
    if (of.noMain) {
      here.reasons = here.reasons.map((r) => (r === "Its release tag could not be read" ? "Origin's main was never fetched here, so its release tag can't be checked" : r));
      // A release check fetches that main.
      if (here.state.label === NOT_KNOWN) here.unchecked ??= s!.lastCheck ? "old" : "never";
    }
    if (of.offMain) here.reasons = [...here.reasons.filter((r) => r !== "Not at a release tag"), `v${of.offMain} is not on main, so it is no release`];
    if (overtaken(name, of) && (here.state.label === "Up to date" || here.state.label === "Check is old")) {
      // By the numbers, not the times: it is also so where this version was installed ahead of its release.
      return { state: { kind: "unknown", label: NOT_KNOWN }, reasons: [`The last release check found nothing as new as this: its newest was ${found(name)!.latest}`, ...here.reasons], unchecked: "old" };
    }
    const r = found(name);
    if (of.version && r?.latest && !r.fetchError && laterThan(r.latest, of.version) && (here.state.label === "Up to date" || here.state.label === "Check is old")) {
      return { state: { kind: "unknown", label: NOT_KNOWN }, reasons: [`The last release check found ${r.latest}, which is not among the tags here`, ...here.reasons], unchecked: "old" };
    }
    return here;
  };
  const rows: PlacedRow[] = [];
  const add = (dir: string | null, row: VersionRow) => {
    // Two folders can claim one name; each keeps a row and an address of its own.
    let id = row.id;
    for (let n = 2; rows.some((r) => r.row.id === id); n++) id = `${row.id}-${n}`;
    // The check's file is there and can't be read: that is not "never checked".
    if (checkUnread) {
      if (row.newestNote === NOT_CHECKED) row.newestNote = NOT_KNOWN;
      if (row.unchecked) row.unchecked = "old";
    }
    rows.push({ dir, row: { ...row, id, newestNote: row.newestNote === row.state.label ? null : row.newestNote } });
  };

  add(null, s
    ? { id: CORE_ID, name: "Dodd core", repo: null, only: null, installed: s.version, ...newest("dodd-core", s), newer: Boolean(s.newerRelease), ...stateOf("dodd-core", "core", s), facts: null, switch: null }
    : { id: CORE_ID, name: "Dodd core", repo: null, only: null, installed: null, newest: null, newestNote: null, newer: false, state: { kind: "unknown", label: "Could not be read" }, reasons: [], facts: null, switch: null });

  const dirs = new Map<string, string>([...(s?.packs ?? []), ...states, ...packs].map((p) => [p.dir.toLowerCase(), p.dir]));
  // The ids that packs are asked for by, one for each folder.
  const asked: string[] = [];
  for (const dir of dirs.values()) {
    const release: PackRelease | undefined = s?.packs.find((p) => same(p.dir, dir));
    const st = states.find((p) => same(p.dir, dir));
    const info = packs.find((p) => same(p.dir, dir));
    const id = st?.id ?? info?.id ?? release!.name;
    const has = info && facts[info.dir];
    const only = ids[dir.toLowerCase()] ?? id;
    asked.push(only);
    // A pack can lie inside a larger repository, which holds nothing of its own.
    const empty = contentsRead && !info && !packs.some((p) => above(dir, p.dir));
    const here = release && s
      // Without its own version nobody can say that no newer one is out.
      ? release.version ? stateOf(release.name, release, release) : { state: { kind: "unknown", label: "Not known" } as const, reasons: ["Its package.json does not say its version"] }
      : s && gitUnread?.has(dir.toLowerCase())
        ? { state: { kind: "unknown", label: NOT_KNOWN } as const, reasons: ["Git can't read its folder"] }
        : s
        ? { state: { kind: "unknown", label: "Not checked" } as const, reasons: ["Not a release, so there is no newer version to compare with"] }
        : { state: { kind: "unknown", label: "Could not be read" } as const, reasons: [] };
    add(dir, {
      id,
      name: names[dir.toLowerCase()] ?? id,
      repo: release?.name ?? null,
      only: release && ONE_PACK.test(only) ? only : null,
      installed: release?.version ?? st?.version ?? info?.version ?? null,
      ...(release ? newest(release.name, release) : { newest: null, newestNote: null }),
      newer: Boolean(release?.newerRelease),
      ...(st && st.state !== "active" ? stopped(st) : empty ? { ...here, reasons: ["What it holds is not loaded", ...here.reasons] } : here),
      facts: has ? [has.pages ? counted(has.pages, "page") : "", has.jobs === null ? "jobs not known" : jobsText({ ...has, jobs: has.jobs }, true)].filter(Boolean).join(" · ") || null : null,
      switch: st?.switchable ? { state: st.state, blocked: st.switchBlocked } : null,
    });
  }
  // Two folders with one id can't be told apart by an update, which refuses them.
  for (const { row } of rows) if (row.only && asked.filter((a) => a === row.only).length > 1) row.only = null;
  return rows;
}

/**
 * A row beside the newest run of the release check, which the page follows. While one runs, the state stays and says that it is being
 * checked. A run that failed, or never finished, and wrote no check of its own leaves no "Up to date" behind.
 */
export function afterCheck(row: VersionRow, { run, running, checkedAt }: { run: { status: string; startedAt: string } | null; running: boolean; checkedAt: string | null }): VersionRow {
  const compared = row.state.label === "Up to date" || row.state.label === "Check is old";
  if (!compared && !row.unchecked && !row.lost && row.state.label !== "Update ready") return row;
  if (running) return { ...row, checking: true };
  // "running" here: past its time limit.
  const lost = (run?.status === "failed" || run?.status === "running") && !(checkedAt && Date.parse(checkedAt) >= Date.parse(run.startedAt));
  if (!lost || row.lost || row.state.label === "Update ready") return row;
  const why = run!.status === "failed" ? "The last run of the release check failed" : "A release check started and never finished";
  return { ...row, state: { kind: "unknown", label: NOT_KNOWN }, reasons: [why, ...row.reasons], lost: true };
}

/** The rows alone, as the list has them. */
export const versionRows = (...given: Parameters<typeof placedRows>): VersionRow[] => placedRows(...given).map((r) => r.row);

/** "Dodd core 0.65.0", "worktrees 2.2.0": what an update would install. An update takes all of it at once. */
export const waitingUpdates = (rows: VersionRow[]): string[] => rows.filter((r) => r.newer).map((r) => `${r.name} ${r.newest ?? ""}`.trim());
