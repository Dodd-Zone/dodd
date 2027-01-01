// session_log_write: a session writes its own log into the workspace from any working
// folder (a .wt worktree of another repo, a Desktop worktree of the workspace, Codex,
// Antigravity), through the MCP server's DODD_HOME (T-0118, docs/tasks-and-mcp.md,
// "Session logs"). The folder comes from @dodd/lessons session-home.mjs, the same
// resolver the checkpoint hook uses. Only the four log files of a session folder can be
// written (the checkpoint goes to the session's local .dodd/sessions/<id>/ instead), and
// a text holding a credential is refused.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { z } from "zod";
import { HEADER_TOO_LARGE, isHeaderTooLarge } from "@dodd/core-lib/frontmatter";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { localDate } from "@dodd/core-lib/local-date";
import { checkpointFile, findSecrets, GENERAL_MISSION, GENERAL_MISSION_README, isWritableSessionFolder, newIdeasHeldBack, newSessionFolderName, parseFrontmatter, parseHome, parseLog, resolveSessionHome, SESSION_ID_KEYS, sessionIdsInHead, validateLog } from "@dodd/lessons";
import { findSessionLogs, isLockFault, isSessionId, NativeHarness, ProviderInstance, sessionContinuityError, stateDirOf, StoreBusyError, withStoreWrite, type SessionLogMatch } from "@dodd/tasks";

/** The file each kind writes, and its size cap in bytes. */
export const LOG_KINDS = {
  summary: { file: "summary.md", max: 64 * 1024 },
  handoff: { file: "handoff.md", max: 64 * 1024 },
  checkpoint: { file: "checkpoint.md", max: 12 * 1024 },
  "interaction-log": { file: "interaction-log.md", max: 64 * 1024 },
  learnings: { file: "learnings.md", max: 64 * 1024 },
} as const;
export type LogKind = keyof typeof LOG_KINDS;

const SESSION_FIND_MAX_CHARS = 4000;
const SESSION_FIND_MAX_MATCHES = 3;

function ok(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}
function fail(message: string, extra: Record<string, unknown> = {}): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: message, ...extra }, null, 2) }] };
}

/** Put the caller's id into the frontmatter when the line reader every walker uses does not see
 *  it there; a text without frontmatter gets one, also when it opens with a rule that nothing closes.
 *  A key that is already there is not repeated, which would break the YAML: with both keys taken the
 *  text comes back as it is, and the caller has to check. Returns the new text. */
export function withSessionId(text: string, sessionId: string): string {
  if (sessionIdsInHead(text).includes(sessionId)) return text;
  if (!/^---\r?\n[\s\S]*?\r?\n---/.test(text)) return `---\nsession_id: ${sessionId}\n---\n\n${text}`;
  const taken = parseFrontmatter(text) ?? {};
  const row = !("session_id" in taken) ? `session_id: ${sessionId}` : !("session_ids" in taken) ? `session_ids: [${sessionId}]` : null;
  return row ? text.replace(/^---\r?\n/, (m) => `${m}${row}\n`) : text;
}

/** Whether the frontmatter of a sent text is above the limit for its size. Broken YAML is no reason to refuse one: an
 *  unreadable old log is carried over with it (wouldDrop). Any other first line gets a frontmatter of its own (withSessionId). */
const tooLarge = (text: string) => /^---\r?\n/.test(text) && isHeaderTooLarge(text);

/** The first part of `rel` (content-relative) that does not lead where it says, or null: a link,
 *  which could send the log outside content/ or into another mission, or (on Windows) a short name
 *  or a stream suffix in place of the folder's name. Parts that do not exist yet are fine: they are
 *  created as plain folders. `contentDir` itself may be a link. */
function linkedPart(contentDir: string, rel: string): { path: string; link: boolean } | null {
  const parts = rel.split("/");
  let dir = realpathSync.native(contentDir);
  for (let i = 0; i < parts.length; i++) {
    const at = join(dir, parts[i]);
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return null;
    let real: string | null = null;
    try { real = realpathSync.native(at); } catch { /* a link to nothing */ }
    // Compared as paths, so on Windows another letter case is not a link.
    if (real === null || relative(at, real)) return { path: `content/${parts.slice(0, i + 1).join("/")}`, link: stat.isSymbolicLink() };
    dir = at;
  }
  return null;
}

