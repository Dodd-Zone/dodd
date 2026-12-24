// The loader of Providers: from which homes Dodd reads the sessions of each agent tool, and what it finds there. Full paths stay on this
// side: a row has a short name and a short folder, and a failure says nothing of the path that the system names in it.
// Pinned by scripts/providers-homes.selftest.ts.

import os from "node:os";
import { FURTHER_MAX, homeId, homeNames, shortFolder, type HomeRead, type HomeState, type ShownFrom, type SkipReason } from "@/lib/data/session-homes";
import { allAgentHomes, readHomeApart } from "@/lib/data/sessions";
import { makeLogger } from "@/lib/logger";
import { SESSION_AGENTS, type SessionAgentId } from "@/lib/session-agents";
import { pageLoader, type PageError, type PageView } from "./page-view";
import { counted } from "./words";

export interface ListedHome {
  id: string;
  agent: SessionAgentId;
  name: string;
  folder: string;
  /** "unused": a default home that is not there, at the tool's own place. The tool isn't used on this computer, which is no fault.
   *  "reading": it has not answered yet. */
  state: HomeState | "unused" | "reading";
  /** null: not known. */
  sessions: number | null;
  /** The last change of a session, in ms. */
  last: number | null;
  /** The oldest session, in ms. */
  first: number | null;
  /** The default home, where the tool itself keeps its sessions: not named or removed here. */
  primary: boolean;
  /** It can be named and removed: a further home, on a dashboard that may write the settings. */
  editable: boolean;
  /** Of the settings file as this was read, for a change. */
  revision: string | null;
}
/** One line of "Recently read": the sessions a home got on one day, or why that isn't known. */
export interface RecentRead {
  id: string;
  agent: SessionAgentId;
  name: string;
  /** "new": `count` sessions were made on one day, the last at `at`. "unreadable": the home can't be read. "undated": its files don't say when they were made. */
  kind: "new" | "unreadable" | "undated";
  count: number;
  /** In ms; 0 where there is no time. */
  at: number;
}
/** So many lines of new sessions, newest first. */
const RECENT_ROWS = 8;
export interface ProvidersPage {
  rows: ListedHome[];
  recent: RecentRead[];
  /** How many entries of the owner's lists are no home, by reason. */
  skipped: Partial<Record<SkipReason, number>>;
  /** The private file with the further homes can't be read. */
  settingsUnread: boolean;
  /** Homes can be added here. Not by a dashboard that reads only its workspace's own, and not while the file can't be read. */
  writable: boolean;
  /** This dashboard reads only its workspace's own homes. */
  scoped: boolean;
  revision: string | null;
  /** The next view, while a home has not answered. */
  later?: Promise<PageView<ProvidersPage>>;
}

export const loadProvidersPage = pageLoader("Homes", { rows: [], recent: [], skipped: {}, settingsUnread: false, writable: false, scoped: false, revision: null } as ProvidersPage, async () => {
  try {
    return await readProviders();
  } catch (err) {
    // The system's own words name a full path, so the log has only its code.
    makeLogger("providers").error("homes not read", { code: (err as NodeJS.ErrnoException)?.code ?? "none" });
    throw new Error("The folders of the agent tools can't be read. Retry, or start Dodd again.");
  }
});

/** So long the homes that are still being read hold up the rows of the others. */
const TOGETHER_MS = 500;

type Homes = ReturnType<typeof allAgentHomes>;
type Reads = ReadonlyMap<string, HomeRead>;

/** The homes of a list up to the limit, as Sessions counts them (usedHomes). One that has not answered may take a place. `full`: the
 *  places are taken for certain, so the others are past the limit. */
function withinLimit({ agent, homes: [primary, ...further] }: Homes["agents"][number], reads: Reads) {
  const homes = [primary!];
  let taken = 0;
  let unknown = 0;
  for (const dir of further) {
    if (taken + unknown >= FURTHER_MAX) break;
    homes.push(dir);
    const read = reads.get(`${agent} ${dir}`);
    if (!read) unknown++;
    else if (read.used) taken++;
  }
  return { homes, full: taken >= FURTHER_MAX };
}

/** Every home is read by a process of its own, with a time limit of its own; one past the limit of the list is not read. The view goes out with those that have answered; while one
 *  has not, its row says so and `later` is the next view. */
