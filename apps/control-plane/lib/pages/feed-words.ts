// What the Feed says and what its address holds. A row is worded by its `event` (packages/tasks/src/feed.ts), never by the look of its
// texts or by what became of the record since. Pure; pinned by scripts/feed-page.selftest.ts.

import type { FeedRow, FeedType, FeedWho } from "@dodd/tasks";
import { many, one, projectFilter, readFilters, text, type FilterSource } from "@/lib/filter-params";
import { called } from "@/lib/version-history";
import { shortDay } from "@/lib/zone-time";

export const TYPES: Record<FeedType, string> = { task: "Task", mission: "Mission", roadmap: "Roadmap", review: "Review", inbox: "Inbox", session: "Session", job: "Job", release: "Release" };
export const WHO: Record<FeedWho, string> = { me: "Me", agent: "Agent", job: "Job" };
export const RANGES: Record<string, string> = { "24h": "Since yesterday", "7d": "The last 7 days", "30d": "The last 30 days", "90d": "The last 90 days" };
export const PAGE = 50;
/** What one read of the feed can bring. */
export const MOST = 500;

/** A value that a filter doesn't have stays, as in every list: nothing answers to it, and the page says so. */
export const feedSpec = (projects: readonly string[]) => ({
  q: text(),
  type: { ...many(Object.keys(TYPES)), any: true as const },
  project: { ...projectFilter(projects), any: true as const },
  who: { ...many(Object.keys(WHO)), any: true as const },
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

/** A piece of a sentence: a key or a job's name (`key`), the word of a failed run, or the end of a long title: `rest` is left out on a phone and in a project's Overview, `end`, which stands after it, also where a list is of middle width. */
export interface Part { text: string; as?: "key" | "failed" | "rest" | "end" }
type Say = string | Part;

const FIELDS: Record<string, string> = {
  due: "due date", scheduled: "the day it is planned for", jira: "Jira key", waiting_on: "what it waits for", refs: "references", repo: "repository", pr: "pull request",
};
const REVIEW_KINDS: Record<string, string> = { lesson: "lesson", candidate: "lesson candidate", proposal: "idea", update: "knowledge update" };

const quoted = (words: string) => `"${words}"`;
const after = (words: string | null | undefined) => (words ? `: ${words}` : "");
const key = (text: string): Part => ({ text, as: "key" });
/** The detail has the statuses in words, as "Doing -> On hold"; `change` has their ids. */
const movedTo = ({ change, detail }: FeedRow) => (change && "to" in change ? ` moved to ${/ -> (.+)$/.exec(detail ?? "")?.[1] ?? change.to}` : " changed its status");
/** A property of a note is "property:<its name>". */
const fields = ({ change }: FeedRow, names: Record<string, string>) => after(change && "fields" in change ? change.fields.map((f) => (Object.hasOwn(names, f) ? names[f] : f.replace(/^property:/, ""))).join(", ") : null);
/** " due date moved to 24 Dec", with the other fields after it. A line that doesn't say the dates, or a date that is back where it was, is a changed field as every other. */
function edited(row: FeedRow): string {
  const change = row.change && "fields" in row.change ? row.change : null;
  const due = change?.due;
  if (!due || due.from === due.to) return ` changed${fields(row, FIELDS)}`;
  const others = fields({ ...row, change: { fields: change.fields.filter((f) => f !== "due") } }, FIELDS);
  return ` due date ${due.to ? `${due.from ? "moved" : "set"} to ${shortDay(due.to, row.at)}` : "removed"}${others && `, also changed${others}`}`;
}
/** "ATLAS-7 Its title", as the task store names a task. */
const TASK = /^([A-Z][A-Z0-9]*-\d+)(?: (.*))?$/;
function task({ title }: FeedRow): Say[] {
  const [, id, name] = TASK.exec(title) ?? [];
  return id ? [key(id), ...(name ? [` ${quoted(name)}`] : [])] : [quoted(title)];
}
const ofTask = (says: string | ((row: FeedRow) => string)) => (row: FeedRow): Say[] => [...task(row), typeof says === "string" ? says : says(row)];
const ofNote = (before: string, last: (row: FeedRow) => string = () => "") => (row: FeedRow): Say[] => [`Note ${before}${quoted(row.title)}${last(row)}`];
const ofReview = (before: string, last = "") => ({ title, ref }: FeedRow): Say[] => {
  const kind = ref?.slice(0, ref.indexOf(":")) ?? "";
  return [[before, Object.hasOwn(REVIEW_KINDS, kind) ? REVIEW_KINDS[kind] : "", quoted(title), last].filter(Boolean).join(" ")];
};
/** The title of a job's row is its name and one of these words. */
function ofJob(words: RegExp, says: (row: FeedRow, word: string) => Say[]) {
  return (row: FeedRow): Say[] => {
    const word = words.exec(row.title)?.[0] ?? "";
    return [key(word ? row.title.slice(0, -word.length) : row.title), ...says(row, word)];
  };
}
/** " failed", and for several runs " failed 41 of 120 times". Their detail begins with "since 10:00". */
const again = (word: string) => new RegExp(` ${word}(?: \\d+(?: of \\d+)? times)?$`);
const why = (word: string, detail: string | null) => (word.endsWith(" times") && detail ? ` ${detail}` : after(detail));
/** " ran degraded" of the title in plain words: " ran, check the result", and for several runs " had 3 of 9 runs to check". */
const toCheck = (word: string) => {
  const [, some, all] = /(\d+)(?: of (\d+))? times$/.exec(word) ?? [];
  return some ? ` had ${some}${all ? ` of ${all}` : ""} runs to check` : " ran, check the result";
};
const TRIGGERS: Record<string, string> = { manual: " by hand", catchup: " late, to catch up" };
const plainly = ({ title, detail }: FeedRow): Say[] => [title, after(detail)];

/** The sentence of each event. One that is not here, from a later version, is said by the entry's title. */
export const SENTENCES: Record<string, (row: FeedRow, packs?: Record<string, string>) => Say[]> = {
  "task.created": ofTask(" created"),
  "task.edited": ofTask(edited),
  "task.status": ofTask(movedTo),
  "task.closed": ofTask(" closed"),
  "task.reopened": ofTask(" reopened"),
  "task.session": ofTask(" linked to a session"),
  "task.deleted": ofTask(" moved to the trash"),
  "task.restored": ofTask(" restored from the trash"),
  "task.comment": (row) => {
    const [, by, words] = /^([^:]+): (.*)$/.exec(row.detail ?? "") ?? [];
    return [by && by !== "me" ? `${by} commented on ` : "Comment on ", ...task(row), after(words ?? row.detail)];
  },
  "tasks.settings": plainly,
  "mission.status": (row) => [`${quoted(row.title)}${movedTo(row)}`],
  "roadmap.step": (row) => [`Step ${quoted(row.title)}${movedTo(row)}`],
  "decision.asked": ({ title }) => [`Asked ${quoted(title)}`],
  "decision.answered": ({ title, detail }) => [`Answered ${quoted(title)}${after(detail)}`],
  // An old line that doesn't say whether it was answered or withdrawn: so neither does the sentence, nor its detail.
  "decision.closed": ({ title }) => [`Question ${quoted(title)} closed`],
  "decision.withdrawn": ({ title, detail }) => [`Withdrew ${quoted(title)}${after(detail)}`],
  // The detail of a round is a number: how many questions, or which one.
  "round.asked": ({ title, detail }) => [`Asked ${detail === "1" ? "1 question" : `${detail ?? "several"} questions`}: ${quoted(title)}`],
  "round.sent": ({ title, detail }) => [`Replied to ${detail === "1" ? "1 question" : `${detail ?? "several"} questions`} of ${quoted(title)}`],
  "round.replied": ({ title, detail }) => [`Replied to question ${detail ? `${detail} ` : ""}of ${quoted(title)}`],
  "round.withdrawn": ({ title, detail }) => [`Withdrew ${detail ? `question ${detail} of ` : ""}${quoted(title)}`],
  "review.approved": ofReview("Approved"),
  "review.applied": ofReview("Applied"),
  "review.declined": ofReview("Declined"),
  "review.rejected": ofReview("Rejected"),
  "review.merged": ofReview("Merged"),
  "review.done": ofReview("Marked", "as done"),
  "review.task": ofReview("Made a task from"),
  "review.lesson": ofReview("Made a lesson from"),
  "review.issue": ofReview("Sent", "as an issue"),
  "feedback.kept": () => ["Kept a feedback report"],
  "feedback.rejected": () => ["Rejected a feedback report"],
  "outcome.unpublished": plainly,
  "inbox.captured": ofNote("captured "),
  "inbox.edited": ofNote("changed ", (row) => fields(row, { name: "file name" })),
  "inbox.archived": ofNote("archived ", ({ detail }) => after(detail)),
  "inbox.deleted": ofNote("", () => " moved to the trash"),
  "inbox.restored": ofNote("", ({ detail }) => (detail === "back from the archive" ? " moved back to the Inbox" : " restored from the trash")),
  "inbox.triaged": ({ title, detail }) => {
    const tasks = /^became (.+)$/.exec(detail ?? "")?.[1]?.split(", ") ?? [];
    return tasks.length ? [`Note ${quoted(title)} became `, ...tasks.flatMap((id, i) => [...(i ? [", "] : []), key(id)])] : [`Note ${quoted(title)} processed`];
  },
  // A session without a name of its own, and the log's line of a start, begin with its number. Several of them are one row.
  "session.started": ({ title, ref, detail }) => {
    if (!ref && /^\d+ sessions started/.test(title)) return [title, detail ? ` ${detail}` : ""];
    const number = ref ? `Session ${ref.slice(0, 8)}` : /^Session [\da-f]{8}(?= started \(|$)/.exec(title)?.[0];
    return [number && title.startsWith(number) ? `${number} started${/ started \([\w-]+\)( in .+)$/.exec(title)?.[1] ?? ""}` : `${quoted(title)} started`];
  },
  "session.dismissed": ({ title, ref, detail }) => [`${!/^session \S+ dismissed$/i.test(title) ? quoted(title) : ref ? `Session ${ref.slice(0, 8)}` : "A session"} dismissed${after(detail)}`],
  "job.ran": ofJob(/ ran(?: \d+ times)?$/, ({ detail }, word) => [`${word || " ran"}${Object.hasOwn(TRIGGERS, detail ?? "") ? TRIGGERS[detail!] : detail?.startsWith("since ") ? ` ${detail}` : ""}`]),
  "job.degraded": ofJob(again("ran degraded"), ({ detail }, word) => [toCheck(word), why(word, detail)]),
  "job.skipped": ofJob(again("skipped"), ({ detail }, word) => [word || " skipped", why(word, detail)]),
  "job.failed": ofJob(again("failed"), ({ detail }, word) => {
    const says = why(word, detail);
    // The colon after one failure is a part of the red word.
    return [" ", { text: `${word.trim() || "failed"}${says.startsWith(":") ? ":" : ""}`, as: "failed" }, says.replace(/^:/, "")];
  }),
  // An older Dodd wrote "enabled" for both: the entry's words say which.
  "job.enabled": ofJob(/ switched (?:on|off)$/, ({ detail }, word) => [word, after(detail)]),
  "job.disabled": ofJob(/ switched off$/, ({ detail }) => [" switched off", after(detail)]),
  "job.note": ofJob(/: note (?:set|cleared)$/, ({ detail }, word) => [word, after(detail)]),
  "job.schedule": ofJob(/: schedule (?:changed|back to the default)$/, ({ detail }, word) => [word, after(detail)]),
  "jobs.paused": plainly,
  "jobs.resumed": plainly,
  "release.installed": ({ title, detail }, packs) => {
    const [, name, version] = /^Installed (\S+) (\S+)$/.exec(title) ?? [];
    const others = detail?.includes(", ") ? after(detail.split(", ").map((one) => one.replace(/^\S+/, (repo) => called(repo, packs)).replace(" -> ", " to ")).join(", ")) : "";
    return name ? [key(`${called(name, packs)} ${version}`), " installed", others] : [title, others];
  },
};

/** So many signs surely fit into the two lines of a phone and of a list of middle width, and so many of a title stay in any case. A wide one, such as a Japanese letter or an emoji, counts as two, a capital in a title of capitals as one and a quarter. */
const ROOM = 72;
const MORE_ROOM = 110;
const LEAST = 24;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}\u3000-\u303F\u30FB\u30FC\uFF01-\uFF60\uFFE0-\uFFE6]/u;
const signs = new Intl.Segmenter();
const signsOf = (words: string) => Array.from(signs.segment(words), ({ segment }) => segment);
const inCapitals = (words: string) => (words.match(/\p{Lu}/gu)?.length ?? 0) * 2 > (words.match(/\p{L}/gu)?.length ?? 0);
const roomOf = (sign: string, capital: number) => (WIDE.test(sign) ? 2 : /^\p{Lu}/u.test(sign) ? capital : 1);
const widthOf = (words: string, capital: number) => Math.floor(signsOf(words).reduce((n, sign) => n + roomOf(sign, capital), 0));
/** The beginning of `words` that takes this much room, in whole signs. */
function beginning(words: string, room: number, capital: number): string {
  let out = "";
  for (const sign of signsOf(words)) {
    room -= roomOf(sign, capital);
    if (room <= -1) break;
    out += sign;
  }
  return out.trimEnd();
}
/** A long title that hides what is said after it gives its end up: that is a part of its own, or two (`rest`, `end`). */
function withRest(parts: Part[], { title }: FeedRow): Part[] {
  const all = plain(parts);
  const capital = inCapitals(title) ? 1.25 : 1;
  const width = all.length * 2 <= ROOM ? 0 : widthOf(all, capital); // most are short
  if (width <= ROOM) return parts;
  for (const name of [title, TASK.exec(title)?.[2]]) {
    const at = name ? parts.findIndex(({ text }) => text.includes(quoted(name))) : -1;
    if (at < 0) continue;
    const { text: said } = parts[at]!;
    const from = said.indexOf(quoted(name!)) + 1;
    const end = from + name!.length;
    const cutFor = (room: number) => (width <= room ? end : from + beginning(name!, Math.max(LEAST, widthOf(name!, capital) - (width - room)), capital).length);
    const [cut, later] = [cutFor(ROOM), cutFor(MORE_ROOM)];
    const nothingAfter = at === parts.length - 1 && end + 1 === said.length;
    if (nothingAfter || cut >= end) return parts;
    const pieces: Part[] = [{ text: said.slice(0, cut) }, { text: said.slice(cut, later), as: "rest" }, { text: said.slice(later, end), as: "end" }, { text: said.slice(end) }];
    return [...parts.slice(0, at), ...pieces.filter((p) => p.text), ...parts.slice(at + 1)];
  }
  return parts;
}

function partsOf(row: FeedRow, packs?: Record<string, string>): Part[] {
  const say = Object.hasOwn(SENTENCES, row.event) ? SENTENCES[row.event]! : ({ title }: FeedRow) => [title];
  return say(row, packs).map((p) => (typeof p === "string" ? { text: p } : p)).filter((p) => p.text);
}
export const plain = (parts: readonly Part[]) => parts.map((p) => p.text).join("");
/** What happened, in one plain sentence. `packs`: what the packs call themselves, by their name in the updater's files, as on the page Versions. */
export const sentence = (row: FeedRow, packs?: Record<string, string>): Part[] => withRest(partsOf(row, packs), row);
/** Its words alone, for the search: it reads every row, and measuring the long titles is slow. */
export const wordsOf = (row: FeedRow, packs?: Record<string, string>): string => plain(partsOf(row, packs));
