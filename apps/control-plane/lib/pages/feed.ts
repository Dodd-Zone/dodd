// The loader of the Feed: the rows of lib/data/feed.ts for what the address asks, each as one sentence with the address of its record.
// Which records are still there is looked up here, because the feed's data links a deleted one too.
// Pinned by scripts/feed-page.selftest.ts and e2e/specs/33-feed.spec.mjs.

import fs from "node:fs";
import path from "node:path";
import { getDecision, listDecisions, loadTaskSettings, type Decision, type FeedRow, type FeedType, type FeedWho } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { loadFeed, type FeedQuery } from "@/lib/data/feed";
import { sessionAgentOf } from "@/lib/data/sessions";
import { taskStore } from "@/lib/data/tasks";
import { getJobsService } from "@/lib/jobs";
import { directChild } from "@/lib/safe-slug";
import { agentPath, sessionAgent } from "@/lib/session-agents";
import { MOST, readFeedAddress, sentence, type Part, type QuestionEnd } from "./feed-words";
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

const endOf = (d: Decision): QuestionEnd | undefined => (d.withdrawn ? "withdrawn" : d.answer ? "answered" : undefined);

/** The address of a row's record; null when it is gone, or when the row names none. */
function recordOf(row: FeedRow, questions: () => Decision[]): { href: string | null; end?: QuestionEnd } {
  const { href } = row;
  if (!href) return { href };
  const url = new URL(href, "http://x");
  const [, area, slug = ""] = url.pathname.split("/").map(decodeURIComponent);
  const named = (name: string) => url.searchParams.get(name) ?? "";
  const when = (there: unknown) => ({ href: there ? href : null });
  switch (area) {
    case "tasks": return url.hash === "#trash" ? { href: null } : slug ? { href } : when(taskStore().get(named("task")));
    case "missions": return when(fs.existsSync(path.join(directChild(path.join(CONTENT_ROOT, "missions"), slug) ?? "", "README.md")));
    case "roadmaps": return when(fs.existsSync(directChild(path.join(CONTENT_ROOT, "roadmaps"), slug) ?? ""));
    case "inbox": return when(/^inbox\/(triaged\/[\d-]+\/)?[^/\\]+\.md$/.test(named("note")) && fs.existsSync(path.join(CONTENT_ROOT, named("note"))));
    case "sessions": {
      const [, where, id] = /^([^:]+):(.+)$/.exec(named("session")) ?? [];
      const agent = where && sessionAgent(where);
      // Only a line of the log can name a session whose transcript is gone.
      if (!agent || !id || (/ started \(/.test(row.title) && !sessionAgentOf(id))) return { href: null };
      return { href: `${agentPath(agent.id)}?id=${encodeURIComponent(id)}` }; // what the Sessions page reads today
    }
    case "review": {
      const item = named("item");
      if (item && !item.startsWith("question:")) return { href };
      // The line of a question that was asked does not name it.
      const d = item ? getDecision(STATE_ROOT, item.slice("question:".length)) : questions().find((q) => q.question.replace(/\s+/g, " ").trim().startsWith(row.title.replace(/…$/, "")) && Math.abs(Date.parse(q.created) - Date.parse(row.at)) < 60_000);
      if (!d) return { href: null, end: item ? undefined : "asked" };
      // Until Review shows questions, one that waits is on Today.
      return { href: endOf(d) ? `/review?tab=history&item=${encodeURIComponent(`question:${d.id}`)}` : `/?question=${encodeURIComponent(d.id)}`, end: item ? endOf(d) : "asked" };
    }
    case "system": return !named("job") || named("run") ? { href } : when(getJobsService().jobs.some((j) => j.name === named("job")));
    default: return { href };
  }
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

const attempt = <T>(read: () => T): T | undefined => {
  try {
    return read();
  } catch {
    return undefined;
  }
};
const SOURCES: Record<string, string> = { activity: "Activity log", jobs: "Job runs" };

/** `address`: the query of the page. */
export const loadFeedPage = pageLoader("Events", { rows: [], projects: [], read: "", more: false } as FeedPage, async (address: string) => {
  const projects = attempt(() => loadTaskSettings(CONTENT_ROOT).projects.map((p) => p.key).sort()) ?? [];
  const values = readFeedAddress(projects, address);
  const { rows, next, unread } = await loadFeed({ ...values, since: values.since || null, limit: Math.min(MOST, Number(values.limit)) } as FeedQuery);
  let asked: Decision[] | undefined;
  const questions = () => (asked ??= listDecisions(STATE_ROOT));
  return {
    rows: rows.map((row): FeedEvent => {
      // A store that can't be read does not say that the record is gone.
      const { href, end } = attempt(() => recordOf(row, questions)) ?? { href: row.href, end: undefined };
      return { id: row.id, at: row.at, type: row.type, say: sentence(row, end), who: row.who, by: row.whoLabel, href };
    }),
    projects,
    read: JSON.stringify(values),
    more: next !== null,
    ...(!rows.length && values.who.join() === "me" ? { recordedSince: attempt(recordedSince) } : undefined),
    partial: unread.map(({ source, reason }) => ({ name: SOURCES[source] ?? source[0]!.toUpperCase() + source.slice(1), reason })),
  };
});
