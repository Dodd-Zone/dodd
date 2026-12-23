// The Task settings form as text fields (components/page/use-draft.ts), and what a save of them sends (PUT /api/tasks/settings).
// A list is one field: its rows as JSON. A row that somebody removes stays in the text and says where its tasks go. So a status that is missing
// in the text was not removed here: somebody added it elsewhere, and it is shown and kept.
// Pinned by scripts/task-settings-form.selftest.ts.

import { CATEGORIES } from "@dodd/tasks/derive";
import { ApiError, type ApiIssue, type LoadedSettings, type SettingsRemap, type TaskPriorityDef, type TaskSettings, type TaskStatusDef } from "@/lib/tasks-client";

export type ListName = "statuses" | "priorities";
export type Draft = Record<ListName | "defaultProject", string>;
/** What each field is called in the Save bar and in the question before leaving. */
export const NAMES: Record<keyof Draft, string> = { statuses: "statuses", priorities: "priorities", defaultProject: "default project" };
export const NOUN: Record<ListName, string> = { statuses: "status", priorities: "priority" };
/** What a category is called. */
export const CATEGORY: Record<TaskStatusDef["category"], string> = { open: "To do", active: "Running", waiting: "Waiting", blocked: "Blocked", closed: "Done" };

export interface SettingRow {
  /** The id of a saved one, else a name of its own that stays while its id is typed. */
  key: string;
  /** "" for a new one is an id made from its name. */
  id: string;
  label: string;
  category?: TaskStatusDef["category"];
  board?: boolean;
  tone?: TaskPriorityDef["tone"];
  /** It goes when this is saved, and its tasks go to the row with this key. */
  to?: string;
  /** It goes when this is saved; no task uses it. */
  gone?: true;
}
/** The rows that were new and are saved by now: their key in the text, and their id. */
export type Made = Readonly<Record<string, string>>;

/** Rows as text, always with the same fields in the same order: so equal rows are equal texts. */
export const textOfRows = (rows: readonly SettingRow[]): string =>
  JSON.stringify(rows.map(({ key, id, label, category, board, tone, to, gone }) => ({ key, id, label, category, board: board === false ? false : undefined, tone: tone === "none" ? undefined : tone, to, gone })));
export const rowsOfText = (text: string): SettingRow[] => JSON.parse(text) as SettingRow[];
const storedRows = (settings: TaskSettings, list: ListName): SettingRow[] => settings[list].map((entry) => ({ ...entry, key: entry.id }));

export const draftOf = (settings: TaskSettings): Draft => ({
  statuses: textOfRows(storedRows(settings, "statuses")),
  priorities: textOfRows(storedRows(settings, "priorities")),
  defaultProject: settings.defaultProject ?? "",
});

/** The rows of a text over what is stored now: a new one that was saved has its id, one that is gone is dropped, and one that somebody added elsewhere is there. */
export function rowsOver(settings: TaskSettings, list: ListName, text: string, made: Made = {}): SettingRow[] {
  const stored = storedRows(settings, list);
  const known = new Set(stored.map((row) => row.key));
  const now = (key: string) => made[key] ?? key;
  const rows = rowsOfText(text)
    .map((row) => ({ ...row, key: now(row.key), id: made[row.key] ?? row.id, ...(row.to === undefined ? {} : { to: now(row.to) }) }))
    .filter((row) => known.has(row.key) || (row.to === undefined && !row.gone));
  const mine = new Set(rows.map((row) => row.key));
  stored.forEach((row, i) => {
    if (mine.has(row.key)) return;
    const after = i ? rows.findIndex((r) => r.key === stored[i - 1]!.key) : -1;
    rows.splice(after + 1, 0, row);
  });
  return rows;
}

const isNew = (row: SettingRow, settings: TaskSettings, list: ListName) => !settings[list].some((entry) => entry.id === row.key);
const LONGEST: Record<ListName, number> = { statuses: 24, priorities: 16 };
const FORM: Record<ListName, RegExp> = { statuses: /^[a-z][a-z0-9_-]{0,23}$/, priorities: /^[a-z0-9][a-z0-9_-]{0,15}$/ };

