// The key and the colours that a new project is offered. The list's filters and groups are lib/pages/task-fields.ts. Pure: no fetch.

/** A key for a new project from its name: the initials of its words
 *  ("Customer support automation" -> "CSA"), or the first three letters of a
 *  one-word name ("Billing" -> "BIL"), made unique with a digit. */
export function suggestKey(name: string, taken: string[]): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  let base = words.length > 1 ? words.map((w) => w[0]).join("").slice(0, 6) : (words[0] ?? "").slice(0, 3);
  base = base.replace(/^[0-9]+/, "");
  if (base.length < 2) base = (base + "PRJ").slice(0, 3);
  const used = new Set(taken.map((k) => k.toUpperCase()));
  if (!used.has(base)) return base;
  for (let n = 2; n < 100; n++) if (!used.has(`${base}${n}`)) return `${base}${n}`;
  return base;
}

export const PROJECT_COLORS = ["#22d3ee", "#a78bfa", "#f472b6", "#fb923c", "#facc15", "#4ade80", "#60a5fa", "#f87171"];
