// A message as text, cut into prose and code, and the words that a search finds in it. No React and no browser here.

/** A run of text of one look. A piece never crosses the end of a line, except in prose. */
export interface Piece { kind: 'prose' | 'word' | 'code'; text: string; /** Of code: what stands beside its fence, such as a path. */ name?: string }

// The mark takes every "~" there is, and what follows is one part with its spaces: a long line is read once.
const FENCE = /^ {0,3}(`{3,}|~{3,}(?!~))([^\n`]*)$/;

/**
 * Cuts a message at its fences and at its `code words`. Nothing else of Markdown is read, and nothing becomes markup: what a session
 * wrote comes from outside. A fence without an end goes on to the end.
 */
export function piecesOf(message: string): Piece[] {
  const pieces: Piece[] = [];
  let prose: string[] = [];
  const endProse = () => {
    const text = prose.join('\n').replace(/^\n+|(?<!\n)\n+$/g, '');
    prose = [];
    // An odd part between two marks is a word of code; without a second mark it stays text.
    const parts = text.split(/`([^`\n]+)`/);
    parts.forEach((part, i) => { if (part) pieces.push({ kind: i % 2 ? 'word' : 'prose', text: part }); });
  };
  let fence: { mark: string; name: string; lines: string[] } | null = null;
  const endFence = () => { if (fence) pieces.push({ kind: 'code', text: fence.lines.join('\n'), name: fence.name }); fence = null; };
  for (const line of message.split(/\r\n|\n|\r/)) {
    const found = FENCE.exec(line);
    if (fence) {
      if (found && /^[ \t]*$/.test(found[2]) && found[1][0] === fence.mark[0] && found[1].length >= fence.mark.length) endFence();
      else fence.lines.push(line);
    } else if (found) {
      endProse();
      fence = { mark: found[1], name: found[2].trim(), lines: [] };
    } else prose.push(line);
  }
  endFence();
  endProse();
  return pieces;
}

/** Longer than this a list of hits helps nobody, and marking them would hold up the page. */
export const MOST_HITS = 1_000;

/** What finds a query: upper and lower case are the same, everything else is taken to the letter. `null` for less than two characters. */
export function finder(query: string): RegExp | null {
  const words = query.trim();
  return [...words].length < 2 ? null : new RegExp(words.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+'), 'giu');
}

/** A text cut at its hits: every second part is one. */
export function cutAt(text: string, find: RegExp | null): string[] {
  if (!find) return [text];
  const parts: string[] = [];
  let from = 0;
  for (const m of text.matchAll(find)) { parts.push(text.slice(from, m.index), m[0]); from = m.index + m[0].length; }
  parts.push(text.slice(from));
  return parts;
}

export const hitsIn = (text: string, find: RegExp | null): number => (cutAt(text, find).length - 1) / 2;
