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

/** The lines of a log. A progress that a program wrote over itself is one line for each step. */
export function logLines(log: string): LogLine[] {
  const lines = log.split(/\r\n|\n|\r/);
  if (lines.at(-1) === '') lines.pop();
  return lines.map((line) => {
    const clean = line.replace(TERMINAL, '').replace(/[^\t]+/g, visible);
    const time = TIME.exec(clean)?.[0] ?? '';
    const text = clean.slice(time.length);
    return { time, text, error: ERROR.test(text) };
  });
}
