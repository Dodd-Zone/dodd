// What an error page says for whoever has to find the fault: the error's own message, its reference in the server's log, the page, the
// version and the time (components/shell/ErrorFrame.tsx). The owner may hand it on, so it holds no file, folder, address, secret or stack.
// Client-safe and pure. Pinned by scripts/error-pages.selftest.ts.

/** Stands for the rest of a message, from the first thing in it that could be data. */
export const LEFT_OUT = "(the rest is left out)";
const LONGEST = 400;

const NAME = "[A-Za-z_$][A-Za-z_$]{0,29}";
const QUOTED = `['"](?:${NAME}|\\d{1,4})['"]`;
/** What a browser itself says of a mistake in the code. Nothing but a name out of the code can stand in it. */
const OF_THE_BROWSER = [
  `${NAME}(?:\\.${NAME}){0,4} is not (?:defined|iterable|a constructor|a function(?: or its return value is not iterable)?)`,
  `Cannot (?:read|set) properties of (?:undefined|null)(?: \\((?:reading|setting) ${QUOTED}\\))?`,
  `Cannot access ${QUOTED} before initialization`,
  `can't access property ${QUOTED}, ${NAME}(?:\\.${NAME}){0,4} is (?:undefined|null)`,
  `(?:undefined|null) is not an object \\(evaluating '${NAME}(?:\\.${NAME}){0,4}'\\)`,
  "NetworkError when attempting to fetch resource",
  "JSON\\.parse: [a-z ]{1,60} at line \\d{1,6} column \\d{1,6} of the JSON data",
  "ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)",
].map((said) => new RegExp(`^${said}\\.?$`));

/** A word as people write it, or a short number, with the sentence's own marks around it. A file, an address or a key has other signs in it. */
const PLAIN = /^\(?(?:[A-Z]?[a-z]{1,19}(?:'[a-z]{1,2})?|[A-Z]{1,12}|#?\d{1,4})\)?[.,:;!?]?\)?$/;
/** Whatever comes after one of these can be a secret, however plain it looks. */
const SECRET = /pass|pwd|pin\b|token|secret|key|auth|bearer|basic|cookie|credential|session|signature/i;
/** The name of a computer or a file comes after a system's own code, unless a sentence does: "ENOENT: no such file". */
const CODE = /^E[A-Z]{3,}$/;
/** A name that shows where it begins: with a quote, as a path from the top, or with "https:". */
const BEGINS = /^\(?(?:["'`“‘]|~?[\\/]|[A-Za-z][A-Za-z0-9+.-]*:[\\/])/;
/** Otherwise its first words can stand in front of the sign that gave it away ("Some Client/plan.md"): back to a word that a name comes after. */
const COMES_AFTER = /^(?:open|read|write|load|fetch|find|parse|import|scandir|stat|file|folder|at|in|to|from|of|for|with|by|on)$|[.,:;!?)]$/;

/** The error's message up to the first thing in it that could be data: free text can't be cleaned of it, so nothing after that is kept. */
export function messageOf(error: unknown): string {
  const raw = (error as { message?: unknown } | null | undefined)?.message;
  if (typeof raw !== "string") return "";
  // In production Next keeps back what a server error said, and says so at length.
  if (/omitted in production builds/.test(raw)) return "";
  // A stack can stand under the message. Much more than is shown needn't be read.
  const text = raw.slice(0, 2 * LONGEST).split(/\r?\n\s+at\s/)[0].trim();
  if (!text || OF_THE_BROWSER.some((said) => said.test(text))) return text;
  const words = text.split(/\s+/);
  const kept: string[] = [];
  let length = LEFT_OUT.length;
  for (const word of words) {
    const before = kept.at(-1) ?? "";
    length += word.length + 1;
    if (SECRET.test(before) || CODE.test(before) || length > LONGEST) return [...kept, LEFT_OUT].join(" ");
    if (!PLAIN.test(word)) {
      if (!BEGINS.test(word)) while (kept.length && !COMES_AFTER.test(kept.at(-1)!)) kept.pop();
      return [...kept, LEFT_OUT].join(" ");
    }
    kept.push(word);
  }
  return kept.join(" ");
}

export interface SeenError {
  error: unknown;
  /** The address without its query. */
  page: string;
  at: Date;
  /** null: not known. undefined: still asked for. */
  version: string | null | undefined;
}

/** The lines of the fold, each with its name. */
export function errorDetails({ error, page, at, version }: SeenError): [name: string, value: string][] {
  const digest = (error as { digest?: unknown } | null | undefined)?.digest;
  // As Next makes it: a number, with the number of its own error behind it.
  const reference = typeof digest === "string" && /^\d{1,12}(?:@E\d{1,6})?$/.test(digest) ? digest : "";
  return [
    ["Message", messageOf(error) || (reference ? "Only in the log of the dashboard, under this reference" : "The error said nothing")],
    ...(reference ? [["Reference", reference] as [string, string]] : []),
    ["Page", page.split(/[?#]/)[0] || "/"],
    ["Version", version === undefined ? "Not known yet" : version || "Not known"],
    ["Time", `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`],
  ];
}

export const detailsText = (title: string, rows: readonly (readonly [string, string])[]) => [title, ...rows.map(([name, value]) => `${name}: ${value}`)].join("\n");
