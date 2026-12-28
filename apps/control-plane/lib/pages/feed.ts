// The loader of the Feed: the rows of lib/data/feed.ts for what the address asks, each as one sentence with the address of its record.
// Which records are still there is looked up here, because the feed's data links a deleted one too.
// Pinned by scripts/feed-page.selftest.ts and e2e/specs/33-feed.spec.mjs.

import fs from "node:fs";
import path from "node:path";
import { getDecision, loadTaskSettings, splitFrontmatter, type FeedRow, type FeedType, type FeedWho } from "@dodd/tasks";
import { CONTENT_ROOT, ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { loadFeed, type FeedQuery } from "@/lib/data/feed";
import { identityOf, listPacks } from "@/lib/data/packs";
import { sessionAgentOf } from "@/lib/data/sessions";
import { getJobsService } from "@/lib/jobs";
import { packStates } from "@/lib/pack-state";
import { directChild, inboxItemName } from "@/lib/safe-slug";
import { NONE } from "@/lib/filter-params";
import { MOST, readFeedAddress, sentence, SENTENCES, wordsOf, type Part } from "./feed-words";
import { pageLoader } from "./page-view";
import { streamAnchor } from "@/lib/roadmap-view";
import { repoName } from "../../../../ops/scripts/lib/versions.mjs";

export interface FeedEvent {
  id: string;
  at: string;
  type: FeedType;
  say: Part[];
  who: FeedWho | null;
  /** Its name, where `who` is not known. */
  by: string | null;
  href: string | null;
}
export interface FeedPage {
  rows: FeedEvent[];
  /** The keys the Project filter offers. */
  projects: string[];
  /** The values of the address these rows were read for, as JSON. */
  read: string;
  /** There are older rows than these. */
  more: boolean;
  /** For an empty "Who: Me": when Dodd began to record who did something. */
  recordedSince?: string;
}

/** Where the record of a row is, looked up in its own store; null when it is gone. A look that is refused throws. */
function recordsOf() {
  /** Only "not there" is an empty answer. */
  const orNone = <T>(read: () => T): T | null => {
    try {
      return read();
    } catch (err) {
      if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return null;
      throw err;
    }
  };
  const isIn = (folder: string, name: string, file = "") => {
    const at = directChild(folder, name);
    return Boolean(at && orNone(() => fs.statSync(path.join(at, file))));
  };
  const once = <T>(read: () => T) => {
    let value: { is: T } | undefined;
    return () => (value ??= { is: read() }).is;
  };
  const tasks = once(() => new Set(orNone(() => fs.readdirSync(path.join(CONTENT_ROOT, "tasks")))?.map((f) => /^(T-\d{4,})(?:-.*)?\.md$/.exec(f)?.[1])));
  const inbox = path.join(CONTENT_ROOT, "inbox");
  const isNote = (ref: string) => {
    const file = inboxItemName(ref);
    return Boolean(file && orNone(() => fs.statSync(path.join(inbox, file))));
  };

  /** A note that has left the Inbox, in the list it is in now. The Inbox finds it by its file, also where a later note has its name. */
  const left = (ref: string): string | null => {
    const text = /^inbox\/triaged\/[\d-]+\/[^/\\]+\.md$/.test(ref) ? orNone(() => fs.readFileSync(path.join(CONTENT_ROOT, ref), "utf8")) : null;
    if (text === null) return null;
    const { became, filed_as } = splitFrontmatter(text).data;
    const status = filed_as || (Array.isArray(became) && became.some((id) => typeof id === "string")) ? "processed" : "archived";
    return `/inbox?status=${status}&note=${encodeURIComponent(ref)}`;
  };

  return (row: FeedRow): string | null => {
    const { event, ref, href } = row;
    const known = Object.hasOwn(SENTENCES, event);
    const id = encodeURIComponent(ref ?? "");
    if (event === "tasks.settings" || event === "release.installed" || event === "jobs.paused" || event === "jobs.resumed") return href;
    if (!ref) return null;
    switch (event.slice(0, event.indexOf("."))) {
      case "task": return tasks().has(ref) ? `/tasks?task=${id}` : null;
      case "mission": return isIn(path.join(CONTENT_ROOT, "missions"), ref, "README.md") ? `/missions/${id}` : null;
      case "roadmap": {
        const [slug = "", stream] = ref.split("#");
        return isIn(path.join(CONTENT_ROOT, "roadmaps"), slug) ? `/roadmaps/${encodeURIComponent(slug)}${stream ? `#${streamAnchor(stream)}` : ""}` : null;
      }
      case "inbox":
        // The data gives a ref only while the note of that name is the row's own. Its address is no sign: a note that left the Inbox has none.
        if (event === "inbox.deleted") return null;
        if (ref.startsWith("inbox/triaged/")) return left(ref);
        return isNote(ref) ? `/inbox?note=${id}` : null;
      case "session": {
        // The data knows a start without a transcript: it leads to the session's log, or nowhere.
        if (href?.startsWith("/library?item=")) return href;
        const agent = event !== "session.started" ? sessionAgentOf(ref) : /[?&]session=([\w-]+):/.exec(href ?? "")?.[1];
        // Antigravity's are not on the Sessions page.
        const where = agent === "claude" ? "claude-code" : agent === "codex" ? agent : null;
        return where && `/sessions?session=${where}:${id}`;
      }
      case "decision": {
        if (!isIn(path.join(STATE_ROOT, "decisions"), `${ref}.json`)) return null;
        const d = getDecision(STATE_ROOT, ref);
        if (!d) throw new Error("A question can't be read.");
        // "/" leads a question that waits to its page (lib/old-addresses.ts).
        return d.withdrawn || d.answer ? `/review?tab=history&item=${encodeURIComponent(`question:${ref}`)}` : `/?question=${id}`;
      }
      case "round": return isIn(path.join(STATE_ROOT, "decisions"), `${ref}.json`) ? `/review/round/${id}` : null; // its page says when it can't be read
      case "feedback": return known && isIn(path.join(STATE_ROOT, "feedback"), ref, "report.json") ? `/review?tab=history&item=${encodeURIComponent(`feedback:${ref}`)}` : null;
      case "review": return known ? `/review?tab=history&item=${id}` : null;
      case "job": return getJobsService().jobs.some((j) => j.name === ref) ? (known && /[?&]run=/.test(href ?? "") ? href : `/system?job=${id}`) : null;
      default: return null;
    }
  };
}

/** The time of the first line of the log that says how it came in; before it, nobody could be named. */
function recordedSince(): string | undefined {
  const dir = path.join(STATE_ROOT, "activity");
  for (const file of fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort()) {
    for (const line of fs.readFileSync(path.join(dir, file), "utf8").split("\n")) {
      if (!line.includes('"via":"')) continue;
      const at = /"at":"([^"]+)"/.exec(line)?.[1];
      if (at && Number.isFinite(Date.parse(at))) return at;
    }
  }
}

