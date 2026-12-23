// The Inbox on disk: the notes that wait (content/inbox/*.md) and the ones that have left it (content/inbox/triaged/<month>/*.md), each
// file read once and none written. How a note is called and what its text is are the rules of readNotes in @dodd/tasks, which reads
// only the first folder and leaves the source out; scripts/inbox-read.selftest.ts holds the two together.
import "server-only";
import fs from "node:fs";
import path from "node:path";
import { noteTitleIn, splitFrontmatter } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { capturedAt, shownTitle, type NoteStatus } from "@/lib/inbox-notes";
import type { PageError } from "@/lib/pages/page-view";
import { cantRead, codeOf, why } from "./read-error";

export interface StoredNote {
  /** Its address: the name it had in the Inbox ("inbox/2026-12-12-ledger.md"), also after it left, so that a link to it stays right. Where a later note has that name it is `file`. */
  id: string;
  /** Where it is now, in content/. */
  file: string;
  status: NoteStatus;
  title: string;
  /** Its title and what stands under it, for the search. */
  text: string;
  /** What stands under the title, as readNote of @dodd/tasks gives it. */
  body: string;
  /** When it was captured, as capturedAt says it. */
  when: string;
  /** The same as it stands in the file, or nothing: it tells the note from a later one of the same name. */
  captured: string;
  source?: string;
  /** The project it was captured for. */
  project?: string;
  /** When it left the Inbox, why, and the ids of the tasks it became. */
  left?: string;
  reason?: string;
  became: string[];
  /** The document of another kind it was filed as. */
  filed?: { id: string; kind: string };
}

const TRIAGED = "inbox/triaged";
const words = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

function noteOf(file: string, raw: string, mtime: number): StoredNote {
  const { data, body } = splitFrontmatter(raw);
  const title = String(data.title ?? body.split("\n").find((l) => l.trim()) ?? path.basename(file)).replace(/^#+\s*/, "").trim();
  const rest = body.trim();
  // "name: the rest" keeps the name as the title only.
  const text = !rest ? title : rest.startsWith(title.replace(/…$/, "")) ? rest : `${title}: ${rest}`;
  const became = Array.isArray(data.became) ? data.became.filter((id): id is string => typeof id === "string") : [];
  const waits = !file.startsWith(`${TRIAGED}/`);
  const filedAs = words(data.filed_as);
  return {
    // Notes from before `triaged_from` was written down kept their name.
    id: waits ? file : words(data.triaged_from) ?? `inbox/${path.basename(file)}`,
    file, title: shownTitle(title, body), text, body: body.replace(/^\n+/, "").trimEnd(), became, ...(filedAs ? { filed: { id: filedAs, kind: words(data.filed_kind) ?? "" } } : {}), when: capturedAt(String(data.captured ?? ""), mtime), captured: String(data.captured ?? ""), source: words(data.source), project: words(data.project),
    status: waits ? "waiting" : became.length || filedAs ? "processed" : "archived",
    left: words(data.triaged), reason: words(data.triage_reason),
  };
}

/** What a note was called that lies in the trash, by the address it had. */
export function trashedTitle(id: string, content = CONTENT_ROOT): string | undefined {
  const name = path.basename(id);
  const file = path.join(content, ".trash", "inbox", name);
  if (!name.endsWith(".md")) return undefined;
  try {
    fs.statSync(file);
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes(codeOf(err) ?? "")) return undefined;
    throw new Error(`The folder content/.trash/inbox can't be read: ${why(err)}. Check it, then retry.`);
  }
  try {
    return noteTitleIn(fs.readFileSync(file, "utf8"), name);
  } catch {
    return name; // damaged, but there
  }
}

/** Every note, newest captured first, and what could not be read. An Inbox that can't be read at all throws, in words for the page. */
export function readInbox(content = CONTENT_ROOT): { notes: StoredNote[]; unreadable: PageError[] } {
  const unreadable: PageError[] = [];
  const list = (folder: string) => {
    try {
      return fs.readdirSync(path.join(content, folder), { withFileTypes: true });
    } catch (err) {
      if (codeOf(err) === "ENOENT") return [];
      throw new Error(`The folder content/${folder} can't be read: ${why(err)}. Check it, then retry.`);
    }
  };
  const read = (folder: string) => list(folder).filter((e) => e.name.endsWith(".md")).flatMap(({ name }): StoredNote[] => {
    const file = `${folder}/${name}`;
    try {
      const at = path.join(content, file);
      return [noteOf(file, fs.readFileSync(at, "utf8"), fs.statSync(at).mtimeMs)];
    } catch (err) {
      // Not there any more: it was processed or deleted a moment ago.
      if (codeOf(err) !== "ENOENT") unreadable.push({ name, reason: cantRead(file, err), item: true });
      return [];
    }
  });
  const orNamed = <T>(name: string, from: () => T[]): T[] => {
    try {
      return from();
    } catch (err) {
      unreadable.push({ name, reason: (err as Error).message });
      return [];
    }
  };

  const waiting = read("inbox");
  const months = orNamed("Processed and archived notes", () => list(TRIAGED)).filter((e) => e.isDirectory()).map((e) => e.name);
  const left = months.flatMap((month) => orNamed(`Notes of ${month}`, () => read(`${TRIAGED}/${month}`)));
  // The one that left last first: of two notes with one name the later one keeps the address.
  const taken = new Set(waiting.map((n) => n.id));
  for (const note of left.sort((a, b) => (b.left ?? "").localeCompare(a.left ?? ""))) {
    if (!taken.has(note.id)) taken.add(note.id);
    else note.id = note.file;
  }
  return { notes: [...waiting, ...left].sort((a, b) => Date.parse(b.when) - Date.parse(a.when) || (a.file < b.file ? 1 : -1)), unreadable };
}
