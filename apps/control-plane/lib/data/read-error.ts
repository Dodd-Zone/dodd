// Why a content file can't be read, in words for a page.

import { SavedBesideError } from "@dodd/core-lib/fs-atomic";
import { HeaderTooLargeError } from "@dodd/core-lib/frontmatter";
import { NotUtf8Error } from "@dodd/core-lib/read-to-write";
import { invalidInWords, NO_JSON } from "@/lib/format/invalid-file";

export const codeOf = (err: unknown) => (err as NodeJS.ErrnoException).code;

/** What was thrown or given as a failure, as text: the code of a pack can throw or return anything, and what it says must not take the page down. */
export function messageOf(err: unknown): string {
  const said = typeof err === "string" ? err : (err as { message?: unknown } | null | undefined)?.message;
  return typeof said === "string" && said.trim() ? said : "It failed without saying why.";
}

export const ofSystem = (err: unknown) => /^(E[A-Z0-9]+|UNKNOWN)$/.test(codeOf(err) ?? "");

/** No path of this PC, which is in every message of the file system, and no words of the YAML parser. */
export function why(err: unknown): string {
  if (ofSystem(err)) return `the system says ${codeOf(err)}`;
  if (err instanceof HeaderTooLargeError || err instanceof NotUtf8Error || err instanceof SavedBesideError) return err.message;
  const { code, linePos, message } = err as { code?: string; linePos?: { line: number }[]; message?: string };
  const line = linePos?.[0]?.line;
  const at = line ? ` (line ${line + 1})` : ""; // the parser starts after the first "---"
  // "title: Idea: more". The message quotes the line below its first one.
  if (code === "BLOCK_AS_IMPLICIT_KEY" && /: .*:(\s|$)/.test(message?.split("\n")[2] ?? "")) return `a text with a colon needs quotes${at}`;
  return `the lines at the top of the file are not valid${at}`;
}

/** The same for a reason that a package gives as text: "EACCES: permission denied, open 'C:\\…'". */
export const withoutPath = (reason: string) => reason.replace(/\b(E[A-Z]+|UNKNOWN): .*/s, "the system says $1");

/** What the roadmap store words itself (packages/roadmaps/src/store.ts). Every other reason is a parser's. */
const STORE = /^(?:File not found|File can't be read|Its file can't be read|Stream file must be a mapping|Stream path escapes roadmap folder|roadmap\.(?:ya?ml|json) must be a mapping)$/;

/** Why the roadmap store couldn't read a file: what to do about it, and a plain sentence with the line. */
export function unreadWords(raw: string): { advice: "Check" | "Correct"; reason: string } {
  // The path behind "escapes roadmap folder" is the file's own word, not the reason.
  const first = raw.split("\n")[0]!.replace(/[:.]$/, "").replace(/( path escapes roadmap folder):.*$/, "$1");
  const [, file, said = first] = /^Could not parse ([^:]+): (.*)$/.exec(first) ?? [];
  const code = /^(?:The folder|File) can't be read \((E[A-Z_]+|UNKNOWN)\)$/.exec(said)?.[1] ?? /^(E[A-Z]+|UNKNOWN): /.exec(said)?.[1];
  if (code) return { advice: "Check", reason: `${file ?? "The file"} can't be read (${code}).` };
  if (STORE.test(said)) return { advice: said === "File not found" ? "Check" : "Correct", reason: `${said}.` };
  // A parser's reason is said as the kind of the file and the place.
  // The store reads a .json file with its YAML parser, which says the place.
  const json = `${NO_JSON.slice(0, -1)}${/ at line \d+, column \d+/.exec(said)?.[0] ?? ""}.`;
  const wrong = /\bJSON\b/.test(said) || file?.endsWith(".json") ? json : invalidInWords(said) ?? "It is not valid YAML.";
  return { advice: "Correct", reason: file ? wrong.replace(/^It\b/, file) : wrong };
}

/** The same as one text, for a place that has no headline of its own for the advice. */
export const toRepair = (raw: string) => {
  const { advice, reason } = unreadWords(raw);
  return `${advice} the file, then retry. ${reason}`;
};

