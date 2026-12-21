// sessionIdsInHead reads the session ids from a log's frontmatter with a linear row scan.
// 1. Randomized equivalence: on generated frontmatter (id keys and near misses, comments,
//    tabs and other whitespace, CRLF, quotes, lists, long whitespace runs) it returns exactly
//    what the previous pattern-based reader returned. That reader is kept below as the oracle.
// 2. Cost: the time per call grows in proportion to the row length. Measured as a ratio of
//    best-of-N times between a short and a long row, so a loaded machine does not fail it.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { SESSION_ID_KEYS, sessionIdsInHead } from "./session-roots.mjs";

// ---- the previous implementation, the oracle for the equivalence check
const LEGACY_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const LEGACY_KEY_LINE_RE = new RegExp(`^(?:${SESSION_ID_KEYS.join("|")}):\\s*(.*)$`);
function legacySessionIdsInHead(head) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(head ?? ""))?.[1];
  if (!fm) return [];
  const lines = fm.split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = LEGACY_KEY_LINE_RE.exec(lines[i]);
    if (!m) continue;
    const inline = m[1].replace(/\s+#.*$/, "").trim();
    if (inline) {
      out.push(...inline.replace(/^\[|\]$/g, "").split(",").map((v) => v.trim().replace(/^["']|["']$/g, "")));
    } else {
      for (let j = i + 1; j < lines.length && /^\s+-\s+/.test(lines[j]); j++) {
        out.push(lines[j].replace(/^\s+-\s+/, "").trim().replace(/^["']|["']$/g, ""));
      }
    }
  }
  return [...new Set(out.filter((id) => LEGACY_ID_RE.test(id)))];
}

// ---- 1. randomized equivalence
let seed = Number(process.env.SESSION_IDS_SEED ?? 0x5eed1d5) >>> 0;
const rand = () => {
  // mulberry32: deterministic, so a failure names a reproducible case
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const many = (n, make) => Array.from({ length: n }, make).join("");

const KEYS = [...SESSION_ID_KEYS, "session_idx", "Session_id", " session_id", "session-id", "session_i", "title", "codex_sessions", ""];
const SPACES = [" ", "  ", "\t", " \t ", "\v", "\f", "\u00a0", "\u3000", "\ufeff", "\r", "\u2028", "\u2029", "\n", ""];
const IDS = ["abcd1234-0000-1111", "efgh5678-x", "ZZZZ_zzzz_9999", "short", "x".repeat(81), "a".repeat(80), "id#hash12", "null", "~", "abc def12345"];
const BITS = ["#", " #", "\t#", "# note", "'", "\"", "[", "]", ",", ", ", "-", " - ", ":", "::", "\\", "\u2028", "\r", "x"];

const space = () => (rand() < 0.08 ? pick([" ", "\t", "\u00a0"]).repeat(1 + Math.floor(rand() * 300)) : many(Math.floor(rand() * 3), () => pick(SPACES)));
const token = () => (rand() < 0.6 ? pick(IDS) : pick(BITS));
const value = () => many(Math.floor(rand() * 6), () => (rand() < 0.5 ? space() : token()));
const listValue = () => `${pick(["[", "", "[ "])}${many(1 + Math.floor(rand() * 3), () => `${pick(["", "'", "\""])}${pick(IDS)}${pick(["", "'", "\""])}${pick([",", ", ", " ,"])}`)}${pick(["]", "", " ]"])}`;
function row() {
  const r = rand();
  if (r < 0.15) return `${space()}${pick(["-", "- ", "-\t"])}${space()}${pick(["", "'", "\""])}${pick(IDS)}${pick(["", "'", "\""])}${space()}`;
  if (r < 0.25) return value();
  const rest = rand() < 0.2 ? listValue() : value();
  return `${pick(KEYS)}${rand() < 0.9 ? ":" : ""}${space()}${rest}${rand() < 0.3 ? `${space()}#${value()}` : ""}`;
}
function head() {
  const eol = rand() < 0.5 ? "\n" : "\r\n";
  const rows = Array.from({ length: 1 + Math.floor(rand() * 8) }, row);
  const open = rand() < 0.95 ? `---${eol}` : pick(["--- \n", "x\n---\n", ""]);
  const close = rand() < 0.9 ? `${eol}---${eol}` : pick(["", "\n", "\n-- \n"]);
  return `${open}${rows.join(rand() < 0.9 ? eol : pick(["\n", "\r\n", "\r"]))}${close}body`;
}

const CASES = 20000;
let withIds = 0;
for (let n = 0; n < CASES; n++) {
  const text = head();
  const want = legacySessionIdsInHead(text);
  const got = sessionIdsInHead(text);
  if (want.length) withIds++;
  assert.deepEqual(got, want, `case ${n} differs: ${JSON.stringify(text)}`);
}
// The generator must exercise the reader, not only produce rows it ignores.
assert.ok(withIds > CASES / 10, `only ${withIds} of ${CASES} cases found an id`);

// Hand-picked rows the generator may rarely produce.
const id = "abcd1234-0000-1111";
const fixed = [
  `---\nsession_id: ${id}\n---\n`,
  `---\r\nsession_id: ${id}\r\n---\r\n`,
  `---\nsession_id:${id}\n---\n`,
  `---\nsession_id:\t${id}\t# a note\n---\n`,
  `---\nsession_id: ${id}# not a comment\n---\n`,
  `---\nsession_id: ${id} #c\n---\n`,
  `---\nsession_id: '${id}'\n---\n`,
  `---\nsession_ids: ["${id}", 'efgh5678-x'] # both\n---\n`,
  `---\nsession_ids:\n  - ${id}\n  - "efgh5678-x"\n---\n`,
  `---\nsession_ids:   \n  - ${id}\n---\n`,
  `---\nsession_ids: # list follows\n  - ${id}\n---\n`,
  `---\nsession_id: \r${id}\n---\n`,
  `---\nsession_id: ${id}\u2028x\n---\n`,
  `---\nsession_id: \u2028${id}\n---\n`,
  `---\nsession_id: ${id}${" ".repeat(5000)}\n---\n`,
  `---\nsession_id: ${" ".repeat(5000)}${id}\n---\n`,
  `---\nsession_id: ${id}${" ".repeat(5000)}#\n---\n`,
  `---\nsession_idx: ${id}\n---\n`,
  `---\n session_id: ${id}\n---\n`,
];
for (const text of fixed) assert.deepEqual(sessionIdsInHead(text), legacySessionIdsInHead(text), JSON.stringify(text.slice(0, 80)));

// ---- 2. linear cost
// Each shape is one id row with a long whitespace run, the most a row can hold inside a log head.
const SHAPES = {
  "run after the id": (n) => `---\nsession_id: ${id}${" ".repeat(n)}\n---\n`,
  "run before a line separator": (n) => `---\nsession_id:${" ".repeat(n)}x\u2028y\n---\n`,
  "tab run after a list": (n) => `---\nsession_ids: [${id}]${"\t".repeat(n)}x\n---\n`,
};
const SMALL = 1000;
const GROWTH = 16;
// Linear code grows about GROWTH times; quadratic code about GROWTH^2 times. The bound sits
// between them, far enough from both that scheduling noise moves neither across it.
const MAX_RATIO = GROWTH * 4;

/** Best-of-N time for one call, with enough calls per sample to rise above timer resolution. */
function cost(text) {
  let reps = 1;
  for (;;) {
    const t = performance.now();
    for (let i = 0; i < reps; i++) sessionIdsInHead(text);
    if (performance.now() - t >= 2 || reps >= 1 << 16) break;
    reps *= 2;
  }
  let best = Infinity;
  for (let s = 0; s < 5; s++) {
    const t = performance.now();
    for (let i = 0; i < reps; i++) sessionIdsInHead(text);
    best = Math.min(best, (performance.now() - t) / reps);
  }
  return best;
}

for (const [name, make] of Object.entries(SHAPES)) {
  cost(make(SMALL)); // warm up
  let ratio = Infinity;
  // Best of three attempts: a single unlucky sample on a busy machine does not fail the check.
  for (let attempt = 0; attempt < 3 && ratio > MAX_RATIO; attempt++) {
    ratio = cost(make(SMALL * GROWTH)) / cost(make(SMALL));
  }
  assert.ok(ratio <= MAX_RATIO, `${name}: cost grew ${ratio.toFixed(1)}x for a ${GROWTH}x longer row (limit ${MAX_RATIO}x)`);
}

console.log(`session-ids selftest: ${CASES} random heads and ${fixed.length} fixed rows match the previous reader; cost is linear in row length`);
