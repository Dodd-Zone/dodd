import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { findSecrets, parseFrontmatter, SESSION_FILES_WITH_ID } from "@dodd/lessons";
import { listSessionFolders, sessionIdsInHead } from "@dodd/lessons/session-roots";
import { z } from "zod";

const LOG_HEAD_BYTES = 8192;
const MAX_PATH = 240;
const LEGACY_HARNESSES = {
  claude_session: "claude-code",
  codex_session: "codex",
  antigravity_session: "antigravity",
} as const;

export const NativeHarness = z.enum(["claude-code", "codex", "antigravity"]);
export const ProviderInstance = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/).refine(safeLabel);
const SessionDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(s);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
});
const SessionStatus = z.enum(["complete", "partial", "blocked"]);
const AbsolutePath = /(?:^|[\s"'(=`])(?:[A-Za-z]:[\\/]|\\\\|~[\\/]|\/(?!\/)(?=\S))/;
const ActionText = z.string().min(1).max(280).refine((s) => s === s.trim() && safeLabel(s) && !AbsolutePath.test(s));
const EvidencePath = z.string().max(MAX_PATH).regex(/^content\//).refine((s) => (
  s.split("/").every((part) => part.length && !part.startsWith(".") && part === part.trim()) &&
  !/[\\:%?#*|<>"]/u.test(s) && safeLabel(s)
));

const NextAction = z.object({
  date: SessionDate,
  action: ActionText,
  evidence: z.array(EvidencePath).max(4).optional(),
}).strict();
const NextActionOnDisk = NextAction.omit({ evidence: true }).extend({ evidence: z.unknown().optional() });

export interface SessionLogMatch {
  path: string;
  harness?: z.infer<typeof NativeHarness>;
  provider_instance?: string;
  date?: string;
  status?: z.infer<typeof SessionStatus>;
  next?: z.infer<typeof NextAction>;
}

interface SessionQuery {
  session_id: string;
  harness?: z.infer<typeof NativeHarness>;
  provider_instance?: string;
}

function safeLabel(value: string): boolean {
  return !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(value) && findSecrets(value).length === 0;
}

function contentRoot(contentDir: string): string | undefined {
  try {
    return join(realpathSync.native(dirname(contentDir)), basename(contentDir));
  } catch {
    return undefined;
  }
}

/** Work only with regular files reached by their canonical workspace-relative paths. */
function isLocalFile(file: string): boolean {
  try {
    return lstatSync(file).isFile() && relative(file, realpathSync.native(file)) === "";
  } catch {
    return false;
  }
}

function evidenceExists(contentDir: string, ref: string): boolean {
  return isLocalFile(join(contentDir, ...ref.split("/").slice(1)));
}

/** Validate the additive frontmatter fields before an MCP summary or handoff is saved. */
export function sessionContinuityError(contentDir: string, data: Record<string, unknown>): string | undefined {
  if (data.provider_instance !== undefined &&
      (!NativeHarness.safeParse(data.harness).success || !ProviderInstance.safeParse(data.provider_instance).success)) {
    return "provider_instance requires a native harness and a logical name of at most 40 letters, digits, underscores or hyphens";
  }
  if (data.next === undefined) return undefined;
  const next = NextAction.safeParse(data.next);
  if (!next.success) return "next must have a valid date (YYYY-MM-DD), a single-line action (up to 280 characters, with workspace-relative paths), and up to four content-relative evidence paths";
  const root = contentRoot(contentDir);
  if (next.data.evidence?.some((ref) => !root || !evidenceExists(root, ref))) {
    return "next.evidence must refer to existing regular files inside workspace content";
  }
  return undefined;
}

function logHead(file: string): string {
  if (!isLocalFile(file)) return "";
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    if (!fstatSync(fd).isFile()) return "";
    const buf = Buffer.alloc(LOG_HEAD_BYTES);
    return buf.toString("utf8", 0, readSync(fd, buf, 0, buf.length, 0));
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function savedAt(file: string): number {
  try {
    return lstatSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

function field<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function matchFromHead(root: string, path: string, head: string, ids: string[], id: string): SessionLogMatch {
  const data = parseFrontmatter(head) ?? {};
  const legacy = Object.entries(LEGACY_HARNESSES)
    .filter(([key]) => data[key] === id || (Array.isArray(data[key]) && data[key].includes(id)));
  const single = ids.length <= 1;
  const harness = (single ? field(NativeHarness, data.harness) : undefined) ??
    (legacy.length === 1 ? legacy[0][1] : undefined);
  const next = single ? field(NextActionOnDisk, data.next) : undefined;
  const evidence: string[] = [];
  if (next && Array.isArray(next.evidence)) {
    for (const ref of next.evidence.slice(0, 4)) {
      if (field(EvidencePath, ref) && !evidence.includes(ref) && evidenceExists(root, ref)) evidence.push(ref);
    }
  }
  return {
    path,
    harness,
    provider_instance: single && harness ? field(ProviderInstance, data.provider_instance) : undefined,
    date: field(SessionDate, data.date),
    status: single ? field(SessionStatus, data.status) : undefined,
    ...(next ? { next: { date: next.date, action: next.action, ...(evidence.length ? { evidence } : {}) } } : {}),
  };
}

/** The agent a log names for its only session, also one Dodd has no support for ("grok"). */
function agentInHead(head: string, ids: string[]): string | undefined {
  const named = ids.length <= 1 ? parseFrontmatter(head)?.harness : undefined;
  return typeof named === "string" && named.trim() ? named.trim() : undefined;
}

/** When a log was written: the newer of its two dates, and the time the file was saved. */
interface Written { day: string; saved: number }
/** The file times say which log came later. A checkout writes all files within moments: then the days decide. */
const later = (a: Written, b: Written) =>
  a.day === b.day || Math.abs(a.saved - b.saved) > 5 * 60_000 ? a.saved > b.saved : a.day > b.day;

/** What a folder says of one session. `step`: the log that names the next step, which can be older than `match`. */
interface FolderLog { session: string; alone: boolean; match: SessionLogMatch; agent?: string; written: Written; step?: { path: string; written: Written } }

/** Each log that names one of the `wanted` sessions (null: any session), newest folder first. A folder gives one log
 *  per session, the one written last; the interaction log only when no summary or handoff names the session. A log that
 *  names no next step and isn't `complete` (a summary after the handoff, a handoff as 0.66.0 wrote it) keeps the older one. */
function* logMatches(contentDir: string, wanted: ReadonlySet<string> | null, sinceFolder = ""): Generator<FolderLog> {
  const root = contentRoot(contentDir);
  if (!root) return;
  const folders = listSessionFolders(root, { noAliases: true }).sort((a, b) =>
    b.name.localeCompare(a.name) || a.rel.localeCompare(b.rel));
  for (const folder of folders) {
    if (folder.name < sinceFolder) continue;
    const newest = new Map<string, FolderLog>();
    let legacySummaryPath: string | undefined;
    for (const name of SESSION_FILES_WITH_ID) {
      const path = `content/${folder.rel}/${name}`;
      if (path.length > MAX_PATH || !safeLabel(path)) continue;
      const head = logHead(join(folder.abs, name));
      if (!head) continue;
      const ids = sessionIdsInHead(head);
      if (name === "summary.md" && !ids.length) legacySummaryPath = path;
      for (const session of ids) {
        const known = newest.get(session);
        if ((wanted && !wanted.has(session)) || (known && name === "interaction-log.md")) continue;
        const match = matchFromHead(root, legacySummaryPath ?? path, head, ids, session);
        const written = { day: [match.date ?? "", match.next?.date ?? ""].sort()[1], saved: savedAt(join(folder.abs, name)) };
        const log: FolderLog = { session, alone: ids.length === 1, match, agent: agentInHead(head, ids), written, ...(match.next ? { step: { path: match.path, written } } : {}) };
        const [last, before] = !known || later(written, known.written) ? [log, known] : [known, log];
        if (before?.step && before.match.status !== "complete" && last.alone && !last.step && last.match.status !== "complete") {
          last.match.next = before.match.next;
          last.step = before.step;
        }
        newest.set(session, last);
      }
    }
    yield* newest.values();
  }
}

/** The current workspace's logs, one pointer per matching session folder.
 * Provider homes and transcript bodies are outside this lookup. */
export function* findSessionLogs(contentDir: string, query: SessionQuery): Generator<SessionLogMatch> {
  for (const { match } of logMatches(contentDir, new Set([query.session_id]))) {
    if ((!query.harness || query.harness === match.harness) &&
        (!query.provider_instance || query.provider_instance === match.provider_instance)) yield match;
  }
}

export interface SavedNextAction {
  session: string;
  harness?: string;
  next: string;
  /** The day it was recorded. */
  date: string;
  /** When the log that names it was saved, in milliseconds. */
  saved: number;
  path: string;
}

/** A checkout gives old files new times, so the file's time counts until noon of the day after the one the log names (a
 *  session that works past midnight can still name the day it began), then the end of that day. */
function savedBy({ day, saved }: Written): number {
  const end = Date.parse(`${day}T23:59:59.999`);
  return saved - end > 12 * 3_600_000 ? end : saved;
}

/** The next steps that the session folders of the last `days` days leave open, newest first. The log written last speaks
 *  for its folder and for its session: what an older one still names is done or replaced once a later one is `complete`
 *  or names another step. `finished`: the sessions whose last log says `complete`, with the time it was saved. */
export function savedNextActions(contentDir: string, now: Date = new Date(), days = 14): { open: SavedNextAction[]; finished: Map<string, number> } {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const logs = [...logMatches(contentDir, null, since)].sort(({ written: a }, { written: b }) => (later(a, b) ? -1 : later(b, a) ? 1 : 0));
  const seen = new Set<string>();
  const open: SavedNextAction[] = [], finished = new Map<string, number>();
  for (const { session, match: { path, harness, status, next }, written, step } of logs) {
    if (!next && status !== "complete") continue;
    const folder = dirname(path);
    if (!seen.has(session) && status === "complete") finished.set(session, savedBy(written));
    else if (!seen.has(folder) && !seen.has(session) && next && step) {
      open.push({ session, ...(harness ? { harness } : {}), next: next.action, date: next.date, saved: savedBy(step.written), path: step.path });
    }
    seen.add(folder).add(session);
  }
  return { open, finished };
}

/** The harness the session logs record for each of these sessions, in one pass; the ones no log names are left out. One
 *  Dodd has no support for counts only when no log names a supported one. A session no log names costs a look at every
 *  session folder. */
export function sessionLogHarnesses(contentDir: string, sessionIds: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  const wanted = new Set(sessionIds);
  if (!wanted.size) return found;
  const unsupported = new Map<string, string>();
  for (const { session: id, match, agent } of logMatches(contentDir, wanted)) {
    if (match.harness) { if (!found.has(id)) found.set(id, match.harness); }
    else if (agent && !unsupported.has(id)) unsupported.set(id, agent);
    if (found.size === wanted.size) break;
  }
  return new Map([...unsupported, ...found]);
}
