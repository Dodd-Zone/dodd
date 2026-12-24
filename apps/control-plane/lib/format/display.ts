import { contentView } from "../content-model-client";

// Presentation formatters.
//
// The rule this file exists to enforce: STORAGE IDENTIFIERS ARE NOT
// CONTENT. Folder slugs, cron expressions, session hashes, and raw
// prompt text are how the system stores things; they are not how a
// person reads them. The previous UI showed all four as primary labels:
//
//   Overview   "2026-08-26-e2e-suite-whole-repository-review"
//   Pulse      "SCHEDULE  45 8 * * 1,4"
//   Sessions   "Read the file services/jobs/definitions/.../prompt.md..."
//
// Every one of those had a readable form available and discarded it.

// Words humanizeSlug keeps upper case. The generic set ships here; a workspace
// adds its own (team/project keys like PIP, MCAMP) via dodd.config.yaml
// display.acronyms. This file runs on both server and client, so it cannot read
// the config itself: the server settings loader and the client Shell call
// configureAcronyms with the workspace list before anything renders a title.
export const DEFAULT_ACRONYMS = ["ci", "sla", "rca", "ui", "api", "qa", "dsl", "sso", "etl"];
let acronyms = new Set(DEFAULT_ACRONYMS);

export function configureAcronyms(extra: readonly string[] | undefined): void {
  acronyms = new Set([...DEFAULT_ACRONYMS, ...(extra ?? []).map((a) => a.toLowerCase())]);
}

/** Strip a leading YYYY-MM-DD from a slug and title-case the rest.
 *
 *  This is the FALLBACK, not the primary path. `/api/items` already
 *  returns real titles pulled from each document's H1 (deriveCard in
 *  lib/fs-utils.ts), and Overview was throwing them away in favour of
 *  the slug. Prefer `displayTitle(item)` below; reach for this only
 *  when there is genuinely no title to be had. */
