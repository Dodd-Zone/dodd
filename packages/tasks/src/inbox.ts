// The brain dump: unstructured notes in content/inbox/, one file each, written
// the moment they are captured. Triage (turning notes into tasks) happens later,
// by an agent the user runs; this module captures, lists and archives. An
// archived note moves to inbox/triaged/<YYYY-MM>/ with what it became, so the
// inbox holds only what is still to triage.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { join, resolve, sep } from "node:path";
// The subpath, not the index: the index also loads better-sqlite3, which the
// MCP server has no use for.
import { HeaderTooLargeError } from "@dodd/core-lib/frontmatter";
import { FileChangedError, removeRetrying, replaceFile, stillHolds, writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { NotUtf8Error, readToWrite } from "@dodd/core-lib/read-to-write";
import { joinFrontmatter, localDate, rewriteFrontmatter, slugify, splitFrontmatter } from "./format.ts";
import { recordActivity, stateDirOf } from "./activity.ts";
import { overSaves, StoreBusyError, withStoreWrite } from "./write-lock.ts";

export interface InboxNote {
  /** Content-relative id, e.g. "inbox/2026-10-22-call-the-vendor.md". */
  id: string;
  title: string;
  text: string;
  captured: string;
  mtime: number;
}

const MAX = 20_000;
const TITLE_MAX = 80;
const SLUG_SOURCE = 30;
const SLUG_MAX = 40;

/** "name: the rest" — a short name before a colon that is followed by a space
 *  or the end of the line. "https://x", "C:\dir" and "10:30 standup" do not
 *  split: their colon is followed by something else. */
const NAME_SPLIT = /^([^\n:]{1,80}):(?=[ \t]|\n|$)[ \t]*/;

/** Cut at a word boundary, with "…" when anything was cut. */
function cutAtWord(s: string, max: number, ellipsis = true): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf(" ");
  const out = (at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[\s.,;:!?-]+$/, "");
  return ellipsis ? `${out}…` : out;
}

export interface CaptureParts {
  title: string;
  /** Everything that is not in the title; "" only when the title is the whole note. */
  body: string;
  /** The file name, without the date prefix and ".md". */
  slug: string;
}

/** How a captured text becomes a note. With "name: rest" the name is the title
 *  and the slug and the rest is the body ("test file: call Ann" -> title "test
 *  file", slug "test-file", body "call Ann"). Without one the first line,
 *  shortened, is the title, its first 30 characters the slug, and the whole
 *  text the body. Nothing is ever dropped: title and body together give back
 *  the text. A name with no Latin letters or digits gets "note-HHMM". */