/** A record is on this dashboard: nothing that a line of the log brings along can lead elsewhere. */
const isLocal = (href: string) => /^\/(?![/\\\s])/.test(href);

const attempt = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};
/** What the packs call themselves, by their name in the updater's files. Where they can't be read, that name stands for them; the page Versions says what is wrong. */
function packNames(): Record<string, string> {
  // The first has those that are off, too, the second those without a contract.
  const dirs = [() => packStates(ROOT, WORKSPACE_ROOT), listPacks].flatMap((read) => (attempt<{ dir: string }[]>(read) ?? []).map(({ dir }) => dir));
  return Object.fromEntries(dirs.flatMap((dir) => attempt(() => [[repoName(dir), identityOf(dir).label]]) ?? []));
}
/** What a row's event is about, as the feed's data names its source, for a look that was refused. */
const STORES: Record<string, string> = { task: "tasks", mission: "missions", roadmap: "roadmaps", decision: "questions", round: "rounds of questions", feedback: "feedback", session: "sessions", job: "jobs" };

/** `address`: the query of the page. */
export const loadFeedPage = pageLoader("Events", { rows: [], projects: [], read: "", more: false } as FeedPage, async (address: string) => {
  // Loading the settings never throws: what is wrong with them, or with a project's file, stands beside the defaults. The projects of the
  // address then hold, so that a chosen one doesn't turn into all of them.
  const settings = loadTaskSettings(CONTENT_ROOT);
  const broken = [...(settings.error && settings.error !== settings.identityError ? ["settings"] : []), ...(settings.identityError ? ["projects"] : [])];
  const asked = broken.length ? (new URLSearchParams(address).get("project")?.split(",").filter((k) => k && k !== NONE) ?? []) : [];
  const projects = [...new Set([...settings.projects.map((p) => p.key), ...asked])].sort();
  const values = readFeedAddress(projects, address);
  let packs: Record<string, string> | undefined;
  // Only a release names packs.
  const packsFor = ({ event }: Pick<FeedRow, "event">) => (event === "release.installed" ? (packs ??= packNames()) : undefined);
  const { rows, next, unread } = await loadFeed({ ...values, since: values.since || null, limit: Math.min(MOST, Number(values.limit)) } as FeedQuery, (row) => wordsOf({ ...row, project: null }, packsFor(row)));
  const partial = new Map(unread.map(({ source, reason }) => [source, reason]));
  const name = (source: string, reason: string) => { if (!partial.has(source)) partial.set(source, reason); };
  for (const source of broken) name(source, "Not all of it can be read, so the Project filter may miss some.");
  const record = recordsOf();
  return {
    rows: rows.map((row): FeedEvent => {
      let href: string | null = null;
      try {
        const to = record(row);
        href = to && isLocal(to) ? to : null;
      } catch {
        const source = STORES[row.event.slice(0, row.event.indexOf("."))] ?? row.type;
        name(source, "It can't be read, so some rows don't lead to their record.");
      }
      return { id: row.id, at: row.at, type: row.type, say: sentence(row, packsFor(row)), who: row.who, by: row.whoLabel, href };
    }),
    projects,
    read: JSON.stringify(values),
    more: next !== null,
    ...(!rows.length && values.who.join() === "me" && !values.q ? { recordedSince: attempt(recordedSince) } : undefined),
    partial: [...partial].map(([source, reason]) => ({ name: source === "settings" ? "Task settings" : source[0]!.toUpperCase() + source.slice(1), reason })),
  };
});