/** The ids of the rows, by key. A new one without an id gets one from its name that no other has, also not one that is being removed. */
export function idsOf(rows: readonly SettingRow[], list: ListName): Record<string, string> {
  const ids = Object.fromEntries(rows.filter((row) => row.id).map((row) => [row.key, row.id]));
  for (const { key, id, label } of rows) {
    if (id) continue;
    const words = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(list === "statuses" ? /^[^a-z]+|-+$/g : /^-+|-+$/g, "").slice(0, LONGEST[list] - 3).replace(/-+$/, "") || NOUN[list];
    const taken = new Set(Object.values(ids));
    let free = words;
    for (let n = 2; taken.has(free); n++) free = `${words}-${n}`;
    ids[key] = free;
  }
  return ids;
}

/** A name for a new row that no other row has, or had before it was saved. */
export function newKey(rows: readonly SettingRow[], made: Made): string {
  const used = [...rows.map((row) => row.key), ...Object.keys(made)].flatMap((key) => (/^\+\d+$/.test(key) ? [Number(key.slice(1))] : []));
  return `+${Math.max(0, ...used) + 1}`;
}

const stays = (row: SettingRow) => row.to === undefined && !row.gone;
/** The row that takes the place of a removed one in the end: the one that was chosen may be removed, too. */
function goesTo(row: SettingRow, rows: readonly SettingRow[]): SettingRow | undefined {
  const seen = new Set<string>();
  let at: SettingRow | undefined = row;
  while (at?.to !== undefined && !seen.has(at.key)) {
    seen.add(at.key);
    const next: string = at.to;
    at = rows.find((r) => r.key === next);
  }
  return at && stays(at) ? at : undefined;
}

/** What is wrong, by the key of the row; "" is wrong with the list as a whole. */
export function problemsIn(rows: readonly SettingRow[], list: ListName): Record<string, string> {
  const wrong: Record<string, string> = {};
  const [ids, left] = [idsOf(rows, list), rows.filter(stays)];
  const seen = new Set<string>();
  for (const { key } of rows) {
    const id = ids[key]!;
    if (seen.has(id)) wrong[key] = `The id ${id} is used twice`;
    seen.add(id);
  }
  for (const { key, label, id } of left) {
    if (!label.trim()) wrong[key] = `A ${NOUN[list]} needs a name`;
    else if (id && !FORM[list].test(id)) wrong[key] = `An id has up to ${LONGEST[list]} small letters, digits, - or _${list === "statuses" ? ", and starts with a letter" : ""}`;
  }
  if (list === "statuses") {
    const none = (["open", "closed"] as const).find((category) => !left.some((row) => row.category === category));
    if (none) wrong[""] = `Keep one status of the kind “${CATEGORY[none]}”: ${none === "open" ? "new tasks start there" : "finished tasks go there"}`;
  }
  return wrong;
}

/** What a save of these fields sends. The projects stay as they are stored. */
export function saveOf(settings: TaskSettings, draft: Draft, made: Made = {}): { settings: TaskSettings; remap: SettingsRemap; made: Made; rows: Record<ListName, SettingRow[]> } {
  const remap: SettingsRemap = {};
  const added: Record<string, string> = {};
  const rows = { statuses: rowsOver(settings, "statuses", draft.statuses, made), priorities: rowsOver(settings, "priorities", draft.priorities, made) };
  const kept = (list: ListName) => {
    const ids = idsOf(rows[list], list);
    const going = rows[list].filter((row) => row.to !== undefined).map((row) => [row.key, ids[goesTo(row, rows[list])?.key ?? ""] ?? ""]);
    if (going.length) remap[list] = Object.fromEntries(going);
    return rows[list].filter(stays).map((row) => {
      if (isNew(row, settings, list)) added[row.key] = ids[row.key]!;
      return { ...row, id: ids[row.key]!, label: row.label.trim() };
    });
  };
  return {
    settings: {
      projects: settings.projects,
      ...(draft.defaultProject ? { defaultProject: draft.defaultProject } : {}),
      statuses: kept("statuses").map(({ id, label, category, board }) => ({ id, label, category: category ?? CATEGORIES[0], ...(board === false ? { board } : {}) })),
      priorities: kept("priorities").map(({ id, label, tone }) => ({ id, label, ...(tone && tone !== "none" ? { tone } : {}) })),
    },
    remap,
    made: added,
    rows,
  };
}

