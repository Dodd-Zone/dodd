// @selftest react-server
// Frontmatter grammar, compatibility fixtures, inert body serialization and the limit for a header's size.
//
//   node --conditions=react-server --import tsx scripts/frontmatter-safety.selftest.ts
//
// The side effects the payloads try (a file written, a global set) are checked
// directly; "it threw" alone would not show that nothing ran.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readData, splitFrontmatter } from "@dodd/core-lib/frontmatter";
import { parseFrontmatter, stringifyFrontmatter, UnsafeFrontmatterError } from "../lib/frontmatter.mjs";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = "") {
  total += 1;
  if (cond) pass += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const controlPlane = path.resolve(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-fm-"));
const marker = path.join(tmp, "marker.txt");
const g = globalThis as Record<string, unknown>;

// A payload that proves execution two ways: a file on disk and a global.
const js = (open: string, eol = "\n") =>
  [
    open,
    `(require("fs").writeFileSync(${JSON.stringify(marker)}, "ran"), globalThis.__frontmatterPwn = true, { title: "x" })`,
    "---",
    "body",
    "",
  ].join(eol);

const executed = () => fs.existsSync(marker) || g.__frontmatterPwn === true;
const reset = () => {
  fs.rmSync(marker, { force: true });
  delete g.__frontmatterPwn;
};

// ---- refused: a file cannot select a code engine ----
const refused: Array<[string, string]> = [
  ["---js", js("---js")],
  ["---javascript", js("---javascript")],
  ["---JS (upper case)", js("---JS")],
  ["---JavaScript (mixed case)", js("---JavaScript")],
  ["--- js (space before the name)", js("--- js")],
  ["---js with trailing spaces", js("---js   ")],
  ["---js with CRLF", js("---js", "\r\n")],
  ["---javascript with CRLF", js("---javascript", "\r\n")],
  ["---js after a byte order mark", "﻿" + js("---js")],
  ["---coffee", js("---coffee")],
  ["---coffeescript", js("---coffeescript")],
  ["---cson", js("---cson")],
  ["---toml (unregistered)", js("---toml")],
  ["---constructor (inherited name)", js("---constructor")],
  ["---__proto__", js("---__proto__")],
  ["---toString", js("---toString")],
];
for (const [name, raw] of refused) {
  reset();
  let err: unknown = null;
  try {
    parseFrontmatter(raw);
  } catch (e) {
    err = e;
  }
  check(`${name}: throws`, err instanceof Error, String(err));
  check(`${name}: nothing ran`, !executed());
}
reset();
{
  let err: unknown = null;
  try {
    parseFrontmatter(js("---js"));
  } catch (e) {
    err = e;
  }
  check("---js throws UnsafeFrontmatterError naming the language", err instanceof UnsafeFrontmatterError && (err as UnsafeFrontmatterError).language === "js");
}

// Not a string: gray-matter would accept an object carrying its own language.
{
  let threw = false;
  try {
    parseFrontmatter({ content: js("---js"), language: "js" } as unknown as string);
  } catch {
    threw = true;
  }
  check("a non-string input is refused", threw && !executed());
}
reset();

const fixtures: Array<[string, object, string]> = [
  ["---\ntitle: Hello\ntags: [a, b]\nnested:\n  k: 1\n---\n\nBody\n", { title: "Hello", tags: ["a", "b"], nested: { k: 1 } }, "\nBody\n"],
  ["\uFEFF---YAML\r\ntitle: T\r\n---\r\nBody\r\n", { title: "T" }, "Body\r\n"],
  ['---json\n{"n":2}\n---\nBody', { n: 2 }, "Body"],
  ['---json\n\n---\nB', {}, "B"],
  ["---\nmode: 0777\n---\n", { mode: 511 }, ""],
  ["---yml\ntitle: T\n---", { title: "T" }, ""],
  ["---\n---\nBody", {}, "Body"],
  ["# Plain", {}, "# Plain"],
  ["---\na: b\n----\ntext", {}, "---\na: b\n----\ntext"],
  ["---\na: b\n--- x\ntext", {}, "---\na: b\n--- x\ntext"],
];
const attempt = <T>(fn: () => T): { ok: true; value: T } | { ok: false } => {
  try {
    return { ok: true, value: fn() };
  } catch {
    return { ok: false };
  }
};
for (const [raw, data, body] of fixtures) {
  const parsed = parseFrontmatter(raw);
  check("parsed fields and body for " + JSON.stringify(raw), JSON.stringify(parsed.data) === JSON.stringify(data) && parsed.content === body);
}

for (const separator of ["\u2028", "\u2029"]) {
  const data = { summary: `a${separator}---${separator}b` };
  for (const eol of ["\n", "\r\n"]) {
    const raw = `---json${eol}${JSON.stringify(data)}${eol}---${eol}Body`;
    const parsed = parseFrontmatter(raw);
    check("Unicode separator inside JSON does not close the header", parsed.data.summary === data.summary && parsed.content === "Body");
  }
  const raw = `---\na: b\n---${separator}`;
  const parsed = parseFrontmatter(raw);
  check("Unicode separator after dashes is not a closing fence", parsed.content === raw);
}

{
  const got = parseFrontmatter("---\ndate: 2026-11-16\n---\n").data.date;
  check("YAML dates still become Date objects", got instanceof Date);
}

// Malformed YAML is still an ordinary parse error, not a silent success.
{
  let threw = false;
  try {
    parseFrontmatter("---\ntitle: [unclosed\n---\nBody\n");
  } catch {
    threw = true;
  }
  check("malformed YAML still throws", threw);
}

// Writing is unchanged: same bytes as gray-matter, and it round-trips.
{
  const data = { title: "T", tags: ["a", "b"], status: "open" };
  const out = stringifyFrontmatter("\n# Body\n", data);
  check("writer preserves the existing YAML layout", out === "---\ntitle: T\ntags:\n  - a\n  - b\nstatus: open\n---\n\n# Body\n");
  const back = parseFrontmatter(out);
  check("stringified frontmatter parses back", JSON.stringify(back.data) === JSON.stringify(data) && back.content === "\n# Body\n");
}

// ---- S-11: the write path must not evaluate the body either ----
// matter.stringify(string, data) re-parses the string with gray-matter's default
// engines, so a body that opens with a `---js` fence ran at write time. The body
// is data on the way out; it must never be parsed. Same counter payload as above.
{
  const bodies: Array<[string, string]> = [
    ["---js", js("---js")],
    ["---javascript", js("---javascript")],
    ["---js with CRLF", js("---js", "\r\n")],
    ["---javascript with CRLF", js("---javascript", "\r\n")],
    ["---js with no closing fence", js("---js").split("\n").slice(0, 2).join("\n")],
    ["---js after a byte order mark", "﻿" + js("---js")],
  ];
  for (const [name, body] of bodies) {
    reset();
    const w = attempt(() => stringifyFrontmatter(body, { title: "T" }));
    check(`stringifyFrontmatter: body ${name} runs nothing`, !executed());
    const header = "---\ntitle: T\n---\n";
    const want = header + body + (body.endsWith("\n") ? "" : "\n");
    check(`stringifyFrontmatter: body ${name} is written unchanged`, w.ok && w.value === want, w.ok ? JSON.stringify(w.value.slice(0, 60)) : "threw");
    reset();
    // Reading the written file back may refuse it, but must run nothing.
    if (w.ok) attempt(() => parseFrontmatter(w.value));
    check(`parseFrontmatter: written file with body ${name} runs nothing`, !executed());
    reset();
    // The raw text as a file of its own: refused, never run.
    const r = attempt(() => parseFrontmatter(body));
    check(`parseFrontmatter: ${name} as a file runs nothing`, !executed() && (!r.ok || !body.startsWith("---")));
    reset();
  }
  const out = stringifyFrontmatter(js("---js"), { title: "T" });
  check("a body starting ---js sits under the file's own YAML block", out.startsWith("---\ntitle: T\n---\n"), JSON.stringify(out.slice(0, 40)));
  reset();
}

// Guard against reintroducing the removed engine-selecting parser.
{
  const repo = path.resolve(controlPlane, "..", "..");
  const skipDirs = new Set(["node_modules", ".next", ".next-build", ".git", "dist", "build", ".turbo", "coverage"]);
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!skipDirs.has(e.name)) walk(path.join(dir, e.name));
        continue;
      }
      if (!/\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/.test(e.name)) continue;
      const file = path.join(dir, e.name);
      if (file === fileURLToPath(import.meta.url)) continue;
      if (/gray-matter/.test(fs.readFileSync(file, "utf8").replace(/\/\/.*$/gm, ""))) offenders.push(path.relative(repo, file));
    }
  };
  for (const top of ["apps", "packages", "services", "modules", "ops", "plugins", "migrations"]) {
    const dir = path.join(repo, top);
    if (fs.existsSync(dir)) walk(dir);
  }
  check("no production file loads gray-matter", offenders.length === 0, offenders.join(", "));
}

