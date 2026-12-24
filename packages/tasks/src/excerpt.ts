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
const WORD = "\\p{L}\\p{N}";
const INSIDE = "(?:.|\\n(?!\\s*\\n))*?";
// What must not follow a mark that opens: then it is a star of "src/**/*.ts", of "*.ts, *.js" or of "2 * 3".
const NO_START = "(?!\\**[\\s.,;:/\\\\)\\]}])";
// Two marks around words, also over a line break but not over an empty line. A mark stands at the edge of a word, so "x**2 + y**2" and "__init__"
// stay. Bold can begin with a dot or a slash (".env", "/api") where no star is inside and a word ends it, unlike "**/a.ts, **/b.ts".
const BOLD = [
  new RegExp(`(^|[^${WORD}])(\\*{3})${NO_START}([^*]*[^\\s*~])\\2(?![${WORD}])`, "gmu"),
  new RegExp(`(^|[^${WORD}])(\\*\\*|~~)${NO_START}(${INSIDE}[^\\s*~])\\2(?![${WORD}])`, "gmu"),
  new RegExp(`(^|[^${WORD}])(\\*\\*)(?=[./]\\S)([^*\\n]*[${WORD}])\\2(?![${WORD}/])`, "gmu"),
];
/** Never one half of two stars, and not after a comma or a slash: "*_test.go,*_spec.rb". */
const STAR = new RegExp(`(^|[\\s([{"'“‘_~–—→←↔⇒${END}])(\\*)(?!\\*)${NO_START}(${INSIDE}[^\\s*~,/])\\*(?!\\*)(?=$|[\\s)\\]}"'”’.,;:!?…–—→←↔⇒_~${CODE}]|\\p{Extended_Pictographic})`, "gmu");
const LINES = new RegExp(`${OPENS}(_{1,2})(?=\\S)([^_]*\\s[^_]*[^\\s_])\\2${CLOSES}`, "gmu");

const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;

const outsideCode = (text: string) => {
  let words = text
    .replace(IMAGE, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/^ {0,3}(?:#{1,6}|>|[-*+]) +(?:\[[ xX]\] +)?/gm, "");
  // One inside another: "**all of *it* **".
  for (let depth = 0; depth < 3; depth++) words = [...BOLD, STAR, LINES].reduce((left, marks) => left.replace(marks, "$1$3"), words);
  return words;
};

const wordsOf = (markdown: string): string => {
  const code: string[] = [];
  const text = markdown
    .replace(/[\uE000\uE001]/g, "")
    .replace(/\r\n?/g, "\n")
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
