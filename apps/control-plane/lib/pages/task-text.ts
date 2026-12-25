// The notes of a task as they are shown and edited, its checklist, and its smaller fields as one form of texts. Pure, for the server and
// the browser. Pinned by scripts/task-record.selftest.ts.

import type { Task, TaskPatch } from "@/lib/tasks-client";

/** The notes without the line breaks that the file has around them. */
export const notesOf = (body: string): string => body.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");

export interface ChecklistItem { text: string; done: boolean }
interface Item extends ChecklistItem { line: number }

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s/;

function itemsIn(lines: readonly string[]): Item[] {
  const items: Item[] = [];
  let fenced = false;
  lines.forEach((text, line) => {
    if (FENCE.test(text)) fenced = !fenced;
    const item = fenced ? null : /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(text);
    if (item) items.push({ line, done: item[1] !== " ", text: item[2]! });
  });
  return items;
}

/** The items that can be ticked, in the order of the notes. A line in a code block is none. */
export const checklistOf = (notes: string): ChecklistItem[] => itemsIn(notes.split("\n")).map(({ text, done }) => ({ text, done }));

/** A Markdown link to a web address, with brackets in its words, brackets in the address, and a title. */
const LINK = /(?<!!)\[((?:[^[\]]|\[[^[\]]*\](?!\())*)\]\(<?(https?:\/\/(?:[^\s()<>\uE000]|\((?:[^\s()<>\uE000]|\([^\s()<>\uE000]*\))*\))+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\)/gi;
const ADDRESS = /https?:\/\/(?:(?!\]\()[^\s<>"\uE000])+/gi;
const CODE = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;

/** Code says what it says: no sign in it is Markdown. A mark stands for each while the rest is read, and `back` puts them in again. */
function withoutCode(text: string) {
  const codes: string[] = [];
  const rest = text.replace(CODE, (_, _signs, code: string) => `\uE000${codes.push(code.replace(/^ (?=.*\S)(.*) $/, "$1")) - 1}\uE000`);
  return { rest, back: (words: string) => words.replace(/\uE000(\d+)\uE000/g, (_, n: string) => codes[Number(n)] ?? "") };
}
/** An address in a sentence, without the signs after it that belong to the sentence: a bracket only if none was opened in the address. */
function addressIn(found: string): string {
  const many = (sign: string) => found.split(sign).length;
  for (;;) {
    const last = found.at(-1)!;
    if (!(/[.,;:!?*_~'’”]/.test(last) || (last === ")" && many(")") > many("(")) || (last === "]" && many("]") > many("[")))) return found;
    found = found.slice(0, -1);
  }
}
const nameIn = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();
/** The names of the notes' lines "[name]: address", also in a quote. Without one, "[P1][API]" is no link. */
const namedLinks = (notes: string) => new Set([...notes.matchAll(/^[ >]*\[([^\]\n]+)\]:\s*\S/gm)].map((found) => nameIn(found[1]!)));
/** A picture, or a link that is no web address: only the notes show where it leads. */
function onlyInNotes(text: string, named: ReadonlySet<string>): boolean {
  const rest = withoutCode(text).rest.replace(LINK, " ");
  return /\]\(|\[\[/.test(rest) || (named.size > 0 && (rest.includes("][") || [...rest.matchAll(/\[([^\]]+)\]/g)].some((found) => named.has(nameIn(found[1]!)))));
}
const wordsOf = (rest: string) => rest.replace(LINK, "$1").replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1");

const PICTURE = /!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g;

/** The words of an item without its Markdown, for the name of its box. A picture is called by its own words, also one that is a link. */
export function plainOf(text: string): string {
  const { rest, back } = withoutCode(text);
  return back(wordsOf(rest.replace(PICTURE, (_, words: string) => words.trim() || "picture"))) || text;
}

/** The web addresses in an item. The name of a box can't hold a link, so they stand under it. */
export function linksIn(text: string): { label: string; href: string }[] {
  const { rest, back } = withoutCode(text);
  return [
    ...[...rest.matchAll(LINK)].map(([, label, href]) => ({ label: back(wordsOf(label!.trim())) || href!, href: href!.replace(/\\([()])/g, "$1") })),
    ...[...rest.replace(LINK, " ").matchAll(ADDRESS)].map(([found]) => addressIn(found)).filter((href) => /^https?:\/\/[^/]/i.test(href)).map((href) => ({ label: href.replace(/^https?:\/\//i, ""), href })),
  ];
}

/** The notes with the item at `index` ticked, or not. Null where another item, or none, stands there by now. */
export function tick(notes: string, index: number, { text, done }: ChecklistItem): string | null {
  const lines = notes.split("\n");
  const item = itemsIn(lines)[index];
  if (!item || item.text !== text || item.done !== done) return null;
  lines[item.line] = lines[item.line]!.replace(/\[[ xX]\]/, done ? "[ ]" : "[x]");
  return lines.join("\n");
}

/**
 * The notes without their checklist, which has a section of its own. They keep it where the list alone would say less: items under more
 * than one heading, with text of their own between or below them, or with a picture or a link that is no web address.
 */
export function withoutChecklist(notes: string): string {
  const lines = notes.split("\n");
  const items = itemsIn(lines), at = items.map((item) => item.line);
  const named = namedLinks(notes);
  if (!at.length || items.some((item) => onlyInNotes(item.text, named))) return notes;
  const first = at[0]!, last = at.at(-1)!;
  const whole = lines.slice(first, last + 1).every((text, i) => !text.trim() || at.includes(first + i)) && !/^\s+\S/.test(lines[last + 1] ?? "");
  if (!whole) return notes;
  const before = notesOf(lines.slice(0, first).join("\n")).split("\n"), after = notesOf(lines.slice(last + 1).join("\n"));
  // A heading with nothing left under it goes with its list.
  if (HEADING.test(before.at(-1)!) && (!after || HEADING.test(after))) before.pop();
  return notesOf(`${before.join("\n").trimEnd()}\n\n${after}`);
}

/** The smaller fields that the form shows as text, each with what it is called inside a sentence. A list has one entry in a line, the
 *  labels stand between commas. */
export const DETAILS = {
  labels: "label list", scheduled: "day it is planned for", estimate: "estimate", waiting_on: "reason for waiting", jira: "Jira key",
  repo: "repository", branch: "branch", worktree: "worktree", pr: "pull request", links: "list of links", refs: "list of files and folders",
} as const;
export type Detail = keyof typeof DETAILS;
export type TaskForm = Record<Detail | "notes", string>;

const several = (name: string): string | null => (name === "labels" ? ", " : name === "links" || name === "refs" ? "\n" : null);

export function formOf(task: Pick<Task, "body" | Detail>): TaskForm {
  const details = (Object.keys(DETAILS) as Detail[]).map((name) => {
    const value = task[name];
    return [name, Array.isArray(value) ? value.join(several(name)!) : value ?? ""];
  });
  return { notes: notesOf(task.body), ...Object.fromEntries(details) } as TaskForm;
}

/** What the store gets for the fields of the form that were changed. An empty one is taken off the task. */
export function patchOf(changed: Partial<TaskForm>): TaskPatch {
  const patch = Object.entries(changed).map(([name, text]) => {
    if (name === "notes") return ["body", text];
    const entries = several(name) ? text.split(name === "labels" ? "," : "\n").map((one) => one.trim()).filter(Boolean) : null;
    return [name, entries ? (entries.length ? [...new Set(entries)] : null) : text.trim() || null];
  });
  return Object.fromEntries(patch) as TaskPatch;
}
