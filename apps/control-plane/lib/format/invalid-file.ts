// Why a settings, module or job file is not valid, in a sentence. The YAML parser quotes the line that it can't read, and a setting of any
// module can stand in it, so only the place is said. The schema names a key and the kinds of value (packages/job-config, `formatZodError`).
// For every page that says why such a file can't be used. Pure; pinned by scripts/invalid-file.selftest.ts and scripts/versions.selftest.ts.

import { NAME, packCheckInWords } from "./pack-check";

const KIND: Record<string, string> = { array: "a list", string: "a text", number: "a number", int: "a whole number", boolean: "true or false", object: "a group of settings", record: "a group of settings", null: "empty" };
const kind = (word: string) => KIND[word] ?? word;

/** A name out of a file, as far as it is shown. Without the space after a colon YAML takes "key:value" for one name, so it ends at the colon. */
function shown(raw: string): string {
  const name = raw.split(":")[0]!;
  return NAME.test(name) ? `"${name}"` : "a name that can't be shown";
}
/** The place of a setting: its names, joined with dots. Each of them may be as long as a name. */
const shownPlace = (raw: string) => (raw.split(":")[0]!.split(".").every((name) => NAME.test(name)) ? `"${raw.split(":")[0]}"` : "a name that can't be shown");

/** A name that doesn't fit its folder is said, if it is one. One of several lines has lost its last quote here. */
const namedInQuotes = (text: string) => text.replace(/( name )'([\s\S]*)$/, (all, before: string, name: string) => (name.endsWith("'") && NAME.test(name.slice(0, -1)) ? all : `${before.trimEnd()}, which can't be shown`));
/** What this core says about a job that stands in the wrong folder or lacks a file (packages/job-config, `placementProblems`). The path is made
 *  of what stands in the file, so the setting is named in its place. */
function placement(line: string): string | null {
  if (line.startsWith("folder '")) return namedInQuotes(line);
  if (line.startsWith("exec cwd does not exist: ")) return "the folder in exec.cwd is not there";
  if (line.startsWith("exec script does not exist: ")) return "the script that exec.args names is not there";
  return /^runner: claude needs .*prompt\.md$/.test(line) ? "a job of claude needs a prompt.md beside this file" : null;
}
/** The setting and what is said about it. A name can hold a space or a colon, so the line is parted where the schema's own words begin. */
const parts = (line: string): (string | undefined)[] => /^(.*?): ((?:Invalid|Unrecognized|Too (?:big|small))\b.*)$/.exec(line) ?? /^(\S+): (.+)$/.exec(line) ?? [];
/** The schemas' own rules (packages/job-config: schema.ts, modules.ts, workspace-config.ts), and what zod says itself. Another text is not passed on. */
const RULE = /^(?:Invalid|Too big|Too small|runner: |exec\.cwd must |trustedFixedPrompt only |a job must declare |content-ingesting job |lower-case |Choose a snapshot page |A Today summary |org: moved into |metaMission was removed |promptFile must |owner\/name$|the name of an environment variable$)/;
/** One line of the schema's answer: "moduleRoots: Invalid input: expected array, received number". */
function problem(line: string): string {
  const placed = placement(line);
  if (placed) return placed;
  const [, key, said] = parts(line);
  if (!key || !said) return "a setting is not valid";
  const name = key === "(root)" ? "the file" : shownPlace(key);
  const [, expected, received] = /expected (\w+), received (\w+)/.exec(said) ?? [];
  if (received === "undefined") return `${name} is missing`;
  if (expected && received) return `${name} has to be ${kind(expected)}, and it is ${kind(received)}`;
  const choice = /expected one of (.+)$/.exec(said)?.[1];
  if (choice) return `${name} has to be one of ${choice.replaceAll('"', "").replaceAll("|", ", ")}`;
  const [, many, unknown] = /^Unrecognized key(s?): (.+)$/.exec(said) ?? [];
  if (unknown) return `${unknown.replace(/^"|"$/g, "").split('", "').map(shown).join(", ")} ${many ? "are no settings" : "is no setting"} that this core knows`;
  if (!RULE.test(said)) return `${name} is not valid`;
  return `${name}: ${said.startsWith(`${key}: `) ? said.slice(key.length + 2) : said}`;
}

const SPACE = "A space may be missing after the colon.";
/** The lines of the schema's answer as one text: three of them, and how many more there are. */
function sentences(lines: string[]): string {
  const first = lines.slice(0, 3);
  const cut = first.some((line) => { const [, key, said] = parts(line); return key?.includes(":") || /^Unrecognized keys?: .*:/.test(said ?? ""); });
  return `${first.map(problem).join("; ") || "a setting is not valid"}${lines.length > 3 ? `; and ${lines.length - 3} more` : ""}.${cut ? ` ${SPACE}` : ""}`;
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
    // Each answer begins with "  - ". Another line belongs to a text of the file with several lines. Such a text can have lines that begin like
    // that, too, and a job in the wrong place repeats its texts, so there only the known sentences count.
    const lines = list.split("\n").flatMap((line) => (line.startsWith("  - ") ? [line.slice(4).trim()] : []));
    const text = sentences(message.startsWith("Invalid job definition ") ? lines.filter(placement) : lines);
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

/** What this core says about one part of a module that it could read (packages/job-config, `moduleContributions` and `listModules`), with the
 *  names in it as far as they are shown. */
function partInWords(message: string): string | null {
  const [, part, list] = /^([^\n]+?: contributes\.\w+\[\d+\]):\s+- ([\s\S]+)$/.exec(message) ?? [];
  if (part && list) return `${part}: ${sentences(list.split(/;\s+- /))}`;
  const [, module, key, known] = /^([^\n]+?): unknown contribution '([\s\S]*)' (\(known: [\w, -]+\))$/.exec(message) ?? [];
  if (module && key !== undefined) return `${module}: unknown contribution ${shown(key)} ${known}.${key.includes(":") ? ` ${SPACE}` : ""}`;
  const [, uses, capabilities] = /^(job '[^\n]*?' uses capabilities its module '[^\n]*?' does not declare in requires\.capabilities): ([\s\S]*)$/.exec(message) ?? [];
  if (uses && capabilities) return `${uses}: ${capabilities.split(", ").map(shown).join(", ")}`;
  if (/^module folder '/.test(message)) return namedInQuotes(message);
  const range = /^(module '[^'\n]+': requires\.core): /.exec(message)?.[1];
  return range ? `${range} is not a range of versions, like ">=0.65.0".` : null;
}
/** The place in a pack's file ("$.config.fields.token:value: …") ends at a colon, too. */
const placeCut = (text: string) => text.replace(/(\$\.[^\s:;]*):(?! )[^;]*?(?=: )/g, "$1");

/** Any message, without what a parser quotes from a file. A sentence that this core began ("The manifest is not valid YAML: …") keeps its beginning. */
export function withoutContent(message: string): string {
  const pack = packCheckInWords(message);
  if (pack) return pack;
  const [, begun] = /^([^\n:]*\bis not valid (?:YAML|JSON)): /.exec(message) ?? [];
  if (begun) return `${begun}${placeIn(message)}${begun.split("(").length > begun.split(")").length ? ")" : ""}.`;
  return JSON_PARSER.test(message) ? NO_JSON : invalidInWords(message) ?? partInWords(message) ?? placeCut(message.split("\n")[0]!);
}

/** What this core says itself about a file that it could read (packages/job-config), and what the system says about one that it could not. */
const OWN = /^(module|job|module folder) '|^[\w.-]+: (contributes|unknown contribution)|^E[A-Z]+: |^contribution /;
/** The same for the file of a module or a job. The parser also has messages without a place, and one of them ends with the value that it
 *  can't read ("Unresolved alias …"). So whatever is not worded by this core is not passed on. Null: the message is this core's own. */
export const fileProblemInWords = (message: string): string | null => invalidInWords(message) ?? (OWN.test(message) ? null : NO_YAML);

/** A page or a service that the pack doesn't name is listed before its id was looked at (packages/job-config, `applyContributionGate`), so an
 *  id that is none is not said, neither in the message nor in the name that the problem is listed under. */
export function withShownId<T extends { job: string; message: string }>(problem: T): T {
  const [, before, kind, id] = /^(module:[\s\S]*?) (page|service) '([\s\S]*)'$/.exec(problem.job) ?? [];
  if (id === undefined || NAME.test(id)) return problem;
  const said = `a ${kind} whose id can't be shown`;
  return { ...problem, job: `${before}: ${said}`, message: problem.message.replaceAll(`${kind} '${id}'`, () => said) };
}

/** Why a module or a job is not loaded, as the discovery lists it: under which name, and what is wrong. The check of the packs has words of its
 *  own, and its file is another one. */
export function definitionProblem(problem: { job: string; message: string }): { job: string; file: boolean; words: string } {
  const { job, message } = withShownId(problem);
  const words = (/^packs?:/.test(job) ? invalidInWords : fileProblemInWords)(message);
  return { job, file: words !== null, words: words ?? withoutContent(message) };
}

const REFUSED = "dodd.config.yaml is not changed, because it can't be used. Correct it first.";
/** Why a change of dodd.config.yaml was refused (packages/job-config, `editWorkspaceConfig`). Null for an error about something else. */
export function refusalInWords(message: string): string | null {
  const [, why, rest] = /^Refusing to (?:edit|write) [^\n]*?: (it does not parse|the change would make it invalid|it is already invalid)([\s\S]*)$/.exec(message) ?? [];
  const wrong = why === undefined || rest === undefined ? invalidInWords(message) : why === "it does not parse" ? `It is not valid YAML${placeIn(rest)}.` : invalidInWords(`Invalid dodd.config.yaml:${rest.slice(rest.indexOf("\n"))}`);
  const group = /^Expected YAML collection at ([^\s.]+)\. Remaining path: /.exec(message)?.[1];
  // The file can be right all the same: a job's setting is taken back, and there is none.
  if (group) return `dodd.config.yaml is not changed, because ${shown(group)} is not a group of settings in it.`;
  if (/^Refusing to edit [^\n]*: its top level is not a mapping$/.test(message)) return `${REFUSED} It has to be a group of settings.`;
  if (!wrong) return null;
  return why === "the change would make it invalid" ? `dodd.config.yaml is not changed, because it would not be valid any more. ${wrong}` : `${REFUSED} ${wrong}`;
}

/** Why dodd.config.yaml can't be used (packages/job-config, `loadWorkspaceConfig`): what the system says about a file that it could not open is passed on. */
export const settingsProblem = (error: string): string => /^Cannot read (?:[A-Za-z]:)?[^:\n]*: (E[A-Z]+: [^\n]*)$/.exec(error)?.[1] ?? invalidInWords(error) ?? NO_YAML;