// ---- a header has a limit: 100,000 characters when it is written out as JSON ----
const LIMIT = 100_000;
/** A made-up note whose header has exactly `size` characters when written out. */
const sized = (size: number, title = "Made up") => {
  const ten = (name: string) => `[${Array(10).fill(`*${name}`).join(", ")}]`;
  const yaml = (fill: number) => `title: ${title}\nword: &a abcdefgh\nrow: &b ${ten("a")}\ntable: &c ${ten("b")}\ntags: ${ten("c")}\nfill: ${"f".repeat(fill)}\n`;
  const one = (text: string) => ({ title, word: "abcdefgh", row: Array(10).fill("abcdefgh"), table: Array(10).fill(Array(10).fill("abcdefgh")), tags: Array(10).fill(Array(10).fill(Array(10).fill("abcdefgh"))), fill: text });
  return `---\n${yaml(size - JSON.stringify(one("")).length)}---\n\n# ${title}\n\nText.\n`;
};
const reasonOf = (raw: string) => {
  try {
    parseFrontmatter(raw);
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
{
  const at = attempt(() => parseFrontmatter(sized(LIMIT)));
  check("a header of exactly the limit is read", at.ok && JSON.stringify(at.value.data).length === LIMIT, at.ok ? String(JSON.stringify(at.value.data).length) : "threw");
  check("one character more is a header that can't be read, and the reason names the limit", /too large.*100,000/.test(reasonOf(sized(LIMIT + 1))), reasonOf(sized(LIMIT + 1)));

  const levels = ["x0: &x0 [a, a, a, a, a, a, a, a, a, a]", ...Array.from({ length: 6 }, (_, i) => `x${i + 1}: &x${i + 1} [${Array(10).fill(`*x${i}`).join(", ")}]`)].join("\n");
  const small = `---\ntitle: Small\n${levels}\n---\nBody\n`;
  check("the limit counts lists", /too large/.test(reasonOf(small)), reasonOf(small));
  for (const [name, yaml] of [["list", "x: &x [*x, *x]"], ["map", "x: &x {a: *x}"]] as const) {
    check(`the measuring of a ${name} stops at the limit`, /too large/.test(reasonOf(`---\n${yaml}\n---\nBody\n`)));
  }
  for (const [name, raw] of [
    ["JSON", `---json\n${JSON.stringify({ a: "j".repeat(LIMIT) })}\n---\nBody\n`],
    ["a long name of a field", `---json\n${JSON.stringify({ ["k".repeat(LIMIT)]: 1 })}\n---\nBody\n`],
    ["bytes", `---\na: !!binary ${Buffer.alloc(LIMIT / 2).toString("base64")}\n---\nBody\n`],
    ["special characters", `---json\n${JSON.stringify({ a: "\u0001".repeat(LIMIT / 5) })}\n---\nBody\n`],
  ] as const) check(`the limit counts ${name}`, /too large/.test(reasonOf(raw)), reasonOf(raw));
  // Each kind of value counts with what it takes: filled up to the limit the header is read, one character more is refused.
  for (const [name, value] of [["numbers", -12.5], ["true and false", true], ["empty values", null]] as const) {
    const filled = (size: number) => {
      const data = { a: Array(100).fill(value), fill: "" };
      data.fill = "f".repeat(size - JSON.stringify(data).length);
      return `---json\n${JSON.stringify(data)}\n---\nBody\n`;
    };
    check(`the limit counts ${name}`, reasonOf(filled(LIMIT)) === "" && /too large/.test(reasonOf(filled(LIMIT + 1))));
  }
  const dates = (n: number) => `---\ndays: [${Array(n).fill("2026-01-01").join(", ")}]\n---\nBody\n`;
  check("the limit counts dates", reasonOf(dates(3_700)) === "" && /too large/.test(reasonOf(dates(3_704))));
  // The reader of tasks and lessons makes sets and maps of these.
  const strict = (yaml: string) => attempt(() => readData(splitFrontmatter(`---\n${yaml}\n---\nBody\n`)!)).ok;
  const long = (n: number) => "k".repeat(n);
  check("the limit counts sets", strict(`a: !!set {${long(900)}}`) && !strict(`a: !!set {${Array.from({ length: 120 }, (_, i) => long(900) + i).join(", ")}}`));
  check("the limit counts maps in order", strict(`a: !!omap [b: ${long(900)}]`) && !strict(`a: !!omap [${Array.from({ length: 120 }, (_, i) => `b${i}: ${long(900)}`).join(", ")}]`));
  check("a long text under a small header does not count", reasonOf(`---\ntitle: T\n---\n${"b".repeat(LIMIT * 2)}`) === "");
}

void (async () => {
  // What the readers make of it. Paths are taken from the environment when these modules load.
  process.env.DODD_HOME = tmp;
  process.env.PORT = "1";
  fs.writeFileSync(path.join(tmp, "dodd.config.yaml"), "moduleRoots: []\n");
  const note = (name: string) => `vault/learnings/${name}/README.md`;
  const put = (name: string, text: string) => {
    const file = path.join(tmp, "content", note(name));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  const NOTES = 20;
  for (let i = 0; i < NOTES; i++) put(`under-${i}`, sized(LIMIT, `Under ${i}`));
  const over = put("over", sized(LIMIT + 1, "Over"));
  const broken = put("broken", "---\ntitle: [unclosed\n---\n\n# Broken\n");
  const before = [over, broken].map((file) => `${fs.statSync(file).mtimeMs} ${fs.readFileSync(file, "utf8")}`);

  const { readItems } = await import("../lib/scan.ts");
  const { readDoc, readListing } = await import("../lib/data/doc-cache.ts");
  const { splitFrontmatter: taskParts, taskFileData } = await import("@dodd/tasks");
  const { items, problems } = readItems();
  const under = items.filter((it) => /^Under \d+$/.test(it.title));
  check("many notes just under the limit are all read, with their fields", under.length === NOTES && under.every((it) => it.tags.length === 10), `${under.length} of ${NOTES}`);
  check("each of them stays within its limit in the list", under.every((it) => JSON.stringify(it).length < LIMIT));
  check("a list names the note above the limit like the one with broken YAML, and no other", problems.map((p) => `${p.id} ${p.header}`).sort().join() === `${note("broken")} true,${note("over")} true`, JSON.stringify(problems));
  check("the reason says what is wrong", /too large.*100,000/.test(problems.find((p) => p.id === note("over"))?.reason ?? ""));
  const listed = items.find((it) => it.id === note("over"));
  check("the note stays in the list, and none of its fields goes with it", !!listed && listed.tags.length === 0, JSON.stringify(listed)?.slice(0, 200));
  check("its whole text is still there to read", readDoc(over)?.content === fs.readFileSync(over, "utf8") && Object.keys(readListing(over)?.data ?? { x: 1 }).length === 0);

  const refuses = (fn: () => unknown) => !attempt(fn).ok;
  const large = `---json\n${JSON.stringify({ title: "T", a: "j".repeat(LIMIT) })}\n---\nBody\n`;
  check("the reader of tasks and inbox notes refuses it as it refuses broken YAML", refuses(() => taskParts(large)) && refuses(() => taskFileData(large)) && refuses(() => taskParts("---\ntitle: [unclosed\n---\n")));
  check("no file was changed", [over, broken].every((file, i) => `${fs.statSync(file).mtimeMs} ${fs.readFileSync(file, "utf8")}` === before[i]));

  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  console.log(`\n${pass}/${total} passed`);
  process.exit(pass === total ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
