// The list of the knowledge updates, kept until a file it came from changes and at most ten minutes. Making it opens each record, its receipt
// and its source several times, about a second with some dozens of them, and Review and the shared counter ask for it at every visit.
// Only a whole list is kept: with a record or a source that couldn't be read it is made again, because a right to read can come back
// without a new date. Deciding on an update doesn't use this: the service reads everything again then.

import fs from "node:fs";
import path from "node:path";
import { SETTLED_MS, stampOf } from "@dodd/core-lib/file-memory";
import { MACHINE_FILE } from "@dodd/core-lib/project-identity";
import type { ProjectContextService } from "@dodd/project-context";

type Listed = ReturnType<ProjectContextService["listAllUpdates"]>;
const MAX_AGE_MS = 10 * 60_000;
const kept = new Map<string, { at: number; stamp: string; value: Listed }>();

const inFolder = (dir: string) => {
  try {
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
  } catch {
    return [];
  }
};

/** Everything that decides what the list says: the records with their receipts and notes, what names the projects and their sources, and
 *  the sources of `value`. */
function stampNow(root: string, value: Listed): { stamp: string; newest: number } {
  const updates = path.join(root, ".dodd", "knowledge-updates"), content = path.join(root, "content");
  const files = [
    updates, ...inFolder(updates), ...["project-context.yaml", "dodd.config.yaml", MACHINE_FILE].map((f) => path.join(root, f)),
    path.join(content, "tasks", "settings.yaml"), ...inFolder(path.join(content, "projects")).map((dir) => path.join(dir, "project.yaml")),
    ...new Set(value.updates.flatMap((u) => u.paths).map((f) => path.join(content, f))),
  ];
  let newest = 0;
  const lines = files.map((file) => {
    const now = stampOf(file);
    if (now) newest = Math.max(newest, now.changed);
    return `${file} ${now?.stamp ?? "-"}`;
  });
  return { stamp: lines.join("\n"), newest };
}

/** One whose file or project is gone is known for what it is: when either comes back, the stamp changes. Without `undecided`, one that
 *  can't be shown and can't be declined was decided before. */
const whole = (l: Listed) => !l.truncated && !l.skipped && !l.undecided && l.updates.every((u) => !u.declinable || u.declinable.file === "gone" || u.declinable.file === "project");

/** The kept list of this kind, or undefined. The caller gets its own copy. */
export function keptUpdates(root: string, kind: string): Listed | undefined {
  const hit = kept.get(`${kind} ${root}`), age = hit ? Date.now() - hit.at : -1;
  return hit && age >= 0 && age < MAX_AGE_MS && stampNow(root, hit.value).stamp === hit.stamp ? structuredClone(hit.value) : undefined;
}

/** `startedAt`: when reading it began. What changed since then, or just before it, may be missing in it, so it isn't kept. */
export function keepUpdates(root: string, kind: string, value: Listed, startedAt: number): Listed {
  const now = whole(value) ? stampNow(root, value) : undefined, key = `${kind} ${root}`;
  if (now && now.newest < startedAt - SETTLED_MS) kept.set(key, { at: startedAt, stamp: now.stamp, value: structuredClone(value) });
  else kept.delete(key);
  return value;
}
