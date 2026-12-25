// The Task settings form as text fields (components/page/use-draft.ts), and what a save of them sends (PUT /api/tasks/settings).
// A list is one field: its rows as JSON. A row that somebody removes stays in the text and says where its tasks go. So a status that is missing
// in the text was not removed here: somebody added it elsewhere, and it is shown and kept.
// Pinned by scripts/task-settings-form.selftest.ts.

import { CATEGORIES } from "@dodd/tasks/derive";
import { notKnown } from "@/components/page/away";
import { priorityWords } from "@/lib/pages/task-fields";
import { counted, inWords } from "@/lib/pages/words";
import { ApiError, type ApiIssue, type LoadedSettings, type SettingsRemap, type TaskMove, type TaskNotMoved, type TaskPriorityDef, type TaskSettings, type TaskStatusDef } from "@/lib/tasks-client";

export type ListName = "statuses" | "priorities";
export type Draft = Record<ListName | "defaultProject", string>;
/** What each field is called in the Save bar. */
export const NAMES: Record<keyof Draft, string> = { statuses: "statuses", priorities: "priorities", defaultProject: "default project" };
export const NOUN: Record<ListName, string> = { statuses: "status", priorities: "priority" };
/** What a task without a priority has. Its tasks can go there when a priority is removed. */
export const NO_PRIORITY = "No priority";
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
  /** It goes when this is saved, and its tasks go to the row with this key. "" is no priority. */
  to?: string;
  /** It goes when this is saved; no task uses it. */
  gone?: true;
}
/** The rows that were new and are saved by now: their key in the text, and their id. */
export type Made = Readonly<Record<string, string>>;

/** Only what was put there: an id may be called "constructor". */
export const own = <T,>(all: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(all, key) ? all[key] : undefined);
/** The number of tasks of each entry, or null while they can't be counted. */
export type Counts = Readonly<Record<string, number>> | null;
/** Nothing used it when it was removed, and now tasks do: it needs a replacement first. */
export const needsOne = (row: SettingRow, counts: Counts): boolean => Boolean(row.gone && counts && own(counts, row.key));

/** Rows as text, always with the same fields in the same order: so equal rows are equal texts. */
export const textOfRows = (rows: readonly SettingRow[]): string =>
  JSON.stringify(rows.map(({ key, id, label, category, board, tone, to, gone }) => ({ key, id, label, category, board: board === false ? false : undefined, tone: tone === "none" ? undefined : tone, to, gone })));
/** The text can come from the browser's storage. What isn't a row is left out, and then the stored one is shown. */
export function rowsOfText(text: string): SettingRow[] {
  try {
    const rows = JSON.parse(text) as SettingRow[];
    return Array.isArray(rows) ? rows.filter((row) => [row?.key, row?.id, row?.label].every((part) => typeof part === "string")) : [];
  } catch {
    return [];
  }
}
/** As it is kept beside the draft, and back. */
export function madeOf(text: string): Made {
  try {
    return Object.fromEntries(Object.entries(Object(JSON.parse(text)) as Made).filter(([, id]) => typeof id === "string"));
  } catch {
    return {};
  }
}
/** The name of a priority until somebody writes another one: "P1 (urgent)" as in the lists, also where the file says "p1 (urgent)". */
const shownName = (saved: TaskSettings, list: ListName, key: string) => {
  const stored = list === "priorities" ? saved.priorities.find((p) => p.id === key) : undefined;
  return stored && { stored: stored.label, shown: priorityWords(stored) };
};
export const nameOf = (saved: TaskSettings, list: ListName, { key, label }: Pick<SettingRow, "key" | "label">): string => {
  const name = shownName(saved, list, key);
  return name?.stored === label ? name.shown : label;
};
/** What was typed as its name. What it showed at first is the stored name again, so that nothing is unsaved. */
export const typedName = (saved: TaskSettings, list: ListName, key: string, typed: string): string => {
  const name = shownName(saved, list, key);
  return name?.shown === typed ? name.stored : typed;
};
/** An id as the lists show it, "P1"; one's own, such as "blocker", as the file has it. */
export const shownId = (list: ListName, id: string): string => (list === "priorities" && /^p\d+$/.test(id) ? id.toUpperCase() : id);

