// One project's entry of content/tasks/settings.yaml, changed in place (RD-40): comments, the other entries and every
// line the change doesn't name stay. It needs no list of all projects; saveTaskSettings (settings-text.ts) saves them all, and also keeps them.

import { readFileSync, statSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { isMap, isSeq, parseDocument, stringify, type YAMLMap } from "yaml";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { patchYamlText } from "../../core-lib/src/yaml-patch.ts";
import { DEFAULT_SETTINGS, settingsPath, TaskSettingsConflictError, TaskSettingsInvalidError, TaskSettingsSchema } from "./settings.ts";

/** `null` removes the field; an absent one is kept. */
export interface TaskProjectPatch {
  name?: string;
  description?: string | null;
  color?: string | null;
  aliases?: string[];
}

const applied = (row: Record<string, unknown>, patch: TaskProjectPatch) =>
  Object.fromEntries(Object.entries({ ...row, ...patch }).filter(([, value]) => value !== null));

/** The file's text with the patch applied to this entry. */
function patched(text: string, item: YAMLMap, patch: TaskProjectPatch): string | undefined {
  const [start, end] = item.range!;
  if (item.flow) {
    const old = text.slice(start, end);
    if (old.includes("\n")) return undefined;
    const flow = stringify(applied(item.toJSON(), patch), { collectionStyle: "flow", lineWidth: 0, flowCollectionPadding: old[1] === " " });
    return text.slice(0, start) + flow.trimEnd() + text.slice(end);
  }
  const from = text.lastIndexOf("\n", start - 1) + 1;
  let to = end;
  while (to > start && /\s/.test(text[to - 1])) to -= 1;
  const newline = text.indexOf("\n", to);
  to = newline < 0 ? text.length : newline + 1;
  // "  - " before the first key: patch the entry as a mapping of its own, then put the dash back.
  const dash = text.slice(from, start);
  const lines = patchYamlText(" ".repeat(dash.length) + text.slice(start, to), { ...patch }).split("\n");
  if (dash.includes("-")) {
    const first = lines.findIndex((line) => /^\s*[^\s#]/.test(line));
    lines[first] = dash + lines[first].slice(dash.length);
  }
  return text.slice(0, from) + lines.join("\n") + text.slice(to);
}

const refusal = (message: string) => new TaskSettingsInvalidError([{ field: "settings.yaml", message }]);

/** The text of the file. Bytes that aren't UTF-8 would be lost on the way back, so such a file is not written. */
function utf8(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw refusal("content/tasks/settings.yaml isn't UTF-8 text. Save it as UTF-8, then change the project here.");
  }
}

/** Save one project of the settings. `ifMtime` is the file's, from loadTaskSettings. */
export function saveTaskProject(contentDir: string, key: string, patch: TaskProjectPatch, ifMtime: number): void {
  const file = settingsPath(contentDir);
  const raw = utf8(readFileSync(file));
  if (statSync(file).mtimeMs !== ifMtime) throw new TaskSettingsConflictError();
  const mark = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = raw.slice(mark.length);
  const doc = parseDocument(text);
  const list = doc.get("projects", true);
  const index = isSeq(list) ? list.items.findIndex((item) => isMap(item) && item.get("key") === key) : -1;
  if (!isSeq(list) || index < 0) throw new TaskSettingsConflictError();

  const expected = doc.toJS();
  expected.projects[index] = applied(expected.projects[index], patch);
  // Nothing is written unless the text says exactly what was asked, and nothing else changed.
  let next: string | undefined;
  let exact = false;
  try {
    next = patched(text, list.items[index] as YAMLMap, patch);
    const written = next === undefined ? undefined : parseDocument(next);
    exact = !!written && !written.errors.length && isDeepStrictEqual(written.toJS(), expected);
  } catch {
    // An anchor the change takes away while another value still refers to it, or a value that refers to one.
  }
  if (!exact) throw refusal("This entry can't be changed in place (another value may refer to it); edit content/tasks/settings.yaml by hand.");
  const valid = TaskSettingsSchema.safeParse({
    projects: expected.projects,
    statuses: expected.statuses ?? DEFAULT_SETTINGS.statuses,
    priorities: expected.priorities ?? DEFAULT_SETTINGS.priorities,
  });
  if (!valid.success) throw new TaskSettingsInvalidError(valid.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })));
  writeFileAtomic(file, mark + next);
}
