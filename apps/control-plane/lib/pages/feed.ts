// The loader of the Feed: the rows of lib/data/feed.ts for what the address asks, each as one sentence with the address of its record.
// Which records are still there is looked up here, because the feed's data links a deleted one too.
// Pinned by scripts/feed-page.selftest.ts and e2e/specs/33-feed.spec.mjs.

import fs from "node:fs";
import path from "node:path";
import { findTriaged, getDecision, loadTaskSettings, splitFrontmatter, type FeedRow, type FeedType, type FeedWho } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { loadFeed, type FeedQuery } from "@/lib/data/feed";
import { sessionAgentOf } from "@/lib/data/sessions";
import { getJobsService } from "@/lib/jobs";
import { directChild, inboxItemName } from "@/lib/safe-slug";
import { agentPath, sessionAgent } from "@/lib/session-agents";
import { NONE } from "@/lib/filter-params";
import { MOST, readFeedAddress, sentence, SENTENCES, type Part } from "./feed-words";
import { pageLoader } from "./page-view";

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
  const left = once(() => (orNone(() => fs.readdirSync(path.join(inbox, "triaged"))) ?? []).flatMap((month) => orNone(() => fs.readdirSync(path.join(inbox, "triaged", month))) ?? []));

  /** A note that became tasks, by the name it had: the Inbox shows what became of the last one of that name. One that was only archived it can't show yet. */
  const processed = (ref: string): string | null => {
    const text = /^inbox\/triaged\/[\d-]+\/[^/\\]+\.md$/.test(ref) ? orNone(() => fs.readFileSync(path.join(CONTENT_ROOT, ref), "utf8")) : null;
    if (text === null) return null;
    const { data } = splitFrontmatter(text);
    const from = typeof data.triaged_from === "string" ? data.triaged_from : `inbox/${path.basename(ref)}`;
    const name = from.replace(/^inbox\//, "").replace(/\.md$/, "");
    if (!Array.isArray(data.became) || !data.became.length || isNote(`inbox/${name}.md`)) return null;
    const alone = left().filter((f) => f.startsWith(name) && /^(-\d+)?\.md$/.test(f.slice(name.length))).length === 1;
    return alone || findTriaged(CONTENT_ROOT, from)?.archivedAs === ref ? `/inbox?status=processed&note=${encodeURIComponent(from)}` : null;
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
        // The anchor as the roadmap's page writes it.
        return isIn(path.join(CONTENT_ROOT, "roadmaps"), slug) ? `/roadmaps/${encodeURIComponent(slug)}${stream ? `#stream-${stream.replace(/[^a-zA-Z0-9_-]+/g, "-")}` : ""}` : null;
      }
      case "inbox":
        // Without an address the name belongs to a newer note by now, and of a deleted one nothing says that.
        if (!href || event === "inbox.deleted") return null;
        if (ref.startsWith("inbox/triaged/")) return processed(ref);
        return isNote(ref) ? `/inbox?note=${id}` : null;
      case "session": {
        // A row of the agents' own store has a transcript; a line of the log can name one that is gone.
        const ofLog = event !== "session.started" || row.title.startsWith(`Session ${ref.slice(0, 8)} started (`);
        const agent = ofLog ? sessionAgentOf(ref) : /[?&]session=(\w+):/.exec(href ?? "")?.[1];
        return agent && sessionAgent(agent) ? `${agentPath(sessionAgent(agent)!.id)}?id=${id}` : null; // what the Sessions page reads today
      }
      case "decision": {
        if (!isIn(path.join(STATE_ROOT, "decisions"), `${ref}.json`)) return null;
        const d = getDecision(STATE_ROOT, ref);
        if (!d) throw new Error("A question can't be read.");
        // Until Review shows questions, one that waits is on Today.
        return d.withdrawn || d.answer ? `/review?tab=history&item=${encodeURIComponent(`question:${ref}`)}` : `/?question=${id}`;
      }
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
const SOURCES: Record<string, string> = { activity: "Activity log", jobs: "Job runs", settings: "Task settings", tasks: "Tasks" };
/** What a row's event is about, as the feed's data names its source, for a look that was refused. */
const STORES: Record<string, string> = { task: "tasks", mission: "missions", roadmap: "roadmaps", decision: "questions", session: "sessions", job: "jobs" };

/** `address`: the query of the page. */
export const loadFeedPage = pageLoader("Events", { rows: [], projects: [], read: "", more: false } as FeedPage, async (address: string) => {
  // Loading the settings never throws: what is wrong with them, or with a project's file, stands beside the defaults. The projects of the
  // address then hold, so that a chosen one doesn't turn into all of them.
  const settings = loadTaskSettings(CONTENT_ROOT);
  const broken = [...(settings.error && settings.error !== settings.identityError ? ["settings"] : []), ...(settings.identityError ? ["projects"] : [])];
  const asked = broken.length ? (new URLSearchParams(address).get("project")?.split(",").filter((k) => k && k !== NONE) ?? []) : [];
  const projects = [...new Set([...settings.projects.map((p) => p.key), ...asked])].sort();
  const values = readFeedAddress(projects, address);
  const { rows, next, unread } = await loadFeed({ ...values, since: values.since || null, limit: Math.min(MOST, Number(values.limit)) } as FeedQuery);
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
      return { id: row.id, at: row.at, type: row.type, say: sentence(row), who: row.who, by: row.whoLabel, href };
    }),
    projects,
    read: JSON.stringify(values),
    more: next !== null,
    ...(!rows.length && values.who.join() === "me" && !values.q ? { recordedSince: attempt(recordedSince) } : undefined),
    partial: [...partial].map(([source, reason]) => ({ name: SOURCES[source] ?? source[0]!.toUpperCase() + source.slice(1), reason })),
  };
});
