// The tasks that were made from a note while it could not leave the inbox (triage-unfinished.json in the state folder), by the note: its id and
// the time it was captured. The entry goes where the note goes: a new name and the trash take it along, and in the archive the note itself names
// its tasks. So a second try makes no second task, and a later note of the same name has its own. Read and written under the lock of the tasks.

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { stateDirOf } from "./activity.ts";

type Unfinished = Record<string, string[]>;
const fileOf = (contentDir: string) => join(stateDirOf(contentDir), "triage-unfinished.json");

function read(contentDir: string): Unfinished {
  try {
    return JSON.parse(readFileSync(fileOf(contentDir), "utf8")) as Unfinished | null ?? {};
  } catch {
    return {};
  }
}

function write(contentDir: string, now: Unfinished): boolean {
  try {
    if (Object.keys(now).length) writeFileAtomic(fileOf(contentDir), JSON.stringify(now));
    else rmSync(fileOf(contentDir), { force: true });
    return true;
  } catch {
    return false;
  }
}

/** A note as the list knows it. `id` is "inbox/x.md", or ".trash/inbox/x.md" for one in the trash. */
export const noteKey = (id: string, fields: Record<string, unknown>): string => `${id}@${String(fields.captured ?? "")}`;

export const madeFrom = (contentDir: string, note: string): string[] => read(contentDir)[note] ?? [];

/** Whether it could be written. Without it the triage goes on, and only a second try would not know of the first one. */
export const rememberMade = (contentDir: string, note: string, tasks: string[]): boolean => write(contentDir, { ...read(contentDir), [note]: tasks });

/** The note is `to` now, or has left for the archive. What an earlier note called `to` had is not its own. */
export function noteMoved(contentDir: string, from: string, to?: string): void {
  const { [from]: made, ...rest } = read(contentDir);
  if (!made && !(to && to in rest)) return;
  if (to) delete rest[to];
  write(contentDir, made && to ? { ...rest, [to]: made } : rest);
}
