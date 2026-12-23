// What the Feed says and what its address holds. A row of the feed's data has a title and a detail, and not which kind of change it
// was, so the sentence is made from their fixed forms (packages/tasks/src/feed.ts and the writers of the activity log). Where two
// kinds look the same, it says only what is true for both. Pure; pinned by scripts/feed-page.selftest.ts.

import type { FeedRow, FeedType, FeedWho } from "@dodd/tasks";
import { many, one, projectFilter, readFilters, text, type FilterSource } from "@/lib/filter-params";

export const TYPES: Record<FeedType, string> = { task: "Task", mission: "Mission", roadmap: "Roadmap", review: "Review", inbox: "Inbox", session: "Session", job: "Job", release: "Release" };
export const WHO: Record<FeedWho, string> = { me: "Me", agent: "Agent", job: "Job" };
export const RANGES: Record<string, string> = { "24h": "Since yesterday", "7d": "The last 7 days", "30d": "The last 30 days", "90d": "The last 90 days" };
export const PAGE = 50;
/** What one read of the feed can bring. */
export const MOST = 500;

export const feedSpec = (projects: readonly string[]) => ({
  q: text(),
  type: many(Object.keys(TYPES)),
  project: projectFilter(projects),
  who: many(Object.keys(WHO)),
  since: one(Object.keys(RANGES)),
  limit: one(Array.from({ length: MOST / PAGE }, (_, i) => String((i + 1) * PAGE)), String(PAGE)),
});
export type FeedValues = ReturnType<typeof readFeedAddress>;
export function readFeedAddress(projects: readonly string[], source: FilterSource) {
  const values = readFilters(feedSpec(projects), source);
  return { ...values, q: values.q.trim(), type: [...values.type].sort(), project: [...values.project].sort(), who: [...values.who].sort() };
}
/** Something is chosen in the toolbar. */
export const isNarrowed = ({ q, type, project, who }: FeedValues) => Boolean(q || type.length || project.length || who.length);

/** The filters of `read`, the values some rows were read for: without how many were asked for. */
export const filtersOf = (read: string) => JSON.stringify({ ...(JSON.parse(read || "{}") as Partial<FeedValues>), limit: undefined });

/** A piece of a sentence: a key or a job's name (`key`), or the word of a failed run. */
export interface Part { text: string; as?: "key" | "failed" }
/** What the question of a row became, where its own record says it. */
export type QuestionEnd = "asked" | "answered" | "withdrawn";

const KEY = /^[A-Z][A-Z0-9]*-\d+$/;
const FIELDS: Record<string, string> = {
  title: "title", notes: "notes", status: "status", owner: "owner", project: "project", labels: "labels", priority: "priority", due: "due date", scheduled: "planned day", estimate: "estimate",
  jira: "Jira key", waiting_on: "what it waits for", sessions: "sessions", links: "links", refs: "references", source: "source", repo: "repository", branch: "branch", worktree: "worktree", pr: "pull request", worker: "worker",
};
const REVIEWED: Record<string, readonly [before: string, after?: string]> = {
  approved: ["Approved"], applied: ["Applied"], rejected: ["Rejected"], merged: ["Merged"], done: ["Marked", "as done"],
  task: ["Made a task from"], lesson: ["Made a lesson from"], issue: ["Sent", "as an issue"],
};
const REVIEW_KINDS: Record<string, string> = { lesson: "lesson", candidate: "suggested lesson", proposal: "proposal", update: "knowledge update" };

const quoted = (words: string) => `"${words}"`;
const after = (words: string | null | undefined) => (words ? `: ${words}` : "");
const moved = (detail: string | null) => / -> (.+)$/.exec(detail ?? "")?.[1];
const key = (value: string): Part => ({ text: value, as: "key" });
const param = (href: string | null, name: string) => new URL(href ?? "/", "http://x").searchParams.get(name) ?? "";

function task({ title, detail }: FeedRow): (string | Part)[] {
  if (title === "Task settings saved") return [title, after(detail)];
  const [, id, name] = /^(\S+)(?: (.*))?$/.exec(title) ?? [];
  if (!id || !KEY.test(id)) return [quoted(title), " changed"];
  const record = [key(id), ...(name ? [` ${quoted(name)}`] : [])];
  const to = /^\S+ -> (\S+)$/.exec(detail ?? "")?.[1];
  if (to) return [...record, to === "done" ? " closed" : ` moved to ${to}`];
  if (detail === "moved to the trash" || detail === "restored from the trash") return [...record, ` ${detail}`];
  if (/^session \S+ (linked|is the worker)/.test(detail ?? "")) return [...record, " linked to a session"];
  const comment = /^([^:]{1,60}): (.+)$/.exec(detail ?? "");
  if (comment) return [comment[1] === "me" ? "Comment on " : `${comment[1]} commented on `, ...record, `: ${comment[2]}`];
  const fields = (detail ?? "").split(", ");
  if (fields.every((f) => Object.hasOwn(FIELDS, f))) return [...record, ` changed: ${fields.map((f) => FIELDS[f]).join(", ")}`];
  return [...record, " created"];
}

