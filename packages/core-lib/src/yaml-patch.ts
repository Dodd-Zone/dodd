// Patch a YAML mapping in place. Every key the patch does not name keeps its bytes: comments, blank
// lines, quoting, flow style, key order and the line ending. A patched key is rewritten on its own
// lines (its trailing comment stays); a new key is appended to its map.
//
// A patch value of `null` deletes the key, a plain object merges key by key, and anything else (a
// scalar or a list) replaces the value. A map left empty by deletions is removed with its key.

import { isMap, isNode, isScalar, isSeq, parseDocument, stringify, type YAMLMap } from "yaml";

export type YamlPatch = { [key: string]: unknown };

interface Edit { start: number; end: number; text: string }

/** `next` is `old` with items added at the end (strings only). */
const grows = (old: unknown, next: unknown[]) => Array.isArray(old) && old.length <= next.length && old.every((v, i) => typeof v === "string" && v === next[i]);
/** `next` is `old` with some items taken out, in the same order, and not all of them. */
const shrinks = (old: unknown, next: unknown[]) => {
  if (!Array.isArray(old) || !next.length || next.length >= old.length) return false;
  let kept = 0;
  for (const item of old) if (item === next[kept]) kept += 1;
  return kept === next.length;
};
const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The JS value with the patch applied (the same rules), for a value that cannot be edited in place. */
function mergeJs(current: unknown, patch: YamlPatch): Record<string, unknown> {
  const out: Record<string, unknown> = plain(current) ? { ...current } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else if (plain(value)) {
      const merged = mergeJs(out[key], value);
      if (Object.keys(merged).length) out[key] = merged;
      else delete out[key];
    } else if (value !== undefined) out[key] = value;
  }
  return out;
}

/** `keepItems`: a block list of single values that only loses items has their lines cut out; every other item and every comment line
 *  stays. Without it such a list is written again. */
