// content/tasks/settings.yaml is also edited by hand. This changes its text where the settings differ and leaves every
// other byte: comments, blank lines, the order of keys, unknown keys, quotes and line ends. It may give up (it throws) or be
// wrong on a rare form, so the caller reads the text back before it writes it.
//
// Whose a comment is: a comment goes with the entry it touches, first the one below it, but directly under an entry and
// indented like its fields it goes with that one; a block that touches no entry belongs to the list and stays.

import { isDeepStrictEqual } from "node:util";
import { isAlias, isMap, isScalar, isSeq, parseDocument, stringify, type Node, type Pair, type YAMLMap, type YAMLSeq } from "yaml";

type Fields = Record<string, unknown>;
interface Edit { from: number; to: number; text: string }
/** An entry of a list that has its own lines: `start` and `end` are line starts, `stop` is where its value ends. */
interface Lines { node: Node; start: number; end: number; stop: number }

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether the file already says what is asked. A default that somebody wrote out says the same as no field at all. */
export function saysSame(stored: unknown, asked: unknown, name = ""): boolean {
  if (asked === undefined) {
    return stored === undefined || stored === "" || (Array.isArray(stored) && !stored.length) || (name === "board" && stored === true) || (name === "tone" && stored === "none");
  }
  if (Array.isArray(stored) && Array.isArray(asked)) return stored.length === asked.length && stored.every((entry, i) => saysSame(entry, asked[i]));
  if (isFields(stored) && isFields(asked)) return [...new Set([...Object.keys(stored), ...Object.keys(asked)])].every((key) => saysSame(stored[key], asked[key], key));
  return isDeepStrictEqual(stored, asked);
}

const idOf = (entry: unknown) => (isFields(entry) ? entry.key ?? entry.id : entry);
const nameOf = (entry: unknown) => (isFields(entry) ? entry.name ?? entry.label : undefined);

/** For each asked entry the stored one it was, or -1: by its id, else by its name (an entry with a new id). */
function matches(stored: readonly unknown[], asked: readonly unknown[]): number[] {
  const free = new Set(stored.keys());
  const take = (of: (entry: unknown) => unknown, entry: unknown) => {
    const at = of(entry) === undefined ? undefined : [...free].find((i) => of(stored[i]) === of(entry));
    if (at !== undefined) free.delete(at);
    return at ?? -1;
  };
  const byId = asked.map((entry) => take(idOf, entry));
  return byId.map((at, i) => (at < 0 ? take(nameOf, asked[i]) : at));
}