const storedRows = (settings: TaskSettings, list: ListName): SettingRow[] => settings[list].map((entry) => ({ ...entry, key: entry.id }));

/** Why a task kept what was removed, from the store's reason: without the system's code, and with what to do unless the reason says it. */
export const whyLeft = (reason: string, todo: string): string => `${reason.replace(/ \(E[A-Z]+\)/, "").replace(/\.$/, "")}.${/by hand/.test(reason) ? "" : ` ${todo}`}`;

/** After a save, when the tasks could not be listed: the settings are saved, and what became of the tasks nobody knows. */
export const unlistedWords = (reason: string): string => `Saved, but the tasks can't be listed now, so one may still have what you removed: ${whyLeft(reason, "Load this page again. It names what is left.")}`;

/** What "Move" did with the tasks that have an id which is not in the list, and whether it is all right. */
export function movedStrays({ movedBy, notMoved, unlisted }: { movedBy: readonly TaskMove[]; notMoved: readonly TaskNotMoved[]; unlisted?: string }, list: ListName, id: string, to: string): { ok: boolean; text: string } {
  const mine = (move: { kind: string; from: string }) => move.from === id && move.kind === NOUN[list];
  if (unlisted) return { ok: false, text: `It is not known whether every task moved. The tasks can't be listed now: ${whyLeft(unlisted, "Load this page again. It names what is left.")}` };
  const left = notMoved.filter((task) => task.moves.some(mine));
  if (left.length) return { ok: false, text: `${left.map((task) => task.id).join(", ")} could not be moved: ${whyLeft(left[0]!.reason, "Try again in a moment.")}` };
  return { ok: true, text: `${counted(movedBy.find(mine)?.count ?? 0, "task")} moved to ${to}` };
}

export const draftOf = (settings: TaskSettings): Draft => ({
  statuses: textOfRows(storedRows(settings, "statuses")),
  priorities: textOfRows(storedRows(settings, "priorities")),
  defaultProject: settings.defaultProject ?? "",
});