export function humanizeSlug(slug: string): string {
  const withoutDate = slug.replace(/^\d{4}-\d{2}-\d{2}-/, "");
  if (!withoutDate) return slug;
  return withoutDate
    .split("-")
    .map((word) => {
      // Preserve acronyms and ticket keys that are already meaningful in
      // upper case: ABC-5003, a service key, CI, SLA, v2.
      if (/^[a-z]{2,5}\d{3,}$/i.test(word)) return word.toUpperCase();
      if (acronyms.has(word.toLowerCase())) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

/** The title to render for a content item. Uses the extracted H1 where
 *  one exists, strips the redundant "Mission: " prefix that many mission
 *  READMEs carry (the surface already says what kind of thing it is),
 *  and only falls back to humanizing the slug when there is no title. */
/** Titles that are really just the filename the scanner fell back to.
 *  A session summary with no H1 gets `title: "summary"` (from
 *  basename(summary.md)), and the Library then rendered a list of rows all
 *  reading "summary". These are treated as absent so the slug — which at
 *  least names the session — is used instead. */
const FILENAME_TITLES = new Set(["summary", "readme", "index", "prompt", "notes"]);

export function displayTitle(item: { title?: string; id?: string; slug?: string }): string {
  const raw = (item.title || "").trim();
  if (raw && !FILENAME_TITLES.has(raw.toLowerCase())) {
    // A job that counts writes "1 stale worktree(s)": the number, up to three words before, says which of the two it is.
    return raw.replace(/^(mission|session|report)\s*:\s*/i, "").replace(/(?<![\p{L}\d.,])(\d+(?:[.,]\d+)*)((?: [\p{L}-]+){1,3})\(s\)/gu, (_, n: string, words: string) => `${n}${words}${n === "1" ? "" : "s"}`);
  }
  const fromId = (item.id || "").split("/").slice(-2, -1)[0];
  const slug = item.slug || fromId || item.id || "";
  return humanizeSlug(slug) || "Untitled";
}

/** Relative age, coarse on purpose. Precision beyond the day is noise
 *  for anything older than a week, and a long string crowds the row.
 *
 *  `now` is for client components rendered on the server too: measured
 *  separately on each side, the label can differ ("3m ago" / "2m ago") and
 *  React throws the server tree away. Pass the server's instant to both. */
export function ago(input: string | number | Date | undefined | null, now: number = Date.now()): string {
  if (input == null) return "";
  const then = input instanceof Date ? input : new Date(input);
  const ms = then.getTime();
  if (!Number.isFinite(ms)) return "";
  const secs = Math.round((now - ms) / 1000);
  if (secs < 45) return "just now";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.round(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(days / 365)}y ago`;
}

/** Time until a future instant, same coarseness as `ago`.
 *
 *  Returns "" for anything already past. Inbound rendered every one of
 *  its 148 rows as "soon", which is what happens when a formatter has no
 *  branch that can return anything else. */
export function until(input: string | number | Date | undefined | null): string {
  if (input == null) return "";
  const then = input instanceof Date ? input : new Date(input);
  const ms = then.getTime();
  if (!Number.isFinite(ms)) return "";
  const secs = Math.round((ms - Date.now()) / 1000);
  if (secs <= 0) return "";
  if (secs < 60) return "in <1m";
  const mins = Math.round(secs / 60);
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `in ${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 14) return `in ${days}d`;
  return `in ${Math.round(days / 7)}w`;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The weekdays of a cron field, Sunday as 0: "1-5", "1,4", "7". Null for what is no list of days. */
export function cronDays(field: string): number[] | null {
  const days = field.split(",").flatMap((part) => {
    const [, from, to] = /^([0-7])(?:-([0-7]))?$/.exec(part) ?? [];
    if (from === undefined || Number(to ?? from) < Number(from)) return [NaN];
    return Array.from({ length: Number(to ?? from) - Number(from) + 1 }, (_, i) => (Number(from) + i) % 7);
  });
  return days.includes(NaN) ? null : [...new Set(days)].sort((a, b) => a - b);
}

/** Human reading of a five-field cron expression: "Daily at 07:00", "Mondays at 08:00", "Every 15 min", "Hourly".
 *
 *  The cron is the config's business; a person wants to know when the thing runs. What has no short
 *  sentence returns null, so the caller can show the raw expression rather than a wrong sentence. */
export function describeCron(expr: string | undefined | null): string | null {
  const parts = expr?.trim().split(/\s+/) ?? [];
  if (parts.length !== 5) return null;
  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];
  const twoDigit = (n: string) => n.padStart(2, "0");
  const numeric = (s: string) => /^\d+$/.test(s);
  const stepOf = (s: string) => Number(/^\*\/(\d+)$/.exec(s)?.[1] ?? 0);
  const everyDay = dom === "*" && mon === "*" && dow === "*";

  if (hour === "*" || stepOf(hour)) {
    if (!everyDay) return null;
    const every = stepOf(hour);
    if (numeric(min)) {
      const at = Number(min) ? ` at :${twoDigit(min)}` : "";
      return (every > 1 ? `Every ${every} hours` : "Hourly") + at;
    }
    if (hour !== "*") return null;
    if (min === "*" || min === "*/1") return "Every minute";
    if (stepOf(min)) return `Every ${stepOf(min)} min`;
    if (!/^\d+(,\d+)+$/.test(min)) return null;
    const minutes = min.split(",").map((m) => `:${twoDigit(m)}`);
    return `${minutes.length === 2 ? "Twice" : `${minutes.length} times`} an hour at ${minutes.join(", ")}`;
  }

  if (!numeric(min) || !numeric(hour) || mon !== "*") return null;
  const time = `${twoDigit(hour)}:${twoDigit(min)}`;
  if (dow !== "*") {
    const days = dom === "*" ? cronDays(dow) : null;
    if (!days) return null;
    if (days.length === 7) return `Daily at ${time}`;
    if (days.join() === "1,2,3,4,5") return `Weekdays at ${time}`;
    return `${days.length === 1 ? `${DAY_NAMES[days[0]!]}s` : days.map((d) => DAY_SHORT[d]).join(", ")} at ${time}`;
  }
  if (numeric(dom)) return `Monthly on the ${ordinal(Number(dom))} at ${time}`;
  return dom === "*" ? `Daily at ${time}` : null;
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** Label for a Claude Code session.
 *
 *  Sessions listed six consecutive rows reading "Read the file
 *  services/jobs/definitions/<job>/prompt.md and follow all instructions
 *  in it..." — those are scheduled job runs, and the job name is the
 *  only part that distinguishes them. Recognise that shape and name the
 *  job; otherwise tidy the first user message into a label. */
export function sessionLabel(firstMessage: string | undefined | null): string {
  const raw = (firstMessage || "").trim();
  if (!raw) return "Untitled session";

  // Three shapes over time: services/jobs/definitions/<job>/prompt.md (before
  // modules), <module>/jobs/<job>/prompt.md, and the per-run rendered prompt
  // .dodd/jobs/prompts/<job>.md.
  const jobRun =
    raw.match(/(?:services[/\\]jobs[/\\]definitions|[/\\]jobs)[/\\]([\w-]+)[/\\]prompt\.md/i) ??
    raw.match(/\.dodd[/\\]jobs[/\\]prompts[/\\]([\w-]+)\.md/i);
  if (jobRun) return `Scheduled run: ${jobRun[1]}`;

  const oneLine = raw.replace(/\s+/g, " ").trim();
  const firstSentence = oneLine.split(/(?<=[.!?])\s/)[0] || oneLine;
  const label = firstSentence.length > 96 ? `${firstSentence.slice(0, 95)}…` : firstSentence;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Flatten markdown to plain text for a one-line summary.
 *
 *  Summaries and symptoms are pulled straight out of markdown bodies, so
 *  without this the Overview renders raw source at the reader:
 *  `**Source**: ABC-4874 ("Burn-in the full e2e automation suite"),
 *  epic ABC-4858. **Repo**: \`owner/...\``. Emphasis markers, link
 *  syntax, wiki-links, and code fences all have to come off before a
 *  string is used as a label. */
export function plainText(markdown: string | undefined | null, limit = 120): string {
  if (!markdown) return "";
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")           // fenced code
    .replace(/`([^`]*)`/g, "$1")                // inline code
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")      // images
    .replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1") // wiki-links
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")    // links
    .replace(/^#{1,6}\s+/gm, "")                // headings
    .replace(/^\s*[-*+]\s+/gm, "")             // bullets
    .replace(/^\s*>\s?/gm, "")                 // quotes
    .replace(/\*\*([^*]+)\*\*/g, "$1")          // bold
    .replace(/\*([^*]+)\*/g, "$1")              // italic
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** A summary's `**Key:** value` pairs, if that is all it is.
 *
 *  16 of the 107 items that carry a summary have one lifted straight off a
 *  document's metadata block:
 *
 *    **Status:** active **Created:** 2026-08-26 **Owner:** <name> **Priority:** P1
 *
 *  Rendered into a list row that is frontmatter wearing a description's
 *  clothes: it fills the widest column on the row, truncates mid-field, and
 *  tells the reader nothing the row does not already show. Two or more
 *  bolded `Key:` labels with no prose between them is the signature. */
const META_PAIR = /\*\*[^*\n]{1,40}:\*\*/g;

export function isMetadataBlock(summary: string | undefined | null): boolean {
  if (!summary) return false;
  const s = summary.trim();
  if (!/^\*\*[^*\n]{1,40}:\*\*/.test(s)) return false;
  return (s.match(META_PAIR) || []).length >= 2;
}

/** The summary to show on a row, or "" when there is nothing worth showing.
 *  Suppresses metadata blocks rather than truncating them. */
export function summaryText(summary: string | undefined | null, limit = 200): string {
  if (isMetadataBlock(summary)) return "";
  return plainText(summary, limit);
}

/** Human name for an item kind. The list encoded kind as a 3px colour bar
 *  across twelve kinds, which is more distinctions than colour can carry —
 *  a report, a session, a mission and an ops-job were the same shape in four
 *  hues. The colour stays as a quick visual sort; the word is what makes the
 *  row readable. */

export function kindLabel(kind: string | undefined | null): string {
  if (!kind) return "Item";
  return contentView().labels[kind] || humanizeSlug(kind);
}