/** A value on one line, as it can stand between brackets. */
function inFlow(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inFlow).join(", ")}]`;
  if (isFields(value)) return `{ ${Object.entries(value).map(([key, v]) => `${key}: ${inFlow(v)}`).join(", ")} }`;
  const text = stringify([value], { collectionStyle: "flow", lineWidth: 0, flowCollectionPadding: false }).trimEnd();
  return text.includes("\n") ? JSON.stringify(value) : text.slice(1, -1);
}

// The lines of a field and of an entry as the whole file's stringify writes them, without their indent. `depth` 1 is inside an entry.
const linesOf = (value: unknown, cut: number) => stringify(value).trimEnd().split("\n").map((line) => line.slice(cut));
const fieldLines = (name: string, value: unknown, depth: number) => (depth ? linesOf({ list: [{ [name]: value }] }, 4).slice(1) : linesOf({ [name]: value }, 0));
const entryLines = (value: unknown, depth: number) => (depth ? linesOf({ list: [{ field: [value] }] }, 6).slice(2) : linesOf({ list: [value] }, 2).slice(1));

/** `text` with the lists and fields of `asked` where it says something else. `stored` is what it says now, `order` the order in which the
 *  program writes fields. `text` has no byte order mark. */
export function editSettingsText(text: string, stored: Fields, asked: Fields, order: readonly string[]): string {
  const known = [...new Set(order)];
  const changed = (was: Fields, now: Fields) => known.filter((name) => !saysSame(was[name], now[name], name));
  const eol = /\r?\n/.exec(text)?.[0] ?? "\n";
  const cut = !text.endsWith("\n");
  const src = cut ? text + eol : text;
  const doc = parseDocument(src, { keepSourceTokens: true });
  if (doc.errors.length || (doc.contents !== null && (!isMap(doc.contents) || doc.contents.flow))) throw new Error("not a mapping with a line for each key");

  const lineStart = (i: number) => src.lastIndexOf("\n", i - 1) + 1;
  const lineEnd = (i: number) => src.indexOf("\n", i) + 1 || src.length;
  const column = (i: number) => i - lineStart(i);
  const joined = (lines: readonly string[], indent: number) => lines.map((line) => (line ? " ".repeat(indent) + line : "") + eol).join("");
  const linesOfText = (part: string): string[] => part.match(/[^\n]*\n/g) ?? [];
  const blank = (line: string) => !line.trim();
  const indentOf = (line: string) => line.length - line.trimStart().length;
  const apply = (edits: readonly Edit[], from: number, to: number) => {
    let out = "", at = from;
    for (const edit of [...edits].sort((a, b) => a.from - b.from || a.to - b.to)) {
      if (edit.from < at) throw new Error("two changes in one place");
      out += src.slice(at, edit.from) + edit.text;
      at = edit.to;
    }
    return out + src.slice(at, to);
  };

  /** Where the text of a node ends, without the comment and the line end that follow. */
  function stopOf(node: Node): number {
    if ((isMap(node) || isSeq(node)) && !node.flow && node.items.length) {
      const last = node.items.at(-1) as Pair<Node, Node | null> | Node;
      return stopOf("key" in last ? last.value ?? last.key : last as Node);
    }
    let end = node.range![1];
    while (end > node.range![0] && /\s/.test(src[end - 1])) end -= 1;
    return end;
  }
  const pairsOf = (map: YAMLMap) => map.items as Pair<Node, Node | null>[];
  const nameIn = (pair: Pair<Node, Node | null>) => (isScalar(pair.key) ? pair.key.value : undefined);
  const keyAt = (pair: Pair<Node, Node | null>) => pair.key.range![0];
  const isNull = (node: Node | null) => !node || (isScalar(node) && node.value === null);
  const colonOf = (pair: Pair<Node, Node | null>) => src.indexOf(":", pair.key.range![1]) + 1;
  const stopOfPair = (pair: Pair<Node, Node | null>) => (isNull(pair.value) && !(pair.value as { source?: string } | null)?.source ? colonOf(pair) : stopOf(pair.value!));

  /** The start of the line after the last comment that follows and is indented deeper than `indent`. */
  function afterComments(from: number, indent: number): number {
    let end = from;
    for (let at = from; at < src.length; at = lineEnd(at)) {
      const line = src.slice(at, lineEnd(at));
      if (blank(line)) continue;
      if (!line.trimStart().startsWith("#") || indentOf(line) <= indent) break;
      end = lineEnd(at);
    }
    return end;
  }
  /** The end of the lines of a field, with the comments directly below it that are indented deeper. */
  function endOfPair(pair: Pair<Node, Node | null>): number {
    let end = lineEnd(stopOfPair(pair));
    for (let line = src.slice(end, lineEnd(end)); line.trimStart().startsWith("#") && indentOf(line) > column(keyAt(pair)); line = src.slice(end, lineEnd(end))) end = lineEnd(end);
    return end;
  }
  /** Whether the next line that isn't blank is a comment indented deeper than `indent`: below a value of several lines it would be read as part of it. */
  const wouldTake = (from: number, indent: number) => afterComments(from, indent) > from;
  const endOfEntry = (node: Node) => (isMap(node) && !node.flow && node.items.length ? endOfPair(pairsOf(node).at(-1)!) : lineEnd(stopOf(node)));
  /** The end of a list. In the whole file also after a blank line: what stands there is about the list. */
  const endOfList = (pair: Pair<Node, Node | null>, depth: number) => (depth ? endOfPair(pair) : afterComments(lineEnd(stopOfPair(pair)), column(keyAt(pair))));

  /** The entries of a list, each on lines of its own, in their new order with their comments. `from` to `to` are the lines between the list's
   *  key (or its opening bracket) and what follows the list. */
  function reordered(items: readonly Lines[], from: number, to: number, was: readonly unknown[], now: readonly unknown[], depth: number, flow: boolean): string {
    const dash = indentOf(src.slice(items[0].start, items[0].end));
    const above: string[] = [], below: string[] = [], loose: string[] = [];
    // Between two entries, before the first and after the last: whose the lines are.
    for (let i = 0; i <= items.length; i += 1) {
      const lines = linesOfText(src.slice(i ? items[i - 1].end : from, items[i]?.start ?? to));
      let head = 0, tail = lines.length;
      if (i) {
        const other = lines.findIndex((line) => blank(line) || indentOf(line) <= dash);
        head = other < 0 ? lines.length : other;
      }
      if (i < items.length) while (tail > head && !blank(lines[tail - 1])) tail -= 1;
      if (i) while (head < tail && !blank(lines[head])) head += 1;
      if (i) below.push(lines.slice(0, head).join(""));
      above.push(lines.slice(tail).join(""));
      loose.push(lines.slice(head, tail).join(""));
    }
    const at = matches(was, now);
    const stays = [...at].filter((i) => i >= 0).sort((a, b) => a - b);
    // What stood before a removed entry comes together with what stood before the next one: comments stay, blank lines don't add up.
    const leading = (part: string) => part.replace(/^(?:[ \t]*\r?\n)+/, ""), closed = (part: string) => part.replace(/(?:[ \t]*\r?\n)+$/, eol);
    const between = (after: number, upTo: number) => {
      const parts = loose.slice(after + 1, upTo + 1), said = parts.filter((part) => part.trim());
      if (!said.length) return after < 0 || upTo === items.length ? parts[after < 0 ? 0 : parts.length - 1] : parts.reduce((a, b) => (b.length > a.length ? b : a));
      const together = said.reduce((a, b) => a + leading(b));
      return after < 0 && blank(loose[0]) ? leading(together) : together;
    };
    const last = (rest: string) => (loose.at(-1) ? rest : closed(rest));
    const spaced = items.length > 1 && loose.slice(1, -1).every((part) => /^[ \t]*\r?\n/.test(part)) ? eol : "";
    let out = between(-1, stays[0] ?? items.length), kept = 0, open = false;
    if (!stays.length && now.length && out.trim()) out = closed(out) + eol;
    now.forEach((entry, n) => {
      const i = at[n];
      if (n) {
        const gap = i >= 0 && kept ? between(stays[kept - 1], stays[kept]) : spaced;
        // A comment below the entry before would touch this one, and go with it the next time.
        out += gap || (open ? eol : "");
      }
      open = false;
      if (i < 0) return void (out += joined(flow ? [`${inFlow(entry)},`] : entryLines(entry, depth), dash));
      kept += 1;
      const item = items[i], edits = entryEdits(item.node, was[i], entry, depth);
      if (flow && n < now.length - 1 && !src.slice(item.stop, item.end).trimStart().startsWith(",")) edits.push({ from: item.stop, to: item.stop, text: "," });
      out += above[i] + apply(edits, item.start, item.end) + below[i];
      const end = linesOfText(below[i]).at(-1);
      open = end !== undefined && indentOf(end) <= dash;
    });
    if (!stays.length) return now.length ? out : last(out);
    const rest = between(stays.at(-1)!, items.length) || (open && !dash ? eol : "");
    return out + last(rest);
  }

  /** A list between brackets. */
  function flowEdits(list: YAMLSeq, was: readonly unknown[], now: readonly unknown[], depth: number): Edit[] {
    const [start, end] = list.range!;
    const nodes = list.items as Node[];
    const items = nodes.map((node) => ({ node, start: lineStart(node.range![0]), end: lineEnd(stopOf(node)), stop: stopOf(node) }));
    const own = ({ node, stop, start: a, end: b }: Lines) => !src.slice(a, node.range![0]).trim() && /^\s*,?\s*(#.*)?\s*$/.test(src.slice(stop, b));
    if (src.slice(start, end).includes("\n") && items.every(own) && !src.slice(lineStart(end - 1), end - 1).trim()) {
      const [from, to] = [lineEnd(start), lineStart(end - 1)];
      const text = reordered(items, from, to, was, now, depth, true);
      if (now.length || text.trim() || src.slice(start, from).includes("#")) return [{ from, to, text }];
      return [{ from: start, to: end, text: "[]" }];
    }
    if ([...nodes, null].some((node, i) => src.slice(i ? stopOf(nodes[i - 1]) : start, node?.range![0] ?? end).includes("#"))) throw new Error("comments between entries that share a line");
    const pad = src[start + 1] === " " ? " " : "";
    const at = matches(was, now);
    const text = now.map((entry, n) => (at[n] < 0 ? inFlow(entry) : apply(entryEdits(nodes[at[n]], was[at[n]], entry, depth), nodes[at[n]].range![0], stopOf(nodes[at[n]])))).join(", ");
    return [{ from: start, to: end, text: `[${pad}${text}${pad}]` }];
  }

  function listEdits(pair: Pair<Node, Node | null>, was: readonly unknown[], now: readonly unknown[], depth: number, flow: boolean): Edit[] {
    const list = pair.value;
    if (isSeq(list) && list.flow && list.items.length) return flowEdits(list, was, now, depth);
    if (isSeq(list) && !list.flow) {
      // The dash may stand on a line above the entry's first field.
      const tokens = (list.srcToken as { items: { start: { type: string; offset: number }[] }[] }).items;
      const dashes = tokens.flatMap(({ start }) => start.find(({ type }) => type === "seq-item-ind")?.offset ?? []);
      const items = (list.items as Node[]).map((node, i) => ({ node, start: lineStart(dashes[i]), end: endOfEntry(node), stop: stopOf(node) }));
      const from = lineEnd(colonOf(pair)), to = endOfList(pair, depth);
      const none = now.length ? [] : [{ from: colonOf(pair), to: colonOf(pair), text: " []" }];
      return [...none, { from, to, text: reordered(items, from, to, was, now, depth, false) }];
    }
    // The list is empty, or its key has nothing after it.
    if (flow || !now.length) return [{ from: colonOf(pair), to: stopOfPair(pair), text: ` ${inFlow(now)}` }];
    const at = endOfList(pair, depth);
    // Comments below an empty list are about the list: the blank line keeps them apart from its first entry.
    const text = (at > lineEnd(stopOfPair(pair)) ? eol : "") + joined(now.flatMap((entry) => entryLines(entry, depth)), depth ? column(keyAt(pair)) + 2 : 2);
    return [{ from: colonOf(pair), to: stopOfPair(pair), text: "" }, { from: at, to: at, text }];
  }

  function entryEdits(node: Node, was: unknown, now: unknown, depth: number): Edit[] {
    if (saysSame(was, now)) return [];
    if (!isMap(node) || !isFields(was) || !isFields(now)) throw new Error("an entry that is not a mapping");
    return mapEdits(node, was, now, depth + 1);
  }

  /** The changes of the fields of a mapping: of an entry, or of the whole file. A comment above a field stays, the one beside it goes with it. */
  function mapEdits(map: YAMLMap, was: Fields, now: Fields, depth: number): Edit[] {
    const edits: Edit[] = [];
    const pairs = pairsOf(map), flow = Boolean(map.flow);
    const names = changed(was, now), place = (pair: Pair<Node, Node | null>) => known.indexOf(String(nameIn(pair)));
    const gone = (pair: Pair<Node, Node | null>) => names.includes(String(nameIn(pair))) && now[String(nameIn(pair))] === undefined;
    const left = pairs.filter((pair) => !gone(pair));
    const own = (pair: Pair<Node, Node | null>) => !src.slice(lineStart(keyAt(pair)), keyAt(pair)).trim() && /^\s*,?\s*(#.*)?\s*$/.test(src.slice(stopOfPair(pair), lineEnd(stopOfPair(pair))));
    /** The fields from `a` to before `b` go, and `b` comes in the place of the first. The comments above a field stay above it. */
    const cutHead = (a: number, b: number): Edit => {
      const kept = pairs.slice(a, b).map((pair, n) => src.slice(flow ? lineEnd(stopOfPair(pair)) : endOfPair(pair), lineStart(keyAt(pairs[a + n + 1])))).filter((part) => part.trim()).join("");
      const [from, to] = [keyAt(pairs[a]), keyAt(pairs[b])];
      if (!kept) return { from, to, text: "" };
      const line = src.slice(lineStart(from), from).trimEnd();
      return { from: lineStart(from) + line.length, to, text: (line ? eol : "") + kept + " ".repeat(indentOf(src.slice(lineStart(to), to + 1))) };
    };
    // Fields that begin on the line of the dash or the bracket go together, up to the first one that stays.
    const head = pairs.length && !own(pairs[0]) ? pairs.findIndex((pair) => !gone(pair)) : 0;
    if (head > 0) edits.push(cutHead(0, head));
    for (const name of names) {
      const value = now[name], i = pairs.findIndex((pair) => nameIn(pair) === name), pair = pairs[i];
      if (value === undefined) {
        if (i < head) continue;
        if (own(pair)) edits.push({ from: lineStart(keyAt(pair)), to: flow ? lineEnd(stopOfPair(pair)) : endOfPair(pair), text: "" });
        else if (pairs.slice(0, i).every(gone)) edits.push(cutHead(i, i + 1));
        else edits.push({ from: flow ? stopOfPair(pairs[i - 1]) : keyAt(pair), to: stopOfPair(pair), text: "" });
      } else if (!pair) {
        // After the last field that the program writes before it, so in the same place as in a file it writes itself.
        const before = left.filter((p) => place(p) >= 0 && place(p) < known.indexOf(name)).at(-1) ?? left.at(-1)!;
        const at = flow ? stopOfPair(before) : endOfPair(before);
        const indent = column(keyAt(pairs[0])), lines = fieldLines(name, value, depth);
        const one = typeof value === "string" && lines.length > 1 && wouldTake(at, indent);
        edits.push({ from: at, to: at, text: flow ? `, ${name}: ${inFlow(value)}` : joined(one ? [`${name}: ${inFlow(value)}`] : lines, indent) });
      } else if (Array.isArray(value)) {
        edits.push(...listEdits(pair, was[name] as unknown[], value, depth, flow));
      } else {
        edits.push(valueEdit(pair, name, value, depth, flow));
      }
    }
    return edits;
  }

  function valueEdit(pair: Pair<Node, Node | null>, name: string, value: unknown, depth: number, flow: boolean): Edit {
    if (isNull(pair.value)) return { from: colonOf(pair), to: colonOf(pair), text: ` ${inFlow(value)}` };
    const node = pair.value!, from = node.range![0], to = stopOf(node);
    const old = src.slice(from, to);
    // "description: >- # note": the comment stands on the first line of the value.
    const note = isScalar(node) && /^BLOCK/.test(String(node.type)) ? /^[^\n]*?(\s+#[^\r\n]*)/.exec(old)?.[1] ?? "" : "";
    const [first, ...more] = fieldLines(name, value, depth);
    const plain = first.slice(name.length + 2);
    if (flow) return { from, to, text: inFlow(value) };
    if (!more.length) return { from, to, text: plain + note };
    // A value of several lines needs its key's line, and has no room for a comment.
    if (note || isAlias(node) || lineStart(from) !== lineStart(keyAt(pair)) || !blank(src.slice(to, lineEnd(to))) || wouldTake(lineEnd(to), column(keyAt(pair)))) return { from, to, text: inFlow(value) + note };
    return { from, to, text: [plain, ...more.map((line) => (line ? " ".repeat(column(keyAt(pair))) + line : ""))].join(eol) };
  }

  let out: string;
  if (doc.contents) out = apply(mapEdits(doc.contents as YAMLMap, stored, asked, 0), 0, src.length);
  else out = src + changed(stored, asked).map((name) => joined(fieldLines(name, asked[name], 0), 0)).join("");
  return cut && out.endsWith(eol) ? out.slice(0, -eol.length) : out;
}