function review({ title, detail, href }: FeedRow, end?: QuestionEnd): string[] {
  const item = param(href, "item");
  const kind = item.slice(0, item.indexOf(":"));
  if (end === "asked" || href === "/review") return [`Asked ${quoted(title)}`];
  if (kind === "question") return [`${end === "answered" ? "Answered" : end === "withdrawn" ? "Withdrew" : "Closed the question"} ${quoted(title)}${after(detail)}`];
  const [before, last] = (Object.hasOwn(REVIEWED, detail ?? "") && REVIEWED[detail!]) || [];
  if (!before) return [title, after(detail)];
  return [[before, REVIEW_KINDS[kind], quoted(title), last].filter(Boolean).join(" ")];
}

function inbox({ title, detail, href }: FeedRow): (string | Part)[] {
  const became = /^became (.+)$/.exec(detail ?? "")?.[1];
  if (became) return [`Note ${quoted(title)} became `, ...became.split(", ").flatMap((id, i) => [...(i ? [", "] : []), key(id)])];
  if (detail === "moved to the trash" || detail === "restored from the trash") return [`Note ${quoted(title)} ${detail}`];
  if (param(href, "note").startsWith("inbox/triaged/")) return [`Note archived ${quoted(title)}${after(detail)}`];
  if (/(^|, )(title|content|project|renamed from .+)(,|$)/.test(detail ?? "")) return [`Note changed ${quoted(title)}${after(detail)}`];
  return [`Note captured ${quoted(title)}`];
}

function session({ title, detail }: FeedRow): string[] {
  const dismissed = /^session (\S+) dismissed$/.exec(title);
  if (dismissed) return [`Session ${dismissed[1]} dismissed${after(detail)}`];
  const logged = /^(Session \S+ started) \([\w-]+\)(.*)$/.exec(title);
  if (logged) return [`${logged[1]}${logged[2]}`];
  return [/^Session \S{8}$/.test(title) ? `${title} started` : `${quoted(title)} started`];
}

function job({ title, detail }: FeedRow): (string | Part)[] {
  const run = /^(.*) (ran degraded|ran \d+ times|ran|skipped|failed)$/.exec(title);
  if (!run) {
    const set = /^(.*?)(: (?:note|schedule) .*| switched (?:on|off))$/.exec(title);
    return set ? [key(set[1]!), set[2]!, after(detail)] : [title, after(detail)];
  }
  const name = key(run[1]!);
  const word = run[2]!;
  if (word === "failed") return [name, " ", { text: detail ? "failed:" : "failed", as: "failed" }, detail ? ` ${detail}` : ""];
  if (word === "skipped") return [name, " skipped", after(detail)];
  if (/times$/.test(word)) return [name, ` ${word}${detail ? ` ${clock24(detail)}` : ""}`];
  return [name, ` ${word}${detail === "manual" ? " by hand" : detail === "catchup" ? " late, to catch up" : ""}`];
}
/** "since 02:00 PM", as the server's language writes it, is "since 14:00". */
const clock24 = (words: string) => words.replace(/(\d{2}):(\d{2})\s?([AP])M/i, (_, h: string, m: string, half: string) => `${String((Number(h) % 12) + (half.toUpperCase() === "P" ? 12 : 0)).padStart(2, "0")}:${m}`);

function release({ title, detail }: FeedRow): (string | Part)[] {
  const what = /^Installed (\S+ \S+)$/.exec(title)?.[1];
  const others = detail?.includes(", ") ? after(detail.replaceAll(" -> ", " to ")) : "";
  return what ? [key(what), " installed", others] : [title, others];
}

/** What happened, in one plain sentence. */
export function sentence(row: FeedRow, end?: QuestionEnd): Part[] {
  const { type, title, detail } = row;
  const said = (() => {
    switch (type) {
      case "task": return task(row);
      case "review": return review(row, end);
      case "inbox": return inbox(row);
      case "session": return session(row);
      case "job": return job(row);
      case "release": return release(row);
      default: return [`${type === "roadmap" ? "Step " : ""}${quoted(title)} ${moved(detail) ? `moved to ${moved(detail)}` : "changed"}`];
    }
  })();
  return said.map((p) => (typeof p === "string" ? { text: p } : p)).filter((p) => p.text);
}
export const plain = (parts: readonly Part[]) => parts.map((p) => p.text).join("");