async function readProviders() {
  const homes = allAgentHomes();
  const reads = new Map<string, HomeRead>();
  const asked = new Set<string>();
  const ask = async (list: Homes["agents"][number]): Promise<void> => {
    await Promise.all(withinLimit(list, reads).homes.map(async (dir) => {
      const key = `${list.agent} ${dir}`;
      if (asked.has(key)) return;
      asked.add(key);
      reads.set(key, await readHomeApart(list.agent, dir, Boolean(homes.workspace)));
      await ask(list); // one that takes no place makes room for the next
    }));
  };
  let all = false;
  const done = Promise.all(homes.agents.map(ask)).then(() => { all = true; });
  const next = async (): Promise<Omit<PageView<ProvidersPage>, "counts" | "asOf">> => {
    await Promise.race([done, new Promise((go) => setTimeout(go, TOGETHER_MS))]);
    const later = !all ? next().then((view) => ({ ...view, counts: {}, asOf: new Date().toISOString() })) : undefined;
    return { ...viewOf(homes, reads), later };
  };
  return next();
}

const READING: Omit<HomeRead, "state" | "used"> & { state: "reading" } = { state: "reading", sessions: null, last: null, first: null, unread: 0, links: 0, untimed: 0, made: [], undated: 0 };

function viewOf({ agents, workspace, unread, revision }: Homes, reads: Reads) {
  const writable = !workspace && !unread;
  const from: ShownFrom = { home: os.homedir(), workspace };
  const rows: ListedHome[] = [];
  const made: RecentRead[] = [];
  const notKnown: RecentRead[] = [];
  const partial: PageError[] = [];
  const skipped: ProvidersPage["skipped"] = {};
  for (const list of agents) {
    const { agent, moved, skipped: here } = list;
    const readOf = (dir: string) => reads.get(`${agent} ${dir}`) ?? READING;
    const { homes, full } = withinLimit(list, reads);
    const past = list.homes.length - homes.length;
    if (full && past) skipped.overLimit = (skipped.overLimit ?? 0) + past;
    for (const [why, n] of Object.entries(here) as [SkipReason, number][]) skipped[why] = (skipped[why] ?? 0) + n;
    const names = ["Default", ...homeNames(homes.slice(1), from).map((auto, i) => list.given[i + 1] ?? auto)];
    for (const [i, dir] of homes.entries()) {
      const { state, sessions, last, first, unread: folders, links, untimed, made: days, undated } = readOf(dir);
      const name = names[i]!;
      const line = { agent, name };
      if (state === "unreadable") notKnown.push({ ...line, id: `${agent}-${i}`, kind: "unreadable", count: 0, at: 0 });
      if (undated) notKnown.push({ ...line, id: `${agent}-${i}-undated`, kind: "undated", count: undated, at: 0 });
      for (const [day, { at, count }] of days.entries()) made.push({ ...line, id: `${agent}-${i}-${day}`, kind: "new", count, at });
      rows.push({
        id: homeId(agent, dir, i === 0), agent, name, folder: shortFolder(dir, from), state: i === 0 && state === "missing" && !moved ? "unused" : state, sessions, last, first,
        primary: i === 0, editable: i > 0 && writable && agent !== "antigravity", revision,
      });
      const parts = [
        ...(folders ? [`${counted(folders, "folder")} in this home can't be read, so there may be more sessions, later and older ones.`] : []),
        ...(untimed ? [`The time of ${counted(untimed, "session")} can't be read, so the last session may be later than shown, and an older one may be missing.`] : []),
      ];
      // Nothing to allow for a link: it is left alone on purpose.
      const reason = [
        ...(parts.length ? [...parts, "Allow Dodd to read this home, then retry."] : []),
        ...(links ? [`${counted(links, "link")} in this home ${links === 1 ? "is" : "are"} not followed, so the sessions behind ${links === 1 ? "it" : "them"} are not read.`] : []),
      ].join(" ");
      if (reason) partial.push({ name: `${SESSION_AGENTS.find((a) => a.id === agent)!.label}, ${name}`, reason });
    }
  }
  // What isn't known comes first: it must not fall off the end of a long list.
  const recent = [...notKnown, ...made.sort((a, b) => b.at - a.at).slice(0, RECENT_ROWS)];
  return { rows, recent, skipped, settingsUnread: unread, writable, scoped: Boolean(workspace), revision, partial };
}

/** How many homes each tool will have, by the settings alone: the first load draws as many rows. */
export function expectedHomes(): Partial<Record<SessionAgentId, number>> {
  try {
    return Object.fromEntries(allAgentHomes().agents.map(({ agent, homes }) => [agent, homes.length]));
  } catch {
    return {}; // the loader says what is wrong
  }
}
