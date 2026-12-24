// The texts of a roadmap's files as one line of plain words. `plainWords` of @dodd/tasks is for excerpts: it leaves out the addresses of links and what looks
// like the start of a list or a heading, and it cuts. A note is often the only place of an address, and "> 5 retries" is no quote, so here only marks go
// that can be nothing else. Pinned by scripts/roadmap-page.selftest.ts.

/** An address or a file: `[type](event)` is no link. */
const TARGET = /^(?:https?:\/\/|mailto:|\/|\.{1,2}\/|#)|[^/]\/[^/]|\.md\b/i;
const EDGE = String.raw`(?<=^|[\s("'“‘\[>–—:])`;
const END = String.raw`(?=$|[\s)"'”’\],;:!?–—]|\.(?:\s|$))`;
/** A pair of the same mark around words, as in **this**: not in `a*b*c`, `5 * 3`, `**\/*.ts` or `__init__.py`. */
const pair = (mark: string, not: string) => new RegExp(String.raw`${EDGE}${mark}(?![\s${not}])([^${not}]*[^${not}\s])${mark}${END}`, "g");
const PAIRS = [pair(String.raw`\*`, "*"), pair("_", "_"), pair(String.raw`\*\*`, "*"), pair("~~", "~")];

const link = (whole: string, label: string, target: string) => (!TARGET.test(target) ? whole : label === target ? target : `${label} (${target})`);

/** Without the marks of code, links and emphasis. What stands between backticks stays as it is. */
export function wordsOf(text: string): string {
  const code: string[] = [];
  const marked = text.replace(/\s+/g, " ").trim()
    .replace(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (_, __, inner: string) => `${code.push(inner) - 1}`)
    .replace(/(?<!\w)!?\[([^\[\]]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)/g, link)
    .replace(/<(https?:\/\/[^\s<>]+)>/g, "$1");
  return PAIRS.reduce((words, mark) => words.replace(mark, "$1"), marked).replace(/(\d+)/g, (whole, n: string) => code[Number(n)] ?? whole);
}
