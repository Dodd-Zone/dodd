// The area of an activity event kind, as a short label, for Today's rows.

/** Area of an event kind, as a chip label. */
export function areaOf(kind: string): string {
  const a = kind.split(".")[0];
  return a === "jobs" ? "job" : a === "decision" ? "question" : a;
}
