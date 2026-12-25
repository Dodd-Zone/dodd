// The texts of a roadmap's files as one line of plain words. `plainWords` of @dodd/tasks is for excerpts: it leaves out the addresses of links and what looks
// like the start of a list or a heading, and it cuts. A note is often the only place of an address, and "> 5 retries" is no quote, so here only marks go
// that can be nothing else. Pinned by scripts/roadmap-page.selftest.ts.

/** An address or a file: `[type](event)` is no link. */
const TARGET = /^(?:https?:\/\/|mailto:|\/|\.{1,2}\/|#)|[^/]\/[^/]|\.[a-z]\w{0,4}(?:#[\w.-]*)?$/i;
const EDGE = String.raw`(?<=^|[\s("'“‘\[>–—:])`;
const END = String.raw`(?=$|[\s)"'”’\],;:!?–—]|\.(?:\s|$))`;
/**
 * A pair of the same mark around words, as in **this**: not in `a*b*c`, `5 * 3` or `__init__.py`. Two file patterns in one sentence, `*.ts and src/*`,
 * are no pair either: `opens` says what a mark can stand before, and none closes after a slash.
 */
const pair = (mark: string, not: string, opens: string) => new RegExp(String.raw`${EDGE}${mark}(?=${opens})([^${not}]*[^${not}\s/])${mark}${END}`, "gu");
const WORD = String.raw`[\p{L}\p{N}"'“‘(\[*_~\uE000]`;
const PAIRS = [pair(String.raw`\*`, "*", WORD), pair("_", "_", WORD), pair(String.raw`\*\*`, "*", String.raw`[^\s/]`), pair("~~", "~", String.raw`[^\s/]`)];

const link = (whole: string, label: string, target: string) => (!TARGET.test(target) ? whole : label === target ? target : `${label} (${target})`);

/** Without the marks of code, links and emphasis. What stands between backticks stays as it is. */
export function wordsOf(text: string): string {
  // Code is put aside between two characters that mean nothing, so that no mark in it counts.
  const code: string[] = [];
  const marked = text.replace(/\s+/g, " ").trim()
    .replace(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_, __, inner: string) => `\uE000${code.push(inner) - 1}\uE001`)
    .replace(/(?<!\w)!?\[([^\[\]]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)/g, link)
    .replace(/<(https?:\/\/[^\s<>]+)>/g, "$1");
  return PAIRS.reduce((words, mark) => words.replace(mark, "$1"), marked).replace(/\uE000(\d+)\uE001/g, (whole, n: string) => code[Number(n)] ?? whole);
}
