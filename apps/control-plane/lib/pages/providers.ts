// The loader of Providers: from which homes Dodd reads the sessions of each agent tool, and what it finds there. Full paths stay on this
// side: a row has a short name and a short folder, and a failure says nothing of the path that the system names in it.
// Pinned by scripts/providers-homes.selftest.ts.

import os from "node:os";
import { homeNames, readHome, shortFolder, type HomeState, type ShownFrom, type SkipReason } from "@/lib/data/session-homes";
import { allAgentHomes } from "@/lib/data/sessions";
import { SESSION_AGENTS, type SessionAgentId } from "@/lib/session-agents";
import { pageLoader, type PageError } from "./page-view";
import { counted } from "./words";

export interface ListedHome {
  id: string;
  agent: SessionAgentId;
  name: string;
  folder: string;
  /** "unused": a default home that is not there. The tool isn't used on this computer, which is no fault. */
  state: HomeState | "unused";
  /** null: not known. */
  sessions: number | null;
  /** The last change of a session, in ms. */
  last: number | null;
}
export interface ProvidersPage {
  rows: ListedHome[];
  /** How many entries of the owner's lists are no home, by reason. */
  skipped: Partial<Record<SkipReason, number>>;
  /** The private file with the further homes can't be read. */
  settingsUnread: boolean;
}

export const loadProvidersPage = pageLoader("Homes", { rows: [], skipped: {}, settingsUnread: false } as ProvidersPage, async () => {
  try {
    return await readProviders();
  } catch (err) {
    // The system's own words name a full path.
    throw new Error(`The folders of the agent tools can't be read (${(err as NodeJS.ErrnoException)?.code ?? "unknown reason"}). Retry, or start Dodd again.`);
  }
});

async function readProviders() {
  const { agents, workspace, unread } = allAgentHomes();
  const from: ShownFrom = { home: os.homedir(), workspace };
  const rows: ListedHome[] = [];
  const partial: PageError[] = [];
  const skipped: ProvidersPage["skipped"] = {};
  for (const { agent, homes, skipped: here } of agents) {
    for (const [why, n] of Object.entries(here) as [SkipReason, number][]) skipped[why] = (skipped[why] ?? 0) + n;
    const names = ["Default", ...homeNames(homes.slice(1), from)];
    for (const [i, dir] of homes.entries()) {
      const { state, sessions, last, unread: folders } = await readHome(agent, dir);
      const name = names[i]!;
      rows.push({ id: `${agent}-${i}`, agent, name, folder: shortFolder(dir, from), state: i === 0 && state === "missing" ? "unused" : state, sessions, last });
      if (state === "readable" && folders) {
        partial.push({
          name: `${SESSION_AGENTS.find((a) => a.id === agent)!.label}, ${name}`,
          reason: `${counted(folders, "folder")} in this home can't be read, so there may be more sessions, and later ones. Allow Dodd to read ${folders === 1 ? "it" : "them"}, then retry.`,
        });
      }
    }
  }
  return { rows, skipped, settingsUnread: unread, partial };
}

/** How many homes each tool will have, without looking into one: the first load draws as many rows. */
export function expectedHomes(): Partial<Record<SessionAgentId, number>> {
  try {
    return Object.fromEntries(allAgentHomes().agents.map(({ agent, homes }) => [agent, homes.length]));
  } catch {
    return {}; // the loader says what is wrong
  }
}