/** What stopped a write, in words; nothing for a code that says no more to a person. */
const STOPPED: Record<string, string> = {
  // Windows says EPERM of a file that another program holds open, too.
  EACCES: "Dodd isn't allowed to write there", EPERM: "Dodd isn't allowed to write there or another program has the file open", EROFS: "the folder can only be read", EBUSY: "another program uses the file", ENOSPC: "the disk is full",
};
/** The same in a sentence that a store ends with the code: "The report couldn't be saved (ENOSPC)." */
export const inWords = (text: string): string => text.replace(/ \((E[A-Z0-9_]+|UNKNOWN)\)/g, (_, code: string) => (Object.hasOwn(STOPPED, code) ? `: ${STOPPED[code]}` : ""));

/** Settings that the system did not let Dodd write, as a sentence; null for any other error. The system's own words name a path, so they are for the log. */
export const settingsUnwritten = (whose: "workspace" | "computer", err: unknown): string | null => {
  if (!ofSystem(err)) return null;
  const code = codeOf(err)!;
  return `The settings of this ${whose} can't be written${Object.hasOwn(STOPPED, code) ? `: ${STOPPED[code]}` : ""}. ${(TO_DO[code] ?? CHECK_FOLDER).replace("its folder", "their folder")}`;
};

const CHECK_FOLDER = "Check that its folder can be written to, then try again.";
const TO_DO: Record<string, string> = { EACCES: CHECK_FOLDER, EPERM: "Close what uses it, or check that its folder can be written to, then try again.", EROFS: CHECK_FOLDER, ENOSPC: "Free some space, then try again.", EBUSY: "Try again in a moment." };

/** Why a file could not be written, and what to do, for the page. The whole message goes into the log. `done`: "moved to the trash". */
export function cantWrite(what: string, err: unknown, done = "written"): string {
  // Also where Dodd may not write beside the queue: its lock waits for that to pass (packages/lessons/src/queue-state.mjs).
  if (inTurn(err)) {
    const lock = /\.dodd[\\/][^;]*\.lock/.exec((err as Error).message)?.[0].replaceAll("\\", "/");
    return `${what} can't be ${done} now, because another change is being written or one was interrupted. Try again in a moment. If it stays so, check that the folder .dodd and what is in it can be written to${lock ? `, and that no interrupted change left ${lock} there` : ""}.`;
  }
  const code = ofSystem(err) ? codeOf(err)! : "";
  const why = Object.hasOwn(STOPPED, code) ? `, because ${STOPPED[code]}` : "";
  const todo = TO_DO[code] ?? "Try again.";
  return `${what} can't be ${done} now${why}. ${ofLock(err) || (todo.includes("its folder") && inState(err)) ? "Check that the folder .dodd and what is in it can be written to, then try again." : todo}`;
}

/** SQLite's own words, "unable to open database file": the stores take turns by a small database in .dodd/run. */
const ofLock = (err: unknown) => codeOf(err) === "ERR_SQLITE_ERROR";
/** The queues of ideas and lessons take turns by a file beside them. */
const inTurn = (err: unknown) => codeOf(err) === "QUEUE_LOCKED";
/** Not the file itself was refused: the number of a new task or the turn to write is kept in .dodd. */
const inState = (err: unknown) => /[\\/]\.dodd[\\/](?!.*[\\/]content[\\/])/.test(String((err as NodeJS.ErrnoException).path ?? ""));

/** The same where a store has words of its own: only what the system, SQLite or a queue's lock refused is said anew, because they name a path or the database. */
export const writeError = (what: string, err: unknown, done?: string): string => (ofSystem(err) || ofLock(err) || inTurn(err) ? cantWrite(what, err, done) : (err as Error).message);

/** `file`: its place in content/. */
export const cantRead = (file: string, err: unknown): string => err instanceof NotUtf8Error ? err.message : `content/${file} can't be read: ${why(err)}. ${ofSystem(err) ? "Check" : "Correct"} the file, then retry.`;
