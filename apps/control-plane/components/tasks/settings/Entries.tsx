"use client";

import Link from "next/link";
import { Checkbox, EditableCollection, Select, TextField, TextLink } from "@dodd/ui";
import { CATEGORIES } from "@dodd/tasks/derive";
import { priorityWords } from "@/lib/pages/task-fields";
import { counted } from "@/lib/pages/words";
import type { TaskPriorityDef, TaskSettings, TaskStatusDef } from "@/lib/tasks-client";
import { CATEGORY, idsOf, newKey, needsOne, NO_PRIORITY, NOUN, own, type Counts, type ListName, type Made, type SettingRow } from "./draft";

const KINDS = CATEGORIES.map((value) => ({ value, label: CATEGORY[value] }));
export const COLOURS = [{ value: "none", label: "No colour" }, { value: "danger", label: "Red" }, { value: "warn", label: "Amber" }, { value: "accent", label: "Green" }];
const TITLES: Record<ListName, string> = { statuses: "Statuses", priorities: "Priorities" };

interface Props {
  list: ListName;
  rows: SettingRow[];
  made: Made;
  saved: TaskSettings;
  counts: Counts;
  wrong: Record<string, string>;
  onChange: (rows: SettingRow[]) => void;
}

/** The statuses or the priorities: name, id, what it means, the order, and Remove with a replacement for one that tasks use. */
export function Entries({ list, rows, made, saved, counts, wrong, onChange }: Props) {
  const ids = idsOf(rows, list);
  const old = new Set(saved[list].map((entry) => entry.id));
  const shown = rows.filter((row) => !row.gone || needsOne(row, counts));
  const change = (key: string, patch: Partial<SettingRow>) => onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const remove = (key: string, to?: string) => onChange(old.has(key)
    ? rows.map((row) => (row.key !== key ? row : to === undefined ? { ...row, gone: true as const } : { ...row, to, gone: undefined }))
    // One that was never saved has no tasks. What was to go to it goes to the other one.
    : rows.filter((row) => row.key !== key).map((row) => (row.to === key ? { ...row, to } : row)));
  const move = (key: string, to: number) => {
    const others = shown.filter((row) => row.key !== key);
    others.splice(to, 0, shown.find((row) => row.key === key)!);
    onChange([...others, ...rows.filter((row) => !shown.includes(row))]);
  };

  const usedBy = (key: string) => {
    if (!old.has(key)) return undefined;
    const n = counts ? own(counts, key) : undefined;
    if (n === undefined) return "tasks that can't be counted now";
    return n ? counted(n, "task") : undefined;
  };
  // Tasks has no filter by priority.
  const tasksOf = (key: string) => (list === "statuses" && counts ? `/tasks?status=${encodeURIComponent(key)}` : undefined);
  const items = shown.map((row) => {
    const name = row.label.trim() || `the new ${NOUN[list]}`;
    const goes = row.to !== undefined || row.gone === true;
    const n = old.has(row.key) && counts ? own(counts, row.key) : undefined;
    const href = tasksOf(row.key);
    return {
      id: row.key,
      // "P1" as in the lists, until somebody writes another name: that stays as it is typed.
      name: list === "priorities" && saved.priorities.some((p) => p.id === row.key && p.label === row.label) ? priorityWords({ id: row.key, label: row.label }) : row.label,
      usedBy: usedBy(row.key),
      usedHref: href,
      replacement: row.gone ? null : row.to,
      error: own(wrong, row.key),
      fields: (
        <>
          <span data-part="id">
            {old.has(row.key) ? <code>{list === "priorities" ? row.key.toUpperCase() : row.key}</code> : <TextField mono aria-label={`Id of ${name}`} value={row.id} placeholder={ids[row.key]} maxLength={list === "statuses" ? 24 : 16} spellCheck={false} autoCapitalize="none" onChange={(e) => change(row.key, { id: e.target.value.trim().toLowerCase() })} />}
          </span>
          {list === "statuses" ? (
            <>
              <span data-part="kind"><Select aria-label={`Kind of ${name}`} options={KINDS} value={row.category ?? "open"} disabled={goes} onValueChange={(v) => change(row.key, { category: v as TaskStatusDef["category"] })} /></span>
              <Checkbox label="On the board" aria-label={`${name} on the board`} checked={row.board !== false} disabled={goes} onChange={(e) => change(row.key, { board: e.target.checked ? undefined : false })} />
            </>
          ) : (
            <span data-part="kind"><Select aria-label={`Colour of ${name}`} options={COLOURS} value={row.tone ?? "none"} disabled={goes} onValueChange={(v) => change(row.key, { tone: v === "none" ? undefined : v as TaskPriorityDef["tone"] })} /></span>
          )}
          {n === undefined ? null : <span data-part="count">{n && href ? <TextLink as={Link} href={href} label={counted(n, "task")} /> : counted(n, "task")}</span>}
        </>
      ),
    };
  });
  return (
    <>
      <EditableCollection
        label={TITLES[list]} noun={NOUN[list]} noReplacement={list === "priorities" ? NO_PRIORITY : undefined} hideLabel as={Link} items={items}
        onAdd={() => onChange([...rows, { key: newKey(rows, made, list), id: "", label: "", ...(list === "statuses" ? { category: "open" as const } : {}) }])}
        onRename={(key, label) => change(key, { label })} onMove={move} onRemove={remove} onRestore={(key) => change(key, { to: undefined, gone: undefined })}
      />
      {wrong[""] ? <p data-part="wrong" role="alert">{wrong[""]}</p> : null}
    </>
  );
}