/** The rows of a text over what is stored now: a new one that was saved has its id, one that is gone is dropped, and one that somebody added elsewhere is there. */
export function rowsOver(settings: TaskSettings, list: ListName, text: string, made: Made = {}): SettingRow[] {
  const stored = storedRows(settings, list);
  const known = new Set(stored.map((row) => row.key));
  const now = (key: string) => own(made, key) ?? key;
  const rows = rowsOfText(text)
    .map((row) => ({ ...row, key: now(row.key), id: own(made, row.key) ?? row.id, ...(row.to === undefined ? {} : { to: now(row.to) }) }))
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

/** A name for a new row that no other row has, or had before it was saved, also not one of the other list: "+s1", "+p1". */
export function newKey(rows: readonly SettingRow[], made: Made, list: ListName): string {
  const mine = `+${list[0]}`;
  const used = [...rows.map((row) => row.key), ...Object.keys(made)].flatMap((key) => (key.startsWith(mine) && /^\d+$/.test(key.slice(2)) ? [Number(key.slice(2))] : []));
  return `${mine}${Math.max(0, ...used) + 1}`;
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

const LONGEST_NAME = 40;
const MOST: Record<ListName, number> = { statuses: 20, priorities: 10 };
/** What is wrong, by the key of the row; "" is wrong with the list as a whole. */
export function problemsIn(rows: readonly SettingRow[], list: ListName, counts: Counts = null): Record<string, string> {
  const wrong: Record<string, string> = {};
  const [ids, left] = [idsOf(rows, list), rows.filter(stays)];
  const seen = new Map<string, string>();
  for (const row of rows) {
    const id = ids[row.key]!;
    const other = seen.get(id);
    // One that is being removed may not be on the page any more.
    if (other !== undefined) wrong[stays(row) ? row.key : other] = `The id ${id} is used twice`;
    else seen.set(id, row.key);
    if (needsOne(row, counts)) wrong[row.key] = `Used by ${counted(counts![row.key]!, "task")} now: choose what takes its place`;
  }
  for (const { key, label, id } of left) {
    if (!label.trim()) wrong[key] = `A ${NOUN[list]} needs a name`;
    else if (label.trim().length > LONGEST_NAME) wrong[key] = `A name has up to ${LONGEST_NAME} characters`;
    else if (id && !FORM[list].test(id)) wrong[key] = `An id has up to ${LONGEST[list]} small letters, digits, - or _${list === "statuses" ? ", and starts with a letter" : ""}`;
  }
  if (left.length > MOST[list]) wrong[""] = `Up to ${MOST[list]} ${NAMES[list]}`;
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
        if (row.label.trim() !== was.label) words.push(row.label.trim() ? `${was.label} renamed to ${row.label.trim()}` : `${was.label} has no name`);
        else if (textOfRows([row]) !== textOfRows([was])) words.push(`${was.label} changed`);
      } else {
        const n = usage?.[list][row.key];
        const its = n === undefined ? "tasks" : n === 1 ? "task" : `${n} tasks`;
        const to = goesTo(row, rows);
        if (row.gone) words.push(`${was.label} removed${n ? `; its ${its} ${n === 1 ? "needs" : "need"} another ${NOUN[list]}` : ""}`);
        else if (to) words.push(`${was.label} removed; its ${its} ${n === 1 ? "moves" : "move"} to ${named(to, list)}`);
        else words.push(`${was.label} removed; its ${its} will have no ${NOUN[list]}`);
        moves ||= Boolean(!row.gone || n);
      }
    }
    const order = (all: readonly SettingRow[]) => all.filter((row) => stays(row) && stored.has(row.key)).map((row) => row.key).join();
    const left = new Set(rows.filter(stays).map((row) => row.key));
    if (order(rows) !== [...stored.keys()].filter((key) => left.has(key)).join()) words.push(`order of ${NAMES[list]}`);
  }
  if (draft.defaultProject !== (settings.defaultProject ?? "")) words.push("default project");
  return { words, moves };
}

/** What a save did with the tasks: "3 tasks moved to Waiting, 1 task has no priority now". */
export function movedWords(moves: readonly TaskMove[], settings: TaskSettings): string {
  const to = new Map<string, number>();
  for (const { kind, to: id, count } of moves) {
    const entry = kind === "project" ? undefined : settings[kind === "status" ? "statuses" : "priorities"].find((e) => e.id === id);
    const goal = id === null ? ` no ${kind} now` : entry?.label ?? id;
    to.set(goal, (to.get(goal) ?? 0) + count);
  }
  return [...to].map(([goal, n]) => (goal.startsWith(" ") ? `${counted(n, "task")} ${n === 1 ? "has" : "have"}${goal}` : `${counted(n, "task")} moved to ${goal}`)).join(", ");
}

/** Whether these are the settings that were sent, whatever else is stored beside them. */
export const same = (a: TaskSettings, b: TaskSettings): boolean => JSON.stringify(draftOf(a)) === JSON.stringify(draftOf(b));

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
  if (error instanceof TypeError) return notKnown("It isn't known whether it was restored.", "Then look again before you try once more.");
  if (error instanceof ApiError && error.status === 404) return "It is not in the trash any more. Somebody may have restored it already.";
  const why = (error instanceof Error && inWords(error.message)) || "the dashboard gave no reason";
  return `It was not restored: ${why.replace(/\.$/, "")}.`;
}
