// What the owner asked to change in a proposal that waits (docs/project-context.md). It decides nothing. The notes are
// beside the proposal in a file of their own, one JSON line each: the last one counts, the others are its history. An
// older Dodd doesn't read that file. A line is added in one write and none is changed, so two notes at the same moment
// are both kept, and a line that was cut off by a crash hides no other.
import fs from "node:fs";

export interface ChangesAsked { note: string; at: string }
interface Line extends ChangesAsked { shown: string }

/** The largest file of notes: room for more than a hundred of the longest ones. */
export const NOTES_MAX_BYTES = 512 * 1024;

const parse = (text: string): Line[] => text.split("\n").flatMap((line) => {
  try {
    const v = JSON.parse(line) as Partial<Line> | null;
    return typeof v?.note === "string" && typeof v.at === "string" && typeof v.shown === "string" ? [v as Line] : [];
  } catch { return []; }
});

/** The last note about the version with the digest `shown`, or undefined. */
export function lastNote(text: string, shown: string): ChangesAsked | undefined {
  const last = parse(text).at(-1);
  return last?.shown === shown ? { note: last.note, at: last.at } : undefined;
}

export function addNote(file: string, line: Line): void {
  const fd = fs.openSync(file, "a", 0o600);
  // The break before it ends a line that a crash cut off.
  try { fs.writeSync(fd, `\n${JSON.stringify(line)}\n`, null, "utf8"); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
