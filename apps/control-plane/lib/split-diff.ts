// Side-by-side rows for the technical workstation (frame 0100, "Split"): the same rows
// the unified diff shows, laid out as two columns. A context line sits on both sides;
// a run of removed lines is paired with the run of added lines that follows it, line
// for line, and the shorter side is left empty. Pure and client-safe; pinned by
// scripts/j-more.selftest.ts.

import type { DiffRow } from "@/lib/line-diff";

export interface SplitRow {
  left: DiffRow | null;
  right: DiffRow | null;
}

export function splitRows(rows: DiffRow[]): SplitRow[] {
  const out: SplitRow[] = [];
  for (let i = 0; i < rows.length; ) {
    const row = rows[i];
    if (row.kind === "context") {
      out.push({ left: row, right: row });
      i += 1;
      continue;
    }
    const dels: DiffRow[] = [];
    const adds: DiffRow[] = [];
    while (i < rows.length && rows[i].kind === "del") dels.push(rows[i++]);
    while (i < rows.length && rows[i].kind === "add") adds.push(rows[i++]);
    // A lone added run (no removal before it) or any other leftover kind still advances i above.
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) out.push({ left: dels[k] ?? null, right: adds[k] ?? null });
  }
  return out;
}
