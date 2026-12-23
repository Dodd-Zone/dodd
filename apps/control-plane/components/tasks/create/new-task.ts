// The form of a new task as texts, which is how it is kept in the browser, and what of it is sent. Pure.
// Pinned by scripts/task-create.selftest.ts.

/** A list has one entry in a line. `null`: nobody has chosen yet, so the usual one is shown; "" is none, and chosen. */
export const NEW_TASK = {
  title: "", notes: "", project: null as string | null, status: null as string | null, priority: "", due: "", labels: "", mission: null as string | null, step: null as string | null, refs: "",
};
export type NewTask = typeof NEW_TASK;
export type FieldName = keyof NewTask;

export const listOf = (text: string): string[] => text.split("\n").filter(Boolean);

/** The body of POST /api/tasks. */
export function fieldsOf(form: NewTask, usual: { project: string; status: string }): Record<string, unknown> {
  const labels = listOf(form.labels), refs = listOf(form.refs), project = form.project ?? usual.project;
  return {
    title: form.title.trim(), status: form.status ?? usual.status, owner: "me",
    ...(project ? { project } : {}),
    ...(form.priority ? { priority: form.priority } : {}),
    ...(form.due ? { due: form.due } : {}),
    ...(labels.length ? { labels } : {}),
    ...(form.mission ? { links: [`[[missions/${form.mission}]]`] } : {}),
    ...(refs.length ? { refs } : {}),
    ...(form.notes.trim() ? { body: form.notes } : {}),
    ...(form.step ? { step: form.step } : {}),
  };
}

const AT: Record<string, FieldName> = { links: "mission", body: "notes" };

/** What the server refused, by field; `rest` is about no field of the form. */
export function problemsOf(issues: readonly { field: string; message: string }[]): { fields: Partial<Record<FieldName, string>>; rest: string[] } {
  const fields: Partial<Record<FieldName, string>> = {}, rest: string[] = [];
  for (const { field, message } of issues) {
    const first = field.split(".")[0]!, name = AT[first] ?? first;
    if (name in NEW_TASK) fields[name as FieldName] ??= message;
    else rest.push(field ? `${field}: ${message}` : message);
  }
  return { fields, rest };
}
