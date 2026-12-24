// What an error page says for whoever has to find the fault: the error's own message, its reference in the server's log, the page, the
// version and the time (components/shell/ErrorFrame.tsx). The owner may hand it on, so nothing in it is a file, a folder or a stack, and the
// address has no query. Client-safe and pure. Pinned by scripts/error-pages.selftest.ts.
import { maskSecrets } from "@/lib/mask-secrets.mjs";

const LONGEST = 400;
const PATH = "(path)";
/** Where an absolute path or an address begins. It can hold spaces, and nothing says where it ends, so the rest of its line goes with it. */
const FROM_HERE = /(?<![\w/\\])["'`(]*(?:[A-Za-z][A-Za-z0-9+.-]*:[\\/]|\\\\|(?:~|\.{1,2})?[\\/](?=[^\s\\/])).*/g;
/** The same in quotes, or a word with a slash in it: "content/tasks/x.md". */
const QUOTED = /(["'`])[^"'`\n]*[\\/][^"'`\n]*\1/g;
const WORD = /\S+[\\/]\S*/g;

/** The error's message without a path, an address, a secret or a stack; empty when nothing is left to say. */
export function messageOf(error: unknown): string {
  const raw = (error as { message?: unknown } | null | undefined)?.message;
  if (typeof raw !== "string") return "";
  // In production Next keeps back what a server error said, and says so at length.
  if (/omitted in production builds/.test(raw)) return "";
  // More than this isn't shown, and a pattern can take long over a long word.
  const lines = raw.slice(0, 10 * LONGEST).split(/\r?\n/);
  const stack = lines.findIndex((line) => /^\s*at\s/.test(line));
  const said = maskSecrets(lines.slice(0, stack < 0 ? undefined : stack).join("\n"))
    .replace(FROM_HERE, PATH).replace(QUOTED, PATH).replace(WORD, PATH)
    .replace(/\s+/g, " ").trim();
  return said.length > LONGEST ? `${said.slice(0, LONGEST - 1)}…` : said;
}

export interface SeenError {
  error: unknown;
  /** The address without its query. */
  page: string;
  at: Date;
  /** null: not known. */
  version: string | null;
}

/** The lines of the fold, each with its name. */
export function errorDetails({ error, page, at, version }: SeenError): [name: string, value: string][] {
  const digest = (error as { digest?: unknown } | null | undefined)?.digest;
  const reference = typeof digest === "string" && /^[\w@;:.-]{1,80}$/.test(digest) ? digest : "";
  return [
    ["Message", messageOf(error) || (reference ? "Only in the log of the dashboard, under this reference" : "The error said nothing")],
    ...(reference ? [["Reference", reference] as [string, string]] : []),
    ["Page", page.split(/[?#]/)[0] || "/"],
    ["Version", version || "Not known"],
    ["Time", `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`],
  ];
}

export const detailsText = (title: string, rows: readonly (readonly [string, string])[]) => [title, ...rows.map(([name, value]) => `${name}: ${value}`)].join("\n");
