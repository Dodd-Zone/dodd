// Why a settings, module or job file is not valid, in a sentence. The YAML parser quotes the line that it can't read, and a setting of any
// module can stand in it, so only the place is said. The schema names a key and the kinds of value (packages/job-config, `formatZodError`).
// Pure; pinned by scripts/versions.selftest.ts.

const KIND: Record<string, string> = { array: "a list", string: "a text", number: "a number", int: "a whole number", boolean: "true or false", object: "a group of settings", record: "a group of settings", null: "empty" };
const kind = (word: string) => KIND[word] ?? word;

/** One line of the schema's answer: "moduleRoots: Invalid input: expected array, received number". */
function problem(line: string): string {
  const [, key, said] = /^(\S+): (.+)$/.exec(line) ?? [];
  if (!key || !said) return line;
  const name = key === "(root)" ? "the file" : `"${key}"`;
  const [, expected, received] = /expected (\w+), received (\w+)/.exec(said) ?? [];
  if (received === "undefined") return `${name} is missing`;
  if (expected && received) return `${name} has to be ${kind(expected)}, and it is ${kind(received)}`;
  const choice = /expected one of (.+)$/.exec(said)?.[1];
  if (choice) return `${name} has to be one of ${choice.replaceAll('"', "").replaceAll("|", ", ")}`;
  const [, many, unknown] = /^Unrecognized key(s?): (.+)$/.exec(said) ?? [];
  if (unknown) return `${unknown} ${many ? "are no settings" : "is no setting"} that this core knows`;
  return `${name}: ${said}`;
}

/** The headings that this core writes above the schema's answer (packages/job-config). The parser has messages that begin with "Invalid", too, and
 *  they go on with the line of the file. */
const SCHEMA = /^Invalid (?:(?:job config|job definition|module manifest) at [^\n]+|[^\n]*dodd\.config\.yaml):\n([\s\S]+)$/;
/** All that is taken from the parser: two numbers. */
const placeIn = (message: string): string => (/ at line \d+, column \d+/.exec(message) ?? [""])[0];

/** Null for a message that is about something else. */
export function invalidInWords(message: string): string | null {
  const list = SCHEMA.exec(message)?.[1];
  if (list) {
    const all = list.split("\n").map((line) => line.replace(/^\s*- /, "").trim()).filter(Boolean).map(problem);
    const text = `${all.slice(0, 3).join("; ")}${all.length > 3 ? `; and ${all.length - 3} more` : ""}.`;
    return text[0]!.toUpperCase() + text.slice(1);
  }
  const place = placeIn(message);
  if (place) return `It is not valid YAML${place}.`;
  return /is not valid YAML: |^Unresolved alias/.test(message) ? NO_YAML : null;
}

const NO_YAML = "It is not valid YAML.";
/** What JSON.parse says: some of its messages quote the text around the place. */
const JSON_PARSER = /^(Unexpected|Expected|Bad|No number|Unterminated|Exponent)\b[\s\S]*\bJSON\b/;
export const NO_JSON = "It is not valid JSON.";

/** Any message, without what a parser quotes from a file. A sentence that this core began ("The manifest is not valid YAML: …") keeps its beginning. */
export function withoutContent(message: string): string {
  const [, begun] = /^([^\n:]*\bis not valid (?:YAML|JSON)): /.exec(message) ?? [];
  if (begun) return `${begun}${placeIn(message)}${begun.split("(").length > begun.split(")").length ? ")" : ""}.`;
  return JSON_PARSER.test(message) ? NO_JSON : invalidInWords(message) ?? message.split("\n")[0]!;
}

/** What this core says itself about a file that it could read (packages/job-config), and what the system says about one that it could not. */
const OWN = /^(module|job|module folder) '|^[\w.-]+: (contributes|unknown contribution)|^E[A-Z]+: |^contribution /;
/** The same for the file of a module or a job. The parser also has messages without a place, and one of them ends with the value that it
 *  can't read ("Unresolved alias …"). So whatever is not worded by this core is not passed on. Null: the message is this core's own. */
export const fileProblemInWords = (message: string): string | null => invalidInWords(message) ?? (OWN.test(message) ? null : NO_YAML);
