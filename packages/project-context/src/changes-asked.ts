// What the owner asked to change in a proposal that waits (docs/project-context.md). It decides nothing. The notes are
// beside the proposal in a file of their own, one JSON line each: the last one counts, the others are its history. An
// older Dodd doesn't read that file. A line is added and none is changed, so two notes at the same moment are both kept,
// and each line is read by itself: one that was cut off or damaged hides no other.
import fs from "node:fs";
import { writeWhole } from "@dodd/core-lib/write-whole";

export interface ChangesAsked { note: string; at: string }
interface Line extends ChangesAsked { shown: string }

/** The largest file of notes: room for more than a hundred of the longest ones. */
export const NOTES_MAX_BYTES = 512 * 1024;

function* linesOf(bytes: Buffer): Generator<Line> {
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  for (let at = 0, end = 0; at < bytes.length; at = end + 1) {
    end = bytes.indexOf(0x0a, at);
    if (end < 0) end = bytes.length;
    try {
      const v = JSON.parse(utf8.decode(bytes.subarray(at, end))) as Partial<Line> | null;
      if (typeof v?.note === "string" && typeof v.at === "string" && typeof v.shown === "string") yield v as Line;
    } catch { /* cut off, or not text */ }
  }
}

/** The last note about the version with the digest `shown`, or undefined. */
export function lastNote(bytes: Buffer, shown: string): ChangesAsked | undefined {
  const last = [...linesOf(bytes)].at(-1);
  return last?.shown === shown ? { note: last.note, at: last.at } : undefined;
}

export function addNote(file: string, line: Line): void {
  const fd = fs.openSync(file, "a", 0o600);
  // The break before it ends a line that a crash cut off.
  try { writeWhole(fd, `\n${JSON.stringify(line)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