const lines = (t: string) => t.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");

const ANY_ID_KEY = new RegExp(SESSION_ID_KEYS.join("|"));

/** For frontmatter that does not parse as YAML: are its plain `key: <id>` rows all that can name a
 *  session? No other row holds an id key (indented, quoted, `key :`), and nothing hangs below a
 *  plain one (list rows, a continued value): only the next key or the end follows it. */
function onlyPlainRowsName(block: string): boolean {
  const rows = block.split("\n").filter((row) => !/^\s*(#|$)/.test(row));
  return rows.every((row, i) => SESSION_ID_KEYS.some((key) => row.startsWith(`${key}:`))
    ? i + 1 === rows.length || /^[A-Za-z_][\w-]*:(\s|$)/.test(rows[i + 1])
    : !ANY_ID_KEY.test(row));
}

/** The session ids a log's frontmatter names, and whether every one could be read. Read both ways:
 *  the line reader every walker uses, and as YAML, which also takes a list written without indent,
 *  over several lines or with comments. Where the YAML is broken, the list counts as read in full
 *  only when plain `key: <id>` rows are all that can name a session. */
function namedSessions(text: string): { ids: string[]; complete: boolean; frontmatter: boolean } {
  const data = parseFrontmatter(text);
  const block = data ? undefined : /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)?.[1];
  const rows = data
    ? SESSION_ID_KEYS.flatMap((key) => [data[key] ?? []].flat()).map(String)
    : (block ?? "").split("\n")
        .flatMap((row) => SESSION_ID_KEYS.filter((key) => row.startsWith(`${key}:`)).map((key) => row.slice(key.length + 1).trim().replace(/^(["'])(.*)\1$/, "$2")));
  const ids = [...new Set([...sessionIdsInHead(text), ...rows.filter(isSessionId)])];
  const nothingElse = data !== null || (block !== undefined && onlyPlainRowsName(block));
  return { ids, complete: ids.length > 0 && rows.every(isSessionId) && nothingElse, frontmatter: data !== null };
}

/** The bytes of the log that is there, or null. */
const logBytes = (file: string) => (existsSync(file) ? readFileSync(file) : null);

/** What a log's text is recognised by: a change by hand counts like one by a session. */
const versionOf = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);

/** How a refusal ends that a second call can answer: agents without the workspace's files read the log with `content_read`. */
const WITH_VERSION = "with the `version` below as `if_version`";
const READ_IT = `Read it (\`content_read\` shows it, too), carry over what is still needed, and save again ${WITH_VERSION}`;

/** Why `text` must not replace a log its writer has not read, or null. The writer names the version it has read, or names
 *  none and sends a text that holds the whole old one, frontmatter included. Bytes that aren't UTF-8 can't be held by a text. */
function unread(bytes: Buffer, text: string, sent: string, ifVersion: string | undefined): string | null {
  if (ifVersion === versionOf(bytes)) return null;
  if (ifVersion) return `has changed since the version you name. ${READ_IT}`;
  const old = bytes.toString("utf8");
  const kept = lines(old).trim();
  if (kept && Buffer.from(old).equals(bytes) && (lines(text).includes(kept) || lines(sent).includes(kept))) return null;
  return `is there already, and your text doesn't hold all of it, header included. ${READ_IT}`;
}

/** Why the summary or handoff at `file` must not be replaced with `text`, or null. One file can
 *  cover several sessions, so a new text has to name every session the old one names. When the old
 *  one's sessions cannot all be read, it can be anyone's: the new text also has to hold all of its
 *  body, or the whole old text when its frontmatter cannot be told from its body. That is looked for
 *  in the text as it was `sent` too: a `session_id` row added inside it takes nothing away. */
function wouldDrop(bytes: Buffer, text: string, sent: string, sessionId: string): { why: string; extra: Record<string, unknown> } | null {
  const old = lines(bytes.toString("utf8"));
  const next = lines(text);
  const has = namedSessions(old);
  const named = new Set(namedSessions(next).ids);
  const missing = has.ids.filter((id) => id !== sessionId && !named.has(id));
  if (missing.length) {
    return { why: "covers sessions your text does not name. Read it, carry over its content, list those sessions and your own in `session_ids: [<id>, <id>]` in the frontmatter, and write again " + WITH_VERSION, extra: { missing_sessions: missing } };
  }
  if (has.complete) return null;
  const kept = (has.frontmatter ? old.replace(/^---\n[\s\S]*?\n---/, "") : old).trim();
  return next.includes(kept) || lines(sent).includes(kept)
    ? null
    : { why: `does not say in a readable way which sessions it covers, so it can be any session's log. Read it and write again ${WITH_VERSION}, and with ${has.frontmatter ? "everything below its frontmatter kept unchanged in your text" : "new frontmatter first, naming your session and any it mentions in `session_ids: [<id>, <id>]`, and below that its whole text, the first lines included, unchanged"}. If this tool refuses that text (too long, or it looks like a credential), the file has to be edited by hand`, extra: {} };
}

export interface SessionLogArgs {
  session_id: string;
  kind: LogKind;
  content: string;
  home?: string;
  slug?: string;
  task?: string;
  date?: string;
  dry_run?: boolean;
  if_version?: string;
}

/** The tool's work, without the MCP wrapper (the selftest calls it directly). One save at a time: from choosing the folder
 *  until the log is in it no other one looks, or it would find a folder that doesn't say yet whose it is. */
export function writeSessionLog(workspaceRoot: string, given: SessionLogArgs, now = new Date()): CallToolResult {
  if (given.dry_run) return saveLog(workspaceRoot, given, now);
  try {
    return withStoreWrite(stateDirOf(join(workspaceRoot, "content")), "session log", () => saveLog(workspaceRoot, given, now));
  } catch (e) {
    if (e instanceof StoreBusyError) return fail(`${e.message} Nothing was written.`);
    if (isLockFault(e)) return saveLog(workspaceRoot, given, now, ["the lock that lets saves take turns can't be used (.dodd/run/session-log-writes.sqlite): a save by another session at the same moment could replace this one, so read the log once more"]); // a log is worth more than its turn
    throw e;
  }
}

function saveLog(workspaceRoot: string, given: SessionLogArgs, now: Date, notes: string[] = []): CallToolResult {
  const a = { ...given, content: (given.content ?? "").replace(/^\uFEFF/, ""), task: given.task?.toUpperCase() };
  if (!isSessionId(a.session_id)) return fail("session_id is not a session id (CLAUDE_CODE_SESSION_ID, the Codex thread id or the Antigravity conversation id)");
  const kind = LOG_KINDS[a.kind];
  if (!kind) return fail(`kind must be one of ${Object.keys(LOG_KINDS).join(", ")}`);
  const bytes = Buffer.byteLength(a.content ?? "", "utf8");
  if (!bytes) return fail("content is empty");
  if (bytes > kind.max) return fail(`content is ${bytes} bytes; ${a.kind} takes at most ${kind.max}`);

  // Credentials: a token shape refuses the write. A credential-named key with a real-looking
  // value is only a warning (design notes and examples trip it); placeholders are not findings.
  const findings = findSecrets(a.content);
  const tokens = findings.filter((f) => f.kind === "secret");
  if (tokens.length) {
    return fail("the text holds what looks like a credential: rewrite it without the value and write again", {
      findings: tokens.slice(0, 10).map((f) => `line ${f.line}: ${f.rule}`),
    });
  }
  const keyValues = findings.filter((f) => f.kind === "key-value").map((f) => `line ${f.line}: a credential-named key with a value; check it is not a real one`);

  // The limit for its size holds for the text as it was sent, and with the session's row.
  if (tooLarge(a.content)) return fail(`the frontmatter can't be read: ${HEADER_TOO_LARGE}. Nothing was written`);
  // The session id in the frontmatter must be this session's.
  const { ids } = namedSessions(lines(a.content));
  if (ids.length && !ids.includes(a.session_id)) return fail(`the frontmatter names another session (${ids[0].slice(0, 8)}…), not ${a.session_id.slice(0, 8)}…`);
  const text = withSessionId(a.content, a.session_id);
  if (tooLarge(text)) return fail(`the frontmatter can't be read once your session is in it: ${HEADER_TOO_LARGE}. Nothing was written`);
  // The folder lookup reads ids line by line: a log it cannot find the caller in would lose its session.
  if (!sessionIdsInHead(text).includes(a.session_id)) {
    return fail(`your session id cannot be found in the frontmatter the way logs are looked up: put \`session_id: ${a.session_id}\` on a row of its own, and any other sessions in \`session_ids: [<id>, <id>]\``);
  }

  // Schema: a lean summary (schema: 3) and a full interaction log (schema: 2) are validated.
  const warnings: string[] = [...notes, ...keyValues];
  const parsed = parseLog(text);
  if (a.kind === "summary" || a.kind === "handoff") {
    const data = parsed.frontmatter as Record<string, unknown>;
    if (data.next !== undefined || data.provider_instance !== undefined) {
      const trackedIds = sessionIdsInHead(text);
      if (trackedIds.length !== 1 || trackedIds[0] !== a.session_id) {
        return fail("continuity metadata requires one session id");
      }
      const invalid = sessionContinuityError(join(workspaceRoot, "content"), data);
      if (invalid) return fail(invalid);
    }
  }
  const declared = Number((parsed.frontmatter as Record<string, unknown>).schema);
  if ((a.kind === "summary" && declared === 3) || (a.kind === "interaction-log" && declared === 2)) {
    const v = validateLog(parsed);
    if (v.errors.length) return fail("the log does not pass its schema", { errors: v.errors });
    warnings.push(...v.warnings);
  } else if (a.kind === "summary" && !declared) warnings.push("no schema: 3 in the frontmatter: the summary is read as prose only (no friction list reaches the intake)");

  // The checkpoint is local machine state, never in content/ (owner decision Q9).
  if (a.kind === "checkpoint") {
    const file = checkpointFile(workspaceRoot, a.session_id);
    const result = {
      path: relative(workspaceRoot, file).replace(/\\/g, "/"),
      replaced: existsSync(file),
      note: "the checkpoint is local and never committed: fold what matters into summary.md when you log the session",
    };
    if (a.dry_run) return ok({ dry_run: true, ...result });
    mkdirSync(dirname(file), { recursive: true });
    writeFileAtomic(file, text);
    return ok(result);
  }

  const home = resolveSessionHome(workspaceRoot, { sessionId: a.session_id, home: a.home ?? null, task: a.task ?? null });
  if (a.home && !parseHome(a.home)) {
    return fail("home must be missions/<mission> and exist", { home: a.home });
  }
  if (home.elsewhere) {
    return fail("this session is already logged in another mission. Without home the log goes to that folder. A file of this kind there is replaced only with its version, which the next answer names: read that file and carry over its content (a summary or handoff that names other sessions must keep naming them)", { home: a.home, session_folder: `content/${home.elsewhere.rel}` });
  }
  const contentDir = join(workspaceRoot, "content");
  // The general mission is created on first use; any other home must exist.
  const general = home.home === `missions/${GENERAL_MISSION}`;
  const generalReadme = join(contentDir, "missions", GENERAL_MISSION, "README.md");
  if (!general && !existsSync(join(contentDir, ...home.home.split("/")))) return fail(`the home ${home.home} does not exist`);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(a.date ?? "") ? (a.date as string) : localDate(now);
  const folderRel = home.folder ? home.folder.rel : `${home.sessions}/${newSessionFolderName(contentDir, home.sessions, { date, slug: a.slug ?? null, sessionId: a.session_id })}`;
  if (!isWritableSessionFolder(folderRel)) return fail(`not a session folder: ${folderRel}`);
  const folderAbs = join(contentDir, ...folderRel.split("/"));
  /** Another session took the folder's name since it was chosen: its log stays, this one gets the next free name. */
  const again = () => saveLog(workspaceRoot, a, now, notes);
  if (!home.folder && existsSync(folderAbs)) return again();
  const fileAbs = join(folderAbs, kind.file);
  const fileRel = `${folderRel}/${kind.file}`;
  const refuseLink = () => {
    const link = linkedPart(contentDir, fileRel);
    if (!link) return null;
    if (!link.link) return fail("the home is not named as the folder is on disk (a short name or a stream suffix, say): use the name as it is listed; nothing was written", { name: link.path });
    if (link.path === `content/${fileRel}`) return fail("the log's path goes through a link; nothing was written. Replace the linked file with a real one", { link: link.path });
    const recorded = home.folder ? ". The folder that records this session is behind it" : "";
    return fail(`the log's path goes through a link; nothing was written${recorded}. Name a mission without a link as \`home\`, or replace the link with a real folder`, { link: link.path });
  };
  const linked = refuseLink();
  if (linked) return linked;

  // Only these two are read by the intake (above, "Schema").
  if ((a.kind === "summary" && declared === 3) || a.kind === "interaction-log") {
    try {
      const over = newIdeasHeldBack(workspaceRoot, fileRel, parsed, { now: now.getTime() });
      if (over) warnings.push(over);
    } catch { /* a queue that can't be read never stops a log; the intake job reports it */ }
  }

  const before = logBytes(fileAbs);
  if (before) {
    if (isHeaderTooLarge(before.toString("utf8"))) {
      return fail(`the log that is there can't be read: ${HEADER_TOO_LARGE}. Nothing was changed: shorten its header by hand, then write again`, { file: `content/${fileRel}` });
    }
    if (a.kind === "interaction-log") {
      const old = sessionIdsInHead(before.toString("utf8"));
      if (old.length && !old.includes(a.session_id)) return fail(`${kind.file} there belongs to another session`);
    }
    if (a.kind === "summary" || a.kind === "handoff") {
      const drop = wouldDrop(before, text, a.content, a.session_id);
      if (drop) return fail(`content/${fileRel} ${drop.why}; nothing was changed`, { file: `content/${fileRel}`, version: versionOf(before), ...drop.extra });
    }
    const why = unread(before, text, a.content, a.if_version);
    if (why) return fail(`content/${fileRel} ${why}. Nothing was changed`, { file: `content/${fileRel}`, version: versionOf(before) });
  }
  const result = {
    path: `content/${folderRel}/${kind.file}`,
    folder: `content/${folderRel}`,
    created: !home.folder,
    replaced: before !== null,
    ...(general && !existsSync(generalReadme) ? { created_mission: `content/missions/${GENERAL_MISSION}/README.md` } : {}),
    why: home.why,
    ...(warnings.length ? { warnings } : {}),
    next: `commit it: node <core>/ops/scripts/commit-content.mjs --paths content/${folderRel}${a.task ? ` --task ${a.task}` : ""}`,
  };
  if (a.dry_run) return ok({ dry_run: true, ...result });
  if (home.folder) mkdirSync(folderAbs, { recursive: true });
  else {
    mkdirSync(dirname(folderAbs), { recursive: true });
    try {
      mkdirSync(folderAbs);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") return again();
      throw e;
    }
  }
  const linkedSince = refuseLink(); // a folder swapped for a link since the first check
  if (linkedSince) return linkedSince;
  try {
    if (general && !existsSync(generalReadme)) writeFileAtomic(generalReadme, GENERAL_MISSION_README);
    // An editor doesn't wait for the turn: look once more, just before the write.
    const since = logBytes(fileAbs);
    if (since && !(before && since.equals(before))) {
      return fail(`content/${fileRel} was changed by another program at this moment. ${READ_IT}. Nothing was changed`, { file: `content/${fileRel}`, version: versionOf(since) });
    }
    writeFileAtomic(fileAbs, text);
    return ok({ ...result, replaced: since !== null, version: versionOf(text) });
  } catch (e) {
    if (!home.folder) try { rmdirSync(folderAbs); } catch { /* not empty, or not to be removed: it stays */ }
    throw e;
  }
}

/** What session_log_write takes. `dodd log write` checks its options against the same. */
export const SESSION_LOG_INPUT = {
  session_id: z.string().describe("This session's id: CLAUDE_CODE_SESSION_ID, the Codex thread id, or the Antigravity conversation id."),
  kind: z.enum(["summary", "handoff", "checkpoint", "interaction-log", "learnings"]),
  content: z.string().describe("The whole file, frontmatter included."),
  home: z.string().optional().describe("missions/<mission>, when the session has no folder yet. Refused when the session already has a folder in another mission."),
  slug: z.string().optional().describe("2-4 words for a new folder's name (YYYY-MM-DD-<slug>); default s-<first 8 of the id>."),
  task: z.string().regex(/^[Tt]-\d{4,}$/).optional().describe("The task the session worked on; its links pick the home."),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("The date for a new folder's name (default today)."),
  dry_run: z.boolean().optional().describe("Say where it would write and what the checks found, and write nothing."),
  if_version: z.string().optional().describe("To replace a log: the `version` from your last save, or from the refusal after you have read the file."),
};

/** The tool's answer: writeSessionLog, and whatever goes wrong there as a refusal. `dodd log write` calls it, too. */
export function sessionLogWrite(workspaceRoot: string, args: SessionLogArgs): CallToolResult {
  try {
    return writeSessionLog(workspaceRoot, args);
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function registerSessionLogTools(server: McpServer, workspaceRoot: string, contentDir: string): void {
  server.registerTool(
    "session_find",
    {
      title: "Find a workspace session log",
      description: "Look up an exact session id in this workspace. Returns summary or handoff pointers, status and dated next action when recorded. Native transcripts are unavailable through this tool.",
      inputSchema: {
        session_id: z.string().refine(isSessionId).describe("Full id from a saved session log."),
        harness: NativeHarness.optional(),
        provider_instance: ProviderInstance.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    (query) => {
      const result = {
        session_id: query.session_id,
        native_transcript: "unsupported",
        matches: [] as SessionLogMatch[],
        more: false,
      };
      for (const match of findSessionLogs(contentDir, query)) {
        if (result.matches.length === SESSION_FIND_MAX_MATCHES) {
          result.more = true;
          break;
        }
        result.matches.push(match);
        if (JSON.stringify(ok(result)).length > SESSION_FIND_MAX_CHARS) {
          result.matches.pop();
          result.more = true;
          break;
        }
      }
      return ok(result);
    },
  );

  server.registerTool(
    "session_log_write",
    {
      description:
        "Write this session's log into the Dodd workspace from any working folder (a worktree, Codex, Antigravity): " +
        "kind summary (the lean log: summary.md with schema: 3), handoff, checkpoint, interaction-log or learnings (the full log, on request). " +
        "In a summary: a mistake that a shown lesson already names happened again? Give it a friction signal with recurrence-of: <the lesson's folder name>. " +
        "The folder is found for you: in the home you name (missions/<m>), else the one that already records this session, " +
        "else the session's task (its links), else its parent session's home, else content/missions/general/sessions/ (the general mission, created when missing). " +
        "A checkpoint (a save before /compact, for harnesses without the hook) goes to the session's local .dodd/sessions/<id>/checkpoint.md, never into content/. " +
        "A summary or handoff that names other sessions is replaced only by a text that names them all: read it, carry over its content and list them in session_ids. " +
        "A log that is there is replaced only by a call that names the version it has read (if_version), or by a text that holds all of the old one, frontmatter included. " +
        "The text is checked for credentials (refused, with the line, never the value) and against its schema; session_id is added to the frontmatter when missing. " +
        "Summary and handoff frontmatter can include harness, provider_instance and next (date, action, optional evidence paths) for session_find. " +
        "Nothing is committed: run commit-content.mjs on the returned folder.",
      inputSchema: SESSION_LOG_INPUT,
    },
    async (a) => sessionLogWrite(workspaceRoot, a),
  );
}
