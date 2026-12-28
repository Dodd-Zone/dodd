// One search over the names of everything the dashboard holds (GET /api/names, the Ctrl K box): titles, keys, ids and
// slugs, never texts. Pure and client-safe; the reading is lib/data/names.ts.
//
// First a project, a mission or a roadmap whose whole name is the query. Then the same ranking for every kind: the whole
// key or id; a title that starts with the text; every word of the query at the start of a word; the text anywhere in the
// title; then in a key or id. At the same rank open before closed, then the newest; of the whole names the project comes
// before a mission and a roadmap. Upper and lower case and accents make no difference, and a query is a text, never a
// pattern.

export const NAME_KINDS = ["task", "project", "mission", "roadmap", "review", "library", "lesson", "job", "session"] as const;
export type NameKind = (typeof NAME_KINDS)[number];

export interface NameHit {
  kind: NameKind;
  id: string;
  title: string;
  /** What stands beside the title, in words or as the record's own key: a task's and a project's key; a mission's and
   *  a roadmap's project; what a waiting item or a lesson is; a Library item's path, a job's id, a session's source. */
  hint: string | null;
  href: string;
  /** The parts of `title` that the query matched: [start, length]. Empty when only a key or id did. */
  match: [start: number, length: number][];
}
export interface NameUnread { source: string; reason: string }
export interface NameSearch {
  query: string;
  /** The group of the best hit first. `total` counts every match of the kind, `hits` holds the first of them. */
  groups: { kind: NameKind; hits: NameHit[]; total: number }[];
  unread: NameUnread[];
}
export interface NameQuery { q: string; limit?: number; kind?: NameKind }

export const NAME_LIMIT = 6;
export const NAME_LIMIT_MAX = 20;
export const NAME_QUERY_MAX = 100;

/** One thing that can be found. `keys` are its key, id and slug. */
export interface NameRecord {
  kind: NameKind;
  id: string;
  title: string;
  hint: string | null;
  href: string;
  keys: string[];
  closed: boolean;
  /** When it last changed, in ms; 0 when its store doesn't say. */
  at: number;
}
/** A record with its names folded once, when it is loaded. */
export interface PreparedName extends NameRecord { folded: string; foldedKeys: string[]; /** The title as the query that names it whole. */ whole: string }

const ASCII = /^[\x00-\x7f]*$/;

/** The text in lower case without accents, and for each of its units where it comes from (null: the same place).
 *  Marks go from Latin and Greek letters, and ё reads as е. Other letters keep theirs: й is a letter of its own.
 *  The Greek final ς reads as σ and the Armenian և as եվ, which is how their capitals come back in lower case. */
export function fold(text: string): { text: string; map: [from: number, to: number][] | null } {
  if (ASCII.test(text)) return { text: text.toLowerCase(), map: null };
  let out = "";
  const map: [number, number][] = [];
  for (const m of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const lower = foldLetter(m[0]);
    out += lower;
    for (let i = 0; i < lower.length; i += 1) map.push([m.index, m.index + m[0].length]);
  }
  return { text: out, map };
}

/** One letter with its marks. Thousands of titles are folded at once and hold the same few hundred letters, so each is worked out once. */
const folded = new Map<string, string>();
function foldLetter(letter: string): string {
  const known = folded.get(letter);
  if (known !== undefined) return known;
  const composed = letter.normalize("NFC"), parts = composed.normalize("NFD");
  const plain = /^[\p{Script=Latin}\p{Script=Greek}]|^[Ее]̈/u.test(parts) ? parts.replace(/\p{M}/gu, "") : composed;
  const lower = plain.toLowerCase().replace(/ς/g, "σ").replace(/և/g, "եվ");
  if (folded.size >= 5_000) folded.clear();
  folded.set(letter, lower);
  return lower;
}

export function prepareName(record: NameRecord): PreparedName {
  const text = fold(record.title).text, clean = cleanQuery(record.title);
  return { ...record, folded: text, whole: clean === record.title ? text : fold(clean).text, foldedKeys: record.keys.filter(Boolean).map((k) => fold(k).text) };
}

/** A query as it is searched: at most 100 characters, one space between words. */
export function cleanQuery(q: string): string {
  return [...q.replace(/\s+/g, " ").trim()].slice(0, NAME_QUERY_MAX).join("").trim();
}