export function captureParts(text: string, now: Date = new Date()): CaptureParts {
  const clean = text.replace(/\r\n/g, "\n").trim();
  const fallback = `note-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  const m = NAME_SPLIT.exec(clean);
  if (m && m[1].trim()) {
    const name = m[1].replace(/^#+\s*/, "").trim();
    return { title: name, body: clean.slice(m[0].length).trim(), slug: slugify(name, SLUG_MAX, fallback) };
  }
  const firstLine = clean.split("\n")[0].replace(/^#+\s*/, "").trim();
  const title = cutAtWord(firstLine, TITLE_MAX);
  return {
    title,
    body: clean === title ? "" : clean,
    slug: slugify(cutAtWord(firstLine, SLUG_SOURCE, false), SLUG_MAX, fallback),
  };
}

/** The note's whole text, as triage reads it: the title is part of it when
 *  the body does not already start with it (a "name: rest" capture). */
function noteText(title: string, body: string): string {
  const b = body.trim();
  if (!b) return title;
  const head = title.replace(/…$/, "");
  return b.startsWith(head) ? b : `${title}: ${b}`;
}

/** A new note exists nowhere else yet, so it waits longer for its turn than an edit of something that is stored. */
const CAPTURE_WAIT_MS = 2000;

/** Save a note (see captureParts for how it is named). Returns it as written. Under the lock: two programs that capture the same words at
 *  the same moment would take the same name, and one note would replace the other. */
export function captureNote(contentDir: string, text: string, source?: string, project?: string): InboxNote {
  return withStoreWrite(stateDirOf(contentDir), "task", () => captureLocked(contentDir, text, source, project), CAPTURE_WAIT_MS);
}

function captureLocked(contentDir: string, text: string, source?: string, project?: string): InboxNote {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) throw new Error("nothing to capture");
  if (clean.length > MAX) throw new Error(`note is longer than ${MAX} characters`);
  const now = new Date();
  const { title, body, slug } = captureParts(clean, now);
  const dir = join(contentDir, "inbox");
  const base = `${localDate(now)}-${slug}`;
  let name = `${base}.md`;
  // Nor the name of one that was archived or deleted today: a page that still shows that one would act on this one.
  const folders = [dir, join(dir, "triaged", localDate(now).slice(0, 7)), join(contentDir, ".trash", "inbox")];
  for (let i = 2; folders.some((folder) => existsSync(join(folder, name))); i++) name = `${base}-${i}.md`;
  const captured = now.toISOString();
  writeFileAtomic(
    join(dir, name),
    joinFrontmatter({ title, type: "inbox", captured, ...(source ? { source } : {}), ...(project ? { project } : {}) }, body ? `${body}\n` : ""),
  );
  recordActivity(stateDirOf(contentDir), { kind: "inbox.captured", ref: `inbox/${name}`, title, detail: source, href: "/library?view=inbox", captured });
  return { id: `inbox/${name}`, title, text: noteText(title, body), captured, mtime: now.getTime() };
}

/** A file in the inbox that could not be read: named, never dropped without a word. */
export interface SkippedNote {
  /** Content-relative id, e.g. "inbox/2026-12-12-ledger.md". */
  id: string;
  /** Why, in the reader's words (a YAML message for a hand-written note). */
  reason: string;
}

/** Every readable note in the inbox, newest captured first (the order of the dates the Inbox shows), and the files that were skipped.
 *  One note a person wrote by hand (an unquoted colon in its title, say) must not
 *  hide the rest, so a file that cannot be read is skipped on its own and reported. */
export function readNotes(contentDir: string): { notes: InboxNote[]; skipped: SkippedNote[] } {
  const dir = join(contentDir, "inbox");
  if (!existsSync(dir)) return { notes: [], skipped: [] };
  const notes: InboxNote[] = [];
  const skipped: SkippedNote[] = [];
  for (const f of readdirSync(dir).filter((name) => name.endsWith(".md")).sort()) {
    const p = join(dir, f);
    try {
      const { data, body } = splitFrontmatter(readFileSync(p, "utf8"));
      const title = titleOf({ data, body }, f);
      notes.push({ id: `inbox/${f}`, title, text: noteText(title, body), captured: String(data.captured ?? ""), mtime: statSync(p).mtimeMs });
    } catch (e) {
      skipped.push({ id: `inbox/${f}`, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { notes: notes.sort(newestFirst), skipped };
}

/** When a note was captured, as the Inbox shows it: its `captured` date, else the file's modification time (B15). */
export function noteTime(n: Pick<InboxNote, "captured" | "mtime">): number {
  const t = Date.parse(n.captured);
  return Number.isFinite(t) ? t : n.mtime;
}

/** Newest capture first; a tie goes to the later file name, so the order never changes between reads. */
function newestFirst(a: InboxNote, b: InboxNote): number {
  return noteTime(b) - noteTime(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/** Every readable note in the inbox, newest first (see readNotes for the ones skipped). */
export function listNotes(contentDir: string): InboxNote[] {
  return readNotes(contentDir).notes;
}

const NOTE_ID = /^inbox\/([^/\\]+\.md)$/;

export class InboxNoteNotFoundError extends Error {
  /** `unread`: the processed notes that can't be read, so it may be one of them. */
  constructor(public readonly noteId: string, unread: string[] = []) {
    super(`no inbox note ${noteId}${unread.length ? `, unless it is a processed one that can't be read: ${unread[0]}${unread.length > 1 ? ` and ${unread.length - 1} more` : ""}` : ""}`);
    this.name = "InboxNoteNotFoundError";
  }
}

/** The file of an inbox note id ("inbox/<name>.md"), or an error for anything
 *  else (another folder, a path that climbs out). */
function notePath(contentDir: string, noteId: string): { name: string; file: string } {
  const m = NOTE_ID.exec(noteId);
  if (!m) throw new InboxNoteNotFoundError(noteId);
  const file = join(contentDir, "inbox", m[1]);
  if (!existsSync(file)) throw new InboxNoteNotFoundError(noteId);
  return { name: m[1], file };
}

// --- reading and editing one note (the Library's inbox editor) ---

/** Set when the note is written; shown, never edited. */
const FIXED_FIELDS = new Set(["title", "type", "captured"]);
const FIELD_KEY = /^[a-z][a-z0-9_-]{0,40}$/i;

export interface InboxNoteDoc {
  id: string;
  /** The file name without ".md": what [[links]] by name use. */
  name: string;
  title: string;
  /** Frontmatter, title included. */
  fields: Record<string, unknown>;
  body: string;
  mtime: number;
}

export interface InboxNotePatch {
  /** A new file name (slugified; ".md" is added). */
  name?: string;
  title?: string;
  body?: string;
  /** Frontmatter to set (a string) or remove (null); title, type and captured are not editable here. */
  fields?: Record<string, string | null>;
}

/** Someone else changed the note after the caller read it. */
export class InboxNoteConflictError extends Error {
  constructor(public readonly noteId: string) {
    super(`note ${noteId} changed since it was read`);
    this.name = "InboxNoteConflictError";
  }
}

export class InboxNoteInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InboxNoteInvalidError";
  }
}

export function readNote(contentDir: string, noteId: string): InboxNoteDoc {
  const { name, file } = notePath(contentDir, noteId);
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"));
  return {
    id: `inbox/${name}`,
    name: name.replace(/\.md$/, ""),
    title: String(data.title ?? name.replace(/\.md$/, "")),
    fields: data,
    body: body.replace(/^\n+/, "").trimEnd(),
    mtime: statSync(file).mtimeMs,
  };
}

/** The text that the first run of a change read. */
interface FirstLook { raw?: string }

/** A note's text, to change or move it. An editor may empty the file before it writes the new text: a note that had a
 *  text in the first run and has none now is at such a moment, so the change waits instead of taking the empty one. */
function lookAgain(file: string, id: string, first: FirstLook): string {
  const raw = readToWrite(file, `content/${id}`);
  if (first.raw?.trim() && !raw.trim()) throw new FileChangedError(file);
  first.raw ??= raw;
  return raw;
}

/** Edit a note: title, body, frontmatter, and its file name. A rename writes
 *  the new file before removing the old one (a crash leaves a duplicate, never
 *  a lost note). `ifMtime` (the mtime the caller read) turns a concurrent edit
 *  into InboxNoteConflictError. Returns the note as written (its id changes
 *  with its name). */
export function updateNote(contentDir: string, noteId: string, patch: InboxNotePatch, ifMtime?: number): InboxNoteDoc {
  const first: FirstLook = {};
  return alone(contentDir, () => overSaves("task", () => updateLocked(contentDir, noteId, patch, ifMtime, first)));
}

function updateLocked(contentDir: string, noteId: string, patch: InboxNotePatch, ifMtime: number | undefined, first: FirstLook): InboxNoteDoc {
  const { name: oldName, file } = notePath(contentDir, noteId);
  const before = first.raw;
  const raw = lookAgain(file, noteId, first);
  if (ifMtime !== undefined && Math.abs(statSync(file).mtimeMs - ifMtime) > 1) throw new InboxNoteConflictError(noteId);
  const { data, body: oldBody } = splitFrontmatter(raw);
  // The new text was written for the one that the first run read, not for what an editor saved since.
  if (patch.body !== undefined && before !== undefined && splitFrontmatter(before).body !== oldBody) throw new InboxNoteConflictError(noteId);
  const fields: Record<string, unknown> = { ...data };
  const changed: string[] = []; // the words of the log line, as older versions read them
  const what: string[] = []; // the same as a list that can't be misread
  const note = (field: string, said = field) => {
    what.push(field);
    changed.push(said);
  };

  if (patch.title !== undefined) {
    const t = patch.title.replace(/\s+/g, " ").trim();
    if (!t) throw new InboxNoteInvalidError("the title cannot be empty");
    if (t.length > 200) throw new InboxNoteInvalidError("the title is longer than 200 characters");
    if (t !== fields.title) note("title");
    fields.title = t;
  }
  for (const [k, v] of Object.entries(patch.fields ?? {})) {
    if (!FIELD_KEY.test(k)) throw new InboxNoteInvalidError(`"${k}" is not a property name (letters, digits, - and _)`);
    if (FIXED_FIELDS.has(k)) throw new InboxNoteInvalidError(`"${k}" cannot be changed here`);
    if (v === null) {
      if (k in fields) note(`property:${k}`, k);
      delete fields[k];
    } else {
      const s = String(v).slice(0, 2000);
      if (fields[k] !== s) note(`property:${k}`, k);
      fields[k] = s;
    }
  }
  let body = oldBody.replace(/^\n+/, "");
  if (patch.body !== undefined) {
    const b = patch.body.replace(/\r\n/g, "\n").trimEnd();
    if (b.length > MAX) throw new InboxNoteInvalidError(`the note is longer than ${MAX} characters`);
    if (b !== body.trimEnd()) note("text", "content");
    body = b ? `${b}\n` : "";
  }

  let newName = oldName;
  if (patch.name !== undefined) {
    const slug = slugify(patch.name.replace(/\.md$/i, ""), 80, "");
    if (!slug) throw new InboxNoteInvalidError("the name needs at least one letter or digit");
    newName = `${slug}.md`;
    if (newName !== oldName && existsSync(join(contentDir, "inbox", newName))) {
      throw new InboxNoteInvalidError(`a note named ${slug} already exists`);
    }
  }

  const target = join(contentDir, "inbox", newName);
  const text = rewriteFrontmatter(raw, data, fields, body);
  if (newName === oldName) replaceFile(target, raw, text);
  else {
    writeFileAtomic(target, text);
    leaveOne(file, target, raw);
    note("name", `renamed from ${oldName.replace(/\.md$/, "")}`);
  }
  if (changed.length) {
    recordActivity(stateDirOf(contentDir), {
      kind: "inbox.edited",
      ref: `inbox/${newName}`,
      title: String(fields.title ?? newName),
      detail: changed.join(", "),
      fields: what,
      captured: capturedOf(fields),
      href: `/library?item=${encodeURIComponent(`inbox/${newName}`)}`,
    });
  }
  return readNote(contentDir, `inbox/${newName}`);
}

/** One move of a note at a time, across processes (the dashboard, the MCP server): two that write the same copy would take it from each other.
 *  The lock is that of the tasks, which triage holds, too. Held too long, it is a StoreBusyError and nothing was written. */
const alone = <T>(contentDir: string, move: () => T): T => withStoreWrite(stateDirOf(contentDir), "task", move);

/** The last step of a move: the copy is written, the old file goes. Where it can't, the copy goes instead, so there is one note and not two.
 *  Somebody else may have moved the old one meanwhile: then the copy stays, because it may be the only one. An editor may have saved
 *  it since `raw` was read: then the copy goes, too, and the move starts again. */
function leaveOne(old: string, copy: string, raw: string): void {
  try {
    if (!stillHolds(old, raw) && existsSync(old)) throw new FileChangedError(old);
    unlinkSync(old);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    removeRetrying(copy);
    throw err;
  }
}

const capturedOf = (data: Record<string, unknown>) => (typeof data.captured === "string" && data.captured ? data.captured : undefined);
/** A note's own capture time, as its text says it: the log's lines store it to say which note they are about. */
export const capturedIn = (text: string) => capturedOf(splitFrontmatter(text).data);
/** The first line of a text that is more than a rule (---). */
export const firstWords = (body: string) => body.split("\n").find((l) => /[^\s-]/.test(l));
/** A note's title as the inbox lists it: its own, else its first line. */
const titleOf = ({ data, body }: { data: Record<string, unknown>; body: string }, file: string) =>
  String(data.title ?? firstWords(body) ?? file).replace(/^#+\s*/, "").trim();
export const noteTitleIn = (text: string, file: string) => titleOf(splitFrontmatter(text), file);

/** Where archiveNote will put a note, decided before anything is written, so
 *  tasks made from the note can name their source up front. */
export function archivedIdFor(contentDir: string, noteId: string, now: Date = new Date()): string {
  const { name } = notePath(contentDir, noteId);
  const month = localDate(now).slice(0, 7);
  const dir = join(contentDir, "inbox", "triaged", month);
  const base = name.replace(/\.md$/, "");
  let out = name;
  for (let i = 2; existsSync(join(dir, out)); i++) out = `${base}-${i}.md`;
  return `inbox/triaged/${month}/${out}`;
}

export interface ArchiveOptions {
  /** Task ids the note became; empty when it became nothing. */
  became?: string[];
  /** The document of another kind it became: its id ("vault/learnings/x/README.md") and its kind. */
  filed?: { as: string; kind: string };
  /** Why it was archived without a task ("duplicate", "done already"). */
  reason?: string;
  /** From archivedIdFor, when the caller already named it. */
  to?: string;
}

/** Move a note out of the inbox. The archived copy is written (atomically)
 *  before the original is removed, so a crash in between leaves a duplicate,
 *  never a lost note. A note that can't be removed stays, and it throws. Returns the archived id. */
export function archiveNote(contentDir: string, noteId: string, opts: ArchiveOptions = {}): string {
  return alone(contentDir, () => archiveLocked(contentDir, noteId, opts));
}

/** For the answer when the tasks or the document are made and the note could not follow. What to do comes after it. */
export const whyNotMoved = (err: unknown): string => (err instanceof NotUtf8Error ? `The note is still in the Inbox. ${err.message}` : err instanceof HeaderTooLargeError
  ? `The note is still in the Inbox, because it could not be moved: ${err.message}. Shorten its header first.`
  : err instanceof StoreBusyError ? "The note is still in the Inbox: another program saved it at this moment."
  : `The note is still in the Inbox, because it could not be moved (${(err as NodeJS.ErrnoException).code ?? "unknown error"}).`);

/** The same for triage, which holds the lock already. `raw` is the text it read before it wrote the tasks. */
export function archiveLocked(contentDir: string, noteId: string, opts: ArchiveOptions, raw?: string): string {
  const first: FirstLook = { raw };
  return overSaves("task", () => archiveOnce(contentDir, noteId, opts, first));
}

function archiveOnce(contentDir: string, noteId: string, opts: ArchiveOptions, first: FirstLook): string {
  const { file } = notePath(contentDir, noteId);
  const to = opts.to ?? archivedIdFor(contentDir, noteId);
  const raw = lookAgain(file, noteId, first);
  const { data, body } = splitFrontmatter(raw);
  const fields: Record<string, unknown> = { ...data, triaged: new Date().toISOString(), triaged_from: noteId };
  if (opts.became?.length) fields.became = opts.became;
  if (opts.filed) Object.assign(fields, { filed_as: opts.filed.as, filed_kind: opts.filed.kind });
  if (opts.reason) fields.triage_reason = opts.reason;
  const copy = join(contentDir, ...to.split("/"));
  writeFileAtomic(copy, rewriteFrontmatter(raw, data, fields, body));
  leaveOne(file, copy, raw);
  recordActivity(stateDirOf(contentDir), {
    kind: opts.became?.length ? "inbox.triaged" : "inbox.archived",
    ref: to,
    title: String(data.title ?? noteId),
    detail: opts.became?.length ? `became ${opts.became.join(", ")}` : opts.reason,
    captured: capturedOf(data),
  });
  return to;
}

/** An archived note that became tasks: where it is, and the tasks it became. */
export interface TriagedNote {
  archivedAs: string;
  became: string[];
}

/** The archived copy of an inbox note that was triaged into tasks, newest month first; null when the
 *  note was never triaged. Notes archived before `triaged_from` was recorded are found by file name.
 *  A file that can't be read is passed over and its id goes into `unread`. */
export function findTriaged(contentDir: string, noteId: string, unread: string[] = []): TriagedNote | null {
  const m = NOTE_ID.exec(noteId);
  const root = join(contentDir, "inbox", "triaged");
  if (!m || !existsSync(root)) return null;
  for (const month of readdirSync(root).sort().reverse()) {
    const dir = join(root, month);
    let files: string[];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith(".md"));
    } catch {
      continue;
    }
    for (const file of files) {
      let data: Record<string, unknown>;
      try {
        data = splitFrontmatter(readFileSync(join(dir, file), "utf8")).data;
      } catch {
        unread.push(`inbox/triaged/${month}/${file}`);
        continue;
      }
      const from = typeof data.triaged_from === "string" ? data.triaged_from : file === m[1] ? noteId : null;
      const became = Array.isArray(data.became) ? data.became.filter((x): x is string => typeof x === "string") : [];
      if (from === noteId && became.length) return { archivedAs: `inbox/triaged/${month}/${file}`, became };
    }
  }
  return null;
}

const ARCHIVED_ID = /^inbox\/triaged\/\d{4}-\d{2}\/([^/\\]+\.md)$/;

/** A note that was archived and became nothing: its file, its name and what stands in it. One that became tasks or a document is their record, so it is refused. */
function archivedNote(contentDir: string, archivedId: string): { name: string; file: string; data: Record<string, unknown>; body: string } {
  const name = ARCHIVED_ID.exec(archivedId)?.[1];
  // Joined before it is resolved: resolve() alone reads "C:x.md" on Windows as "x.md", another note.
  const root = resolve(contentDir, "inbox", "triaged"), file = resolve(join(contentDir, ...archivedId.split("/")));
  if (!name || !file.startsWith(root + sep) || !existsSync(file)) throw new InboxNoteNotFoundError(archivedId);
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"));
  if (Array.isArray(data.became) && data.became.length) throw new InboxNoteInvalidError("this note became a task, so it stays with the processed ones");
  if (data.filed_as) throw new InboxNoteInvalidError("this note was filed as something else, so it stays with the processed ones");
  return { name, file, data, body };
}

/** The name, or the first free one after it: "x.md", "x-2.md". */
function freeName(dir: string, name: string): string {
  let free = name;
  for (let n = 2; existsSync(join(dir, free)); n++) free = name.replace(/\.md$/, `-${n}.md`);
  return free;
}

/** Take an archived note back into the inbox, under the name it had there unless another note has it by now. The new file is
 *  written before the old one is removed, as in archiveNote. Returns its inbox id. */
export function unarchiveNote(contentDir: string, archivedId: string): string {
  const first: FirstLook = {};
  return alone(contentDir, () => overSaves("task", () => unarchiveLocked(contentDir, archivedId, first)));
}

function unarchiveLocked(contentDir: string, archivedId: string, first: FirstLook): string {
  const { name, file } = archivedNote(contentDir, archivedId);
  const raw = lookAgain(file, archivedId, first); // the trash only moves the file
  const { data, body } = splitFrontmatter(raw);
  const { triaged: _when, triaged_from: from, triage_reason: _why, became: _tasks, ...fields } = data;
  const dir = join(contentDir, "inbox");
  const target = freeName(dir, (typeof from === "string" && NOTE_ID.exec(from)?.[1]) || name);
  writeFileAtomic(join(dir, target), rewriteFrontmatter(raw, data, fields, body));
  leaveOne(file, join(dir, target), raw);
  recordActivity(stateDirOf(contentDir), { kind: "inbox.restored", ref: `inbox/${target}`, title: titleOf({ data, body }, target), detail: "back from the archive", captured: capturedOf(data) });
  return `inbox/${target}`;
}

// --- deleting (to the trash) ---

export interface TrashedNote {
  /** "inbox/<name>.md" in content/.trash/: what restoreNote takes. */
  id: string;
  title: string;
  deleted: string;
}

/** Delete a note, one that waits or an archived one: it moves to content/.trash/inbox/ (a later note
 *  of the same name gets a numbered file there), where restoreNote finds it. */
export function trashNote(contentDir: string, noteId: string): string {
  const { name, file } = ARCHIVED_ID.test(noteId) ? archivedNote(contentDir, noteId) : notePath(contentDir, noteId);
  const dir = join(contentDir, ".trash", "inbox");
  mkdirSync(dir, { recursive: true });
  const target = freeName(dir, name);
  const { data } = splitFrontmatter(readFileSync(file, "utf8"));
  renameSync(file, join(dir, target));
  recordActivity(stateDirOf(contentDir), { kind: "inbox.deleted", ref: `inbox/${target}`, title: String(data.title ?? noteId), detail: "moved to the trash", captured: capturedOf(data) });
  return `inbox/${target}`;
}

/** The notes in the trash, last deleted first, and the files that were skipped: as readNotes, one that can't be read hides no other. */
export function readTrashedNotes(contentDir: string): { notes: TrashedNote[]; skipped: SkippedNote[] } {
  const dir = join(contentDir, ".trash", "inbox");
  const notes: TrashedNote[] = [];
  const skipped: SkippedNote[] = [];
  for (const f of existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".md")) : []) {
    try {
      const title = noteTitleIn(readFileSync(join(dir, f), "utf8"), f);
      notes.push({ id: `inbox/${f}`, title, deleted: new Date(statSync(join(dir, f)).mtimeMs).toISOString() });
    } catch (e) {
      skipped.push({ id: `inbox/${f}`, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { notes: notes.sort((a, b) => b.deleted.localeCompare(a.deleted)), skipped };
}

/** Put a trashed note back where it was: into the inbox, or among the archived ones. Returns its id there. */
export function restoreNote(contentDir: string, trashedId: string): string {
  const m = NOTE_ID.exec(trashedId);
  const from = m ? join(contentDir, ".trash", "inbox", m[1]) : "";
  if (!m || !existsSync(from)) throw new InboxNoteNotFoundError(trashedId);
  const { data } = splitFrontmatter(readFileSync(from, "utf8"));
  const archived = Date.parse(String(data.triaged ?? ""));
  const folder = Number.isNaN(archived) ? "inbox" : `inbox/triaged/${localDate(new Date(archived)).slice(0, 7)}`;
  const dir = join(contentDir, ...folder.split("/"));
  mkdirSync(dir, { recursive: true });
  const target = freeName(dir, m[1]);
  renameSync(from, join(dir, target));
  recordActivity(stateDirOf(contentDir), { kind: "inbox.restored", ref: `${folder}/${target}`, title: String(data.title ?? target), detail: "restored from the trash", captured: capturedOf(data) });
  return `${folder}/${target}`;
}
