// A log as text, cut into the lines that a page shows. No React and no browser here.
import { visible } from '../text.ts';

export interface LogLine {
  /** The time at its beginning, to the letter and with the space after it. */
  time: string;
  text: string;
  /** It begins like an error: "ERROR …", "Error: …", "TypeError: …". */
  error: boolean;
}

/** What a terminal takes for colours, titles and movements of the cursor. */
const TERMINAL = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\^_])/g;
const TIME = /^\[?(?:\d{4}-\d\d-\d\d[T ])?\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?\]?\s+/;
const ERROR = /^(?:\[?(?:ERROR|FATAL)\b|(?:[A-Za-z.]*(?:Error|Exception)|error|fatal)(?: \[\w+\])?:)/;

const BREAK = /\r\n|\n|\r/;
/** How many lines end in a text. */
const breaksIn = (text: string): number => text.split(BREAK).length - 1;

/**
 * How many lines a later reading of the same log has lost at its beginning, because a host that sends only the end cuts them off. Less than 0:
 * it has got that many more. `null`: the two share nothing, so it is another log.
 */
export function linesGone(before: string, after: string): number | null {
  const found = after.indexOf(before);
  if (found >= 0) return 0 - breaksIn(after.slice(0, found));
  // The end may begin in the middle of a line, or even of a character: then its second line is looked for.
  for (const skip of [0, after.indexOf('\n') + 1]) {
    const rest = after.slice(skip);
    const first = rest.slice(0, rest.indexOf('\n') + 1) || rest;
    if (!first) continue;
    for (let at = before.indexOf(first); at >= 0; at = before.indexOf(first, at + 1)) {
      if (rest.startsWith(before.slice(at))) return breaksIn(before.slice(0, at)) - breaksIn(after.slice(0, skip));
    }
  }
  return null;
}

/** The lines of a log. A progress that a program wrote over itself is one line for each step. */
export function logLines(log: string): LogLine[] {
  const lines = log.split(BREAK);
  if (lines.at(-1) === '') lines.pop();
  return lines.map((line) => {
    const clean = line.replace(TERMINAL, '').replace(/[^\t]+/g, visible);
    const time = TIME.exec(clean)?.[0] ?? '';
    const text = clean.slice(time.length);
    return { time, text, error: ERROR.test(text) };
  });
}