export function patchYamlText(text: string, patch: YamlPatch, options: { keepItems?: boolean } = {}): string {
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) throw new Error("A YAML mapping is required.");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lineStart = (i: number) => text.lastIndexOf("\n", i - 1) + 1;
  const lineEnd = (i: number) => {
    const n = text.indexOf("\n", i);
    return n < 0 ? text.length : n + 1;
  };
  const trimBack = (i: number) => {
    while (i > 0 && /\s/.test(text[i - 1])) i -= 1;
    return i;
  };
  const indentOf = (map: YAMLMap) => {
    const first = map.items[0];
    const at = isNode(first?.key) ? first.key.range?.[0] : undefined;
    return at === undefined ? 0 : at - lineStart(at);
  };
  /** The lines of `name: value`, indented; a flow list stays flow when the old one was. */
  const render = (name: string, value: unknown, indent: number, flow: boolean) => {
    const opts = { lineWidth: 0, flowCollectionPadding: false } as const;
    const body = flow && Array.isArray(value)
      ? `${name}: ${stringify(value, { ...opts, collectionStyle: "flow" }).trimEnd()}`
      : stringify({ [name]: value }, opts).trimEnd();
    return body.split("\n").map((line) => " ".repeat(indent) + line);
  };
  const join = (lines: string[]) => lines.join(eol) + eol;

  function edits(map: YAMLMap, at: YamlPatch): { list: Edit[]; survivors: number } {
    const list: Edit[] = [];
    const indent = indentOf(map);
    let survivors = map.items.length;
    const last = Math.max(0, ...map.items.map((p) => (isNode(p.value) ? p.value.range?.[1] : undefined) ?? (isNode(p.key) ? p.key.range?.[1] ?? 0 : 0)));
    const tail = map.items.length ? lineEnd(trimBack(last)) : text.length;
    const inserted: string[] = [];
    for (const [name, value] of Object.entries(at)) {
      if (value === undefined) continue;
      const pair = map.items.find((p) => isScalar(p.key) && p.key.value === name);
      if (!pair || !isNode(pair.key) || !pair.key.range) {
        if (value === null) continue;
        survivors += 1;
        const merged = plain(value) ? mergeJs(undefined, value) : value;
        if (!plain(merged) || Object.keys(merged).length) inserted.push(...render(name, merged, indent, false));
        else survivors -= 1;
        continue;
      }
      const keyAt = pair.key.range[0];
      const valueNode = isNode(pair.value) ? pair.value : null;
      // A block collection's range can end at the start of the next line: back up to its last content.
      let valueEnd = valueNode?.range?.[1] ?? pair.key.range[1];
      while (valueEnd > keyAt && /\s/.test(text[valueEnd - 1])) valueEnd -= 1;
      const whole = { start: lineStart(keyAt), end: lineEnd(valueEnd) };
      if (value === null) {
        list.push({ ...whole, text: "" });
        survivors -= 1;
      } else if (plain(value) && isMap(valueNode) && !valueNode.flow) {
        const inner = edits(valueNode, value as YamlPatch);
        if (inner.survivors === 0) {
          list.push({ ...whole, text: "" });
          survivors -= 1;
        } else list.push(...inner.list);
      } else if (Array.isArray(value) && isSeq(valueNode) && !valueNode.flow && valueNode.items.length && grows(valueNode.toJSON(), value)) {
        // A block list that only grows keeps its items, their comments and their style: the new ones are appended.
        const extra = value.slice((valueNode.toJSON() as unknown[]).length);
        const first = valueNode.items[0];
        const at = isNode(first) ? first.range?.[0] ?? 0 : 0;
        const dash = " ".repeat(/^\s*/.exec(text.slice(lineStart(at), at))![0].length);
        const insertAt = lineEnd(valueEnd);
        if (extra.length) {
          const pad = text[insertAt - 1] === "\n" ? "" : eol;
          list.push({ start: insertAt, end: insertAt, text: pad + join(extra.map((item) => dash + stringify([item], { lineWidth: 0 }).trimEnd())) });
        }
      } else if (options.keepItems && Array.isArray(value) && isSeq(valueNode) && !valueNode.flow && valueNode.items.every(isScalar) && shrinks(valueNode.toJSON(), value)) {
        let kept = 0;
        for (const item of valueNode.items) {
          if (!isScalar(item) || !item.range) continue;
          if (kept < value.length && item.toJSON() === value[kept]) {
            kept += 1;
            continue;
          }
          // From the line with the item's dash to its last line: a comment behind it goes with it.
          let start = lineStart(item.range[0]);
          while (start > 0 && !/^\s*-/.test(text.slice(start, item.range[0]))) start = lineStart(start - 1);
          let end = item.range[1];
          while (end > item.range[0] && /\s/.test(text[end - 1])) end -= 1;
          list.push({ start, end: lineEnd(end), text: "" });
        }
      } else {
        const next = plain(value) ? mergeJs(pair.value && isNode(pair.value) ? pair.value.toJSON() : undefined, value) : value;
        if (plain(next) && !Object.keys(next).length) {
          list.push({ ...whole, text: "" });
          survivors -= 1;
          continue;
        }
        const lines = render(name, next, indent, isNode(valueNode) && "flow" in valueNode && valueNode.flow === true);
        const trailing = text.slice(valueEnd, text.indexOf("\n", valueEnd) < 0 ? text.length : text.indexOf("\n", valueEnd)).replace(/\r$/, "");
        if (/^\s*#/.test(trailing)) lines[0] += trailing;
        list.push({ ...whole, text: join(lines) });
      }
    }
    if (inserted.length) {
      const pad = tail > 0 && !/\n$/.test(text.slice(0, tail)) ? eol : "";
      list.push({ start: tail, end: tail, text: pad + join(inserted) });
    }
    return { list, survivors };
  }

  const { list } = edits(doc.contents, patch);
  // Apply from the end so earlier offsets stay valid.
  return list.sort((a, b) => b.start - a.start || b.end - a.end).reduce((out, e) => out.slice(0, e.start) + e.text + out.slice(e.end), text);
}
