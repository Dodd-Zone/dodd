// A piece of a longer text for one line of a list: without markdown's marks, and cut at a word. Pure.

/** In one line, at most `max` characters with the "…" that says something is missing. */
export function cutAtWord(text: string, max: number): string {
  const whole = text.replace(/\s+/g, " ").trim();
  if (whole.length <= max) return whole;
  const room = whole.slice(0, max);
  const space = room.lastIndexOf(" ");
  // A long word at the end, such as an address, is cut inside: without it hardly anything would be left.
  return `${(space >= max / 2 ? room.slice(0, space) : room.slice(0, -1)).replace(LOOSE_END, "")}…`;
}
/** What must not stand before the "…": a comma, an open bracket, half of an emoji. */
const LOOSE_END = /(?:[\s,;:([–—-]|[\uD800-\uDBFF])+$/;

/** Stand for a piece of code while the marks around it go: what is in backticks is no markdown. */
const [CODE, END] = ["\uE000", "\uE001"];
const OPENS = `(^|[\\s([{"'“‘*_~${END}])`;
const CLOSES = `(?=$|[\\s)\\]}"'”’.,;:!?…–—*_~${CODE}]|\\p{Extended_Pictographic})`;
// Two marks around words, also over a line break but not over an empty line. A mark stands at the edge of a word: the stars of "src/**/*.ts", of
// "*.ts, *.js" and of "2 * 3" stay, and so does "__init__".
const STARS = new RegExp(`${OPENS}(\\*{1,3}|~~)(?!\\**[\\s.,;:/\\\\)\\]}])((?:.|\\n(?!\\s*\\n))*?[^\\s*~])\\2${CLOSES}`, "gmu");
const LINES = new RegExp(`${OPENS}(_{1,2})(?=\\S)([^_]*\\s[^_]*[^\\s_])\\2${CLOSES}`, "gmu");

const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;

const outsideCode = (text: string) => {
  let words = text
    .replace(IMAGE, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/^ {0,3}(?:#{1,6}|>|[-*+]) +(?:\[[ xX]\] +)?/gm, "");
  // One inside another: "**all of *it* **".
  for (let depth = 0; depth < 3; depth++) words = words.replace(STARS, "$1$3").replace(LINES, "$1$3");
  return words;
};

const wordsOf = (markdown: string): string => {
  const code: string[] = [];
  const text = markdown
    .replace(/[\uE000\uE001]/g, "")
    .replace(/^ {0,3}(?:```|~~~).*$/gm, " ")
    .replace(/`+[^`]*`+/g, (part) => `${CODE}${code.push(part.replace(/`/g, "")) - 1}${END}`);
  const words = outsideCode(text)
    .replace(/\uE000(\d+)\uE001/g, (_, n: string) => code[Number(n)]!)
    .replace(/\s+/g, " ")
    .trim();
  return words || (markdown.includes("![") ? "a picture" : "");
};

/** One line never needs more, and the work grows faster than the text. */
const MOST = 2000;

/** Markdown as plain words; what stands in backticks is kept as it is. A picture without a description is "a picture", where there is nothing
 *  else. Of a very long text only the beginning, with a "…". */
export const plainWords = (markdown: string): string => (markdown.length > MOST ? plainWordsOfCut(markdown.slice(0, MOST)) : wordsOf(markdown));

/** The same for a text whose end is missing without a sign, maybe in the middle of a word or of a mark. */
export function plainWordsOfCut(markdown: string): string {
  const text = markdown.slice(0, MOST);
  const space = text.search(/\s\S*$/);
  const words = wordsOf(space >= text.length / 2 ? text.slice(0, space) : text)
    .replace(/(^|\s)(?:\*\*|`+)(?=\S)/g, "$1")
    .replace(/!?\[([^\]]*)(?:\]\([^)]*)?$/, "$1")
    .replace(LOOSE_END, "");
  return `${words || (text.includes("![") ? "a picture" : "")}…`;
}
