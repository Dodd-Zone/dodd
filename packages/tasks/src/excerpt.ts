// A piece of a longer text for one line of a list: without markdown's marks, and cut at a word. Pure.

/** In one line, at most `max` characters with the "…" that says something is missing. */
export function cutAtWord(text: string, max: number): string {
  const whole = text.replace(/\s+/g, " ").trim();
  if (whole.length <= max) return whole;
  const room = whole.slice(0, max);
  const space = room.lastIndexOf(" ");
  // One word that is longer than all the room can only be cut inside.
  return `${(space > 0 ? room.slice(0, space) : room.slice(0, -1).replace(/[\uD800-\uDBFF]$/, "")).replace(/[\s,;:([–—-]+$/, "")}…`;
}

const OPENS = `(^|[\\s([{"'“‘*_~])`;
const CLOSES = `(?=$|[\\s)\\]}"'”’.,;:!?*_~])`;
// Two marks around words. A mark stands at the edge of a word: the stars of "src/**/*.ts" and of "2 * 3" stay, and so does "__init__".
const STARS = new RegExp(`${OPENS}(\\*{1,3}|~~)(?=[\\p{L}\\p{N}"'“‘([*_~])(.*?[^\\s*~])\\2${CLOSES}`, "gmu");
const LINES = new RegExp(`${OPENS}(_{1,2})(?=\\S)([^_]*\\s[^_]*[^\\s_])\\2${CLOSES}`, "gmu");

const outsideCode = (text: string) => {
  let words = text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/^ {0,3}(?:#{1,6}|>|[-*+]) +(?:\[[ xX]\] +)?/gm, "");
  // One inside another: "**all of *it* **".
  for (let depth = 0; depth < 3; depth++) words = words.replace(STARS, "$1$3").replace(LINES, "$1$3");
  return words;
};

/** Markdown as plain words; what stands in backticks is kept as it is. */
export const plainWords = (markdown: string): string =>
  markdown
    .replace(/^ {0,3}(?:```|~~~).*$/gm, " ")
    .split(/(`+[^`]*`+)/)
    .map((part, i) => (i % 2 ? part.replace(/`/g, "") : outsideCode(part)))
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/** The same for a text whose end is missing without a sign, maybe in the middle of a word or of a mark. */
export const plainWordsOfCut = (markdown: string): string =>
  `${plainWords(/\s/.test(markdown) ? markdown.replace(/\s*\S*$/, "") : markdown).replace(/(^|\s)(?:\*\*|`+)(?=\S)/g, "$1").replace(/!?\[([^\]]*)(?:\]\([^)]*)?$/, "$1").replace(/[\s,;:([–—-]+$/, "")}…`;
