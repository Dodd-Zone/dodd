// The form of a new project as texts, which is how it is kept in the browser, what of it is sent and where a refusal is shown. Pure.
// Pinned by scripts/project-add.selftest.ts.

import { PROJECT_COLORS, suggestKey } from "@/lib/tasks-view";

/** `null`: nobody has typed there yet, so what is suggested stands in the field; "" is emptied by hand. */
export const NEW_PROJECT = { name: null as string | null, key: null as string | null, description: "", dir: "" };
export type NewProject = typeof NEW_PROJECT;
export type FieldName = keyof NewProject;
export type Problems = Partial<Record<FieldName, string>>;

/** The key as it is typed: capitals and digits only. */
export const asKey = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** What stands in the fields. `given`: the name somebody already typed elsewhere. */
export function shownIn(form: NewProject, given: string, taken: readonly string[]) {
  const name = form.name ?? given;
  return { name, key: form.key ?? (name.trim() ? suggestKey(name, [...taken]) : ""), description: form.description, dir: form.dir };
}
type Shown = ReturnType<typeof shownIn>;

/** What is wrong with a key that is there. A missing one is said only when somebody sends the form. */
export function keyProblem(key: string, taken: readonly string[]): string | undefined {
  if (!key) return undefined;
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) return "Use 2 to 10 capital letters or digits, and begin with a letter.";
  return taken.includes(key) ? "Another project has this key." : undefined;
}

export function problemsIn({ name, key }: Shown, taken: readonly string[]): Problems {
  const wrongKey = key ? keyProblem(key, taken) : "Give the project a key.";
  return { ...(name.trim() ? {} : { name: "Give the project a name." }), ...(wrongKey ? { key: wrongKey } : {}) };
}

/** The body of POST /api/tasks/projects. The colour is the next one in the row; it can be changed in the project's settings. */
export const bodyOf = ({ name, key, description, dir }: Shown, taken: readonly string[]) => ({
  key, name: name.trim(), color: PROJECT_COLORS[taken.length % PROJECT_COLORS.length]!,
  ...(description.trim() ? { description: description.trim() } : {}),
  ...(dir.trim() ? { dir: dir.trim() } : {}),
});

/** What the server refused, by field; `rest` is about no field of the form. A name or key that is taken comes as a word about the whole list. */
export function refusedAt(issues: readonly { field: string; message: string }[]): { fields: Problems; rest: string[] } {
  const fields: Problems = {}, rest: string[] = [];
  for (const { field, message } of issues) {
    const twice = /^projects?$/.test(field) ? /\b(key|name)\b/.exec(message)?.[1] : undefined;
    if (twice === "key") fields.key ??= "Another project has this key.";
    else if (twice === "name") fields.name ??= "Another project has this name.";
    else if (Object.hasOwn(NEW_PROJECT, field)) fields[field as FieldName] ??= message;
    else rest.push(message.startsWith("Project manifest ") ? message : `${field}: ${message}`); // a broken project file names itself
  }
  return { fields, rest };
}