const named = (row: SettingRow, list: ListName) => row.label.trim() || `the new ${NOUN[list]}`;

/** What a save does, in a few words each: "Blocked removed; its 14 tasks move to Waiting". `moves` says that one of them changes tasks. `usage` is null while the tasks can't be counted. */
export function changesOf(settings: TaskSettings, draft: Draft, usage: Record<ListName, Record<string, number>> | null, made: Made = {}): { words: string[]; moves: boolean } {
  const words: string[] = [];
  let moves = false;
  for (const list of ["statuses", "priorities"] as const) {
    const rows = rowsOver(settings, list, draft[list], made);
    const stored = new Map(storedRows(settings, list).map((row) => [row.key, row]));
    for (const row of rows) {
      const was = stored.get(row.key);
      if (!was) words.push(`${named(row, list)} added`);
      else if (stays(row)) {
        if (row.label.trim() !== was.label) words.push(`${was.label} renamed to ${named(row, list)}`);
        else if (textOfRows([row]) !== textOfRows([was])) words.push(`${was.label} changed`);
      } else {
        const to = goesTo(row, rows);
        const n = usage?.[list][row.key];
        if (!to) words.push(`${was.label} removed`);
        else {
          moves = true;
          words.push(`${was.label} removed; its ${n === undefined ? "tasks move" : n === 1 ? "task moves" : `${n} tasks move`} to ${named(to, list)}`);
        }
      }
    }
    const order = (all: readonly SettingRow[]) => all.filter((row) => stays(row) && stored.has(row.key)).map((row) => row.key).join();
    const left = new Set(rows.filter(stays).map((row) => row.key));
    if (order(rows) !== [...stored.keys()].filter((key) => left.has(key)).join()) words.push(`order of ${NAMES[list]}`);
  }
  if (draft.defaultProject !== (settings.defaultProject ?? "")) words.push("default project");
  return { words, moves };
}

/** Why a save was refused, at the rows it names, and in words for the Save bar. `sent`: the lists as they went out. */
export function refusalOf(issues: readonly ApiIssue[], sent: { settings: TaskSettings; rows: Record<ListName, SettingRow[]> }): { at: Record<ListName, Record<string, string>>; words: string } {
  const at: Record<ListName, Record<string, string>> = { statuses: {}, priorities: {} };
  const rest: string[] = [];
  for (const { field, message } of issues) {
    const [list, index] = field.split(".") as [string, string | undefined];
    const text = `${message[0]!.toUpperCase()}${message.slice(1)}`;
    if (list !== "statuses" && list !== "priorities") rest.push(message);
    else at[list][index === undefined ? "" : (sent.rows[list].filter(stays)[Number(index)]?.key ?? "")] ??= text;
  }
  const lists = (["statuses", "priorities"] as const).filter((list) => Object.keys(at[list]).length);
  return { at, words: rest.join(". ") || `see the ${lists.map((list) => NAMES[list]).join(" and ")}` };
}

/** Whether the file still says what stood in the changed fields when somebody began to change them. */
export const untouched = (now: LoadedSettings, from: Partial<Draft>): boolean => Object.entries(from).every(([name, was]) => draftOf(now)[name as keyof Draft] === was);

/** settings.yaml itself can't be used: the built-in lists stand in its place, and nothing may be saved over it. */
export const unusable = (settings: LoadedSettings): string | null => (settings.error && settings.error !== settings.identityError ? settings.error : null);

/** Why a restore failed, for its row. */
export function whyNotRestored(error: unknown): string {
  if (error instanceof TypeError) return "The dashboard did not answer, so it is not known whether it was restored. Look again before you try once more.";
  if (error instanceof ApiError && error.status === 404) return "It is not in the trash any more. Somebody may have restored it already.";
  const why = (error instanceof Error && error.message) || "the dashboard gave no reason";
  return `It was not restored: ${why.replace(/\.$/, "")}.`;
}
