import type { StatusName } from "@dodd/ui";
import type { LessonState } from "@/lib/pages/lessons";

/** How a lesson stands, as the list and the panel say it. */
export const STATE: Record<LessonState, { kind: StatusName; label: string }> = {
  waiting: { kind: "waiting", label: "Waiting for approval" },
  recurring: { kind: "late", label: "Recurring" },
  working: { kind: "done", label: "Working" },
  unused: { kind: "todo", label: "Never used" },
  unknown: { kind: "unknown", label: "Unknown" },
  inactive: { kind: "skipped", label: "Not in use" },
};
/** How strongly a lesson is delivered, by its rung. */
export const RUNG: Record<number, string> = { 1: "No trigger", 2: "On prompt", 3: "Before tool", 4: "Always", 5: "Guard" };
