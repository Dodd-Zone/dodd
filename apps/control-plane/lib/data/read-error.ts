// Why a content file can't be read, in words for a page.

import { invalidInWords, NO_JSON } from "@/lib/format/invalid-file";

export const codeOf = (err: unknown) => (err as NodeJS.ErrnoException).code;

const ofSystem = (err: unknown) => /^E[A-Z]+$/.test(codeOf(err) ?? "");

/** No path of this PC, which is in every message of the file system, and no words of the YAML parser. */
export function why(err: unknown): string {
  if (ofSystem(err)) return `the system says ${codeOf(err)}`;
  const { code, linePos, message } = err as { code?: string; linePos?: { line: number }[]; message?: string };
  const line = linePos?.[0]?.line;
  const at = line ? ` (line ${line + 1})` : ""; // the parser starts after the first "---"
  // "title: Idea: more". The message quotes the line below its first one.
  if (code === "BLOCK_AS_IMPLICIT_KEY" && /: .*:(\s|$)/.test(message?.split("\n")[2] ?? "")) return `a text with a colon needs quotes${at}`;
  return `the lines at the top of the file are not valid${at}`;
}

/** The same for a reason that a package gives as text: "EACCES: permission denied, open 'C:\\…'". */
export const withoutPath = (reason: string) => reason.replace(/\b(E[A-Z]+): .*/s, "the system says $1");

/** What the roadmap store words itself (packages/roadmaps/src/store.ts). Every other reason is a parser's. */
const STORE = /^(?:File not found|File can't be read|Its file can't be read|Stream file must be a mapping|Stream path escapes roadmap folder|roadmap\.(?:yaml|json) must be a mapping)$/;

/** Why the roadmap store couldn't read a file: what to do about it, and a plain sentence with the line. */
export function unreadWords(raw: string): { advice: "Check" | "Correct"; reason: string } {
  const first = raw.split("\n")[0]!.replace(/[:.]$/, "");
  const [, file, said = first] = /^Could not parse ([^:]+): (.*)$/.exec(first) ?? [];
  const code = /^(?:The folder|File) can't be read \((E[A-Z_]+)\)$/.exec(said)?.[1] ?? /^(E[A-Z]+): /.exec(said)?.[1];
  if (code) return { advice: "Check", reason: `${file ?? "The file"} can't be read (${code}).` };
  if (STORE.test(said)) return { advice: said === "File not found" ? "Check" : "Correct", reason: `${said}.` };
  // A parser's reason is said as the kind of the file and the place.
  const wrong = /\bJSON\b/.test(said) || file?.endsWith(".json") ? NO_JSON : invalidInWords(said) ?? "It is not valid YAML.";
  return { advice: "Correct", reason: file ? wrong.replace(/^It\b/, file) : wrong };
}

/** The same as one text, for a place that has no headline of its own for the advice. */
export const toRepair = (raw: string) => {
  const { advice, reason } = unreadWords(raw);
  return `${advice} the file, then retry. ${reason}`;
};

/** Why a change could not be written, for the page. The whole message goes into the log. */
export const cantWrite = (what: string, err: unknown): string => `${what} can't be written now${ofSystem(err) ? ` (${codeOf(err)})` : ""}. Try again.`;

/** `file`: its place in content/. */
export const cantRead = (file: string, err: unknown): string => `content/${file} can't be read: ${why(err)}. ${ofSystem(err) ? "Check" : "Correct"} the file, then retry.`;
