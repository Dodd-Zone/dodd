// What the check of the packs says about dodd.pack.yaml and dodd.packs.lock.json (packages/core-lib/src/pack-host.mjs and pack-gate.mjs), in a
// form that a page can show: where, by the names in the file, and what is wrong there. Its texts are a fixed list. The ones that repeat
// what stands in the file are said without it, and one that isn't in the list is "it is not valid".
// Pure; pinned by scripts/invalid-file.selftest.ts.

/** A name from a file as it is shown. */
export const NAME = /^[\w$.[\]-]{1,64}$/;

/** `pack manifest is invalid (<list>)` and `dodd.packs.lock.json is invalid: <list>`, with the sentence that the gate adds. */
const LIST = /^((?:pack manifest is invalid \(|dodd\.packs\.lock\.json is invalid: ))(\$(?:[.:[])[\s\S]*?)(\); its modules are not loaded, and their configuration, state and history are kept|\)| Pack identity cannot be checked, so no pack folder is loaded\.)?$/;

/** The texts without a word of the file in them. */
const FIXED = new RegExp(
  `^(?:${[
    "unknown key(?: '[\\w.-]{1,64}'|, and its name can't be shown)(?: \\(a space may be missing after the colon\\))?$",
    "(?:schema|id|version|label|description|packApi|scope|type|entry|source|origin|enabled|repo|commit|destination|algorithm|digest|bytes|requires|dependencies|contributions|config|fields|issues|artifact|manifest|lock|packs) must (?:be|map) ",
    "(?:host\\.core, the tested core range,|artifact identity|\\w+) is required(?:$| \\()",
    "must (?:be|map) ",
    "(?:a contribution|a field|a lock entry) is a mapping$",
    "not a pack id$",
    "a pack cannot depend on itself$",
    "a command names ",
    "at most \\d+ paths$",
    "globs are not supported: ",
    "a path must be relative ",
    "field names are ",
    "an enum needs ",
    "a secret field ",
    "a version range is a string ",
    "a release entry needs ",
    "an adopted entry has ",
    "repo is recorded ",
    "(?:manifest|lock) is (?:too large|larger than \\d+ bytes)$",
    "cannot read (?:manifest|lock): E[A-Z]+$",
  ].join("|")})`,
);
/** The texts that repeat something, and how they are said. */
const REPEATS: [RegExp, string][] = [
  [/^(manifest|lock) is not valid (YAML|JSON): [\s\S]*$/, "$1 is not valid $2"],
  [/^cannot read (manifest|lock): (?!E[A-Z]+$)[\s\S]*$/, "cannot read $1"],
  [/^(?:not a version(?: comparator)?: [\s\S]*|empty version range)$/, 'not a range of versions, like ">=0.65.0"'],
  [/^'[\s\S]*' is listed twice$/, "it is listed twice"],
  [/^'[\s\S]*' is both required and optional$/, "it is both required and optional"],
  [/^contribution id '[\s\S]*' is used twice$/, "its id is used twice"],
  [/^a (provider|startup|job) contribution for '[\s\S]*' is already declared$/, "a $1 contribution for it is already declared"],
  [/^'[\s\S]*' is not listed under dependencies\.optional$/, "a pack in it is not listed under dependencies.optional"],
  [/^default must be a [\s\S]*$/, "default must be of the type of its field"],
  [/^'[\s\S]*' appears twice; only one value may be pinned$/, "it appears twice; only one value may be pinned"],
  [/^'[\s\S]*' is not a trusted source$/, "it is not a trusted source"],
];

/** The names from the top of the file as far as they are names: "$.config.fields.a b" is "$.config.fields". A name ends at a colon. */
function shownPlace(place: string): string {
  const names: string[] = [];
  for (const raw of place.split(".")) {
    const name = raw.split(":")[0]!;
    if (!NAME.test(name)) break;
    names.push(name);
    if (name !== raw) break;
  }
  return names.join(".");
}

/** "$.id: id is required". The place can hold a colon and the text doesn't begin with one, so the last text that is known counts. */
function item(text: string): string {
  for (let at = text.lastIndexOf(": "); at > 0; at = text.lastIndexOf(": ", at - 1)) {
    const said = text.slice(at + 2);
    const repeats = REPEATS.find(([known]) => known.test(said));
    if (repeats || FIXED.test(said)) return `${shownPlace(text.slice(0, at))}: ${repeats ? said.replace(repeats[0], repeats[1]) : said}`;
  }
  return `${shownPlace(text.split(": ")[0]!)}: it is not valid`;
}

/** Null for a message that is about something else. */
export function packCheckInWords(message: string): string | null {
  const [, begun, list, end = ""] = LIST.exec(message) ?? [];
  if (!begun || !list) return null;
  // The items are parted by "; ", and each begins with its place.
  return `${begun}${list.split(/; (?=\$[.:[])/).map(item).join("; ")}${end.startsWith(" ") ? "." : ""}${end}`;
}