/** Where `word` first stands at the start of a word of `text`, or -1. */
function wordStart(text: string, word: string): number {
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    if (!/[\p{L}\p{N}]$/u.test(text.slice(Math.max(0, i - 2), i))) return i;
  }
  return -1;
}

/** The rank of a project, mission or roadmap that has exactly the name asked for: before everything else. */
const WHOLE_NAME = -1;
const NAMED: readonly NameKind[] = ["project", "mission", "roadmap"];

function rankOf(name: PreparedName, query: string, words: string[]): number | null {
  if (name.whole === query && NAMED.includes(name.kind)) return WHOLE_NAME;
  if (name.foldedKeys.includes(query)) return 0;
  if (name.folded.startsWith(query)) return 1;
  if (words.every((w) => wordStart(name.folded, w) >= 0)) return 2;
  if (name.folded.includes(query)) return 3;
  return name.foldedKeys.some((k) => k.includes(query)) ? 4 : null;
}

/** The matched parts of the title as it is written. */
function matchesOf(name: PreparedName, rank: number, query: string, words: string[]): NameHit["match"] {
  const found: [number, number][] = rank === 2
    ? words.map((w) => [wordStart(name.folded, w), w.length] as [number, number])
    : name.folded.includes(query) ? [[name.folded.indexOf(query), query.length]]
    // Written with other spaces than the query.
    : rank === WHOLE_NAME ? [[0, name.folded.length]] : [];
  const { map } = fold(name.title);
  const parts = found.map(([at, length]): [number, number] => (map ? [map[at][0], map[at + length - 1][1]] : [at, at + length])).sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const [from, to] of parts) {
    const last = joined.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else joined.push([from, to]);
  }
  return joined.map(([from, to]) => [from, to - from]);
}

interface Ranked { name: PreparedName; rank: number }
const byState = (a: Ranked, b: Ranked) => a.rank - b.rank || Number(a.name.closed) - Number(b.name.closed);
const byRank = (a: Ranked, b: Ranked) => byState(a, b) || b.name.at - a.name.at;
/** The order of two kinds, by the best hit of each. */
const byBest = (a: Ranked, b: Ranked) => byState(a, b) || (a.rank === WHOLE_NAME ? 0 : b.name.at - a.name.at);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** "Step 2" before "Step 10". */
const numbered = new Intl.Collator("en", { numeric: true });

/** The hits of a query, by kind. An empty query has none. */
export function searchNames(names: readonly PreparedName[], { q, limit = NAME_LIMIT, kind }: NameQuery): NameSearch["groups"] {
  const query = fold(cleanQuery(q)).text;
  if (!query) return [];
  const words = query.split(" ");
  const found = new Map<NameKind, Ranked[]>();
  for (const name of names) {
    if (kind && name.kind !== kind) continue;
    const rank = rankOf(name, query, words);
    if (rank === null) continue;
    const list = found.get(name.kind);
    if (list) list.push({ name, rank });
    else found.set(name.kind, [{ name, rank }]);
  }
  return [...found.entries()]
    .map(([group, list]) => ({ group, list: list.sort((a, b) => byRank(a, b) || numbered.compare(a.name.folded, b.name.folded) || byText(a.name.id, b.name.id)) }))
    .sort((a, b) => byBest(a.list[0], b.list[0]) || NAME_KINDS.indexOf(a.group) - NAME_KINDS.indexOf(b.group))
    .map(({ group, list }) => ({
      kind: group,
      total: list.length,
      hits: list.slice(0, Math.min(Math.max(1, limit), NAME_LIMIT_MAX)).map(({ name, rank }): NameHit => ({
        kind: group, id: name.id, title: name.title, hint: name.hint, href: name.href, match: matchesOf(name, rank, query, words),
      })),
    }));
}

/** The parameters of GET /api/names, or a sentence saying which one is wrong. */
export function parseNameQuery(sp: URLSearchParams): NameQuery | string {
  const limit = sp.get("limit") || undefined;
  if (limit !== undefined && !/^([1-9]|1\d|20)$/.test(limit)) return `limit: a number from 1 to ${NAME_LIMIT_MAX}`;
  const kind = sp.get("kind") || undefined;
  if (kind !== undefined && !(NAME_KINDS as readonly string[]).includes(kind)) return `kind: ${NAME_KINDS.join(", ")}`;
  return { q: cleanQuery(sp.get("q") ?? ""), limit: limit === undefined ? NAME_LIMIT : Number(limit), kind: kind as NameKind | undefined };
}
