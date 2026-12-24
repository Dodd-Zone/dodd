import type { StatusName } from "@dodd/ui";
import type { LessonState, ListedLesson } from "@/lib/pages/lessons";

/** How a lesson stands, as the list and the panel say it. */
export const STATE: Record<LessonState, { kind: StatusName; label: string }> = {
  waiting: { kind: "waiting", label: "Waiting for approval" },
  recurring: { kind: "late", label: "Recurring" },
  working: { kind: "done", label: "Working" },
  unused: { kind: "todo", label: "Never used" },
  unknown: { kind: "unknown", label: "Unknown" },
  inactive: { kind: "skipped", label: "Not in use" },
};
/** A value of a lesson's file as a label: "topic" is "Topic". */
export const labelOf = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** Of one lesson: "Waiting" is short enough for a row, and one that is not in use says why. */
export const statusOf = ({ state, status }: Pick<ListedLesson, "state" | "status">) =>
  state === "inactive" ? { ...STATE.inactive, label: labelOf(status) } : state === "waiting" ? { ...STATE.waiting, label: "Waiting" } : STATE[state];

/** How strongly a lesson is delivered, by its rung. */
export const RUNG: Record<number, string> = { 1: "No trigger", 2: "On prompt", 3: "Before tool", 4: "Always", 5: "Guard" };

/** What makes a lesson stronger with one press, by the rung it gets: what the button does, and what becomes of it then. `folders`: it is for some folders only. */
export const STRONGER: Record<number, { label: string; then: (folders: boolean) => string }> = {
  4: { label: "Give it to every session", then: (folders) => `Every session ${folders ? "in one of its folders" : "on this machine"} then gets it at its start.` },
  5: { label: "Ask before matching tool calls", then: () => "A tool call that matches it then waits until you allow it." },
};
