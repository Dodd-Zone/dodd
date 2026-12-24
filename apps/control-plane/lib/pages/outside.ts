// What the Jobs list and its panel read of the schedules that other tools keep. Only read, and it never throws: what can't be read is named with
// its tool. Pinned by scripts/jobs-outside-read.selftest.ts.

import { loadOutsideSchedules } from "@/lib/data/outside-schedules";
import { allUnread, groupLabel, outsideRows, toolOf, type OutsideRow, type OutsideRows } from "@/lib/outside-rows";
import { recordLoader } from "./record-view";

export async function readOutside(): Promise<OutsideRows> {
  try {
    return outsideRows(await loadOutsideSchedules());
  } catch (err) {
    // The reader names what fails by itself. For what it doesn't expect only the code is told: the words could hold a folder of this computer.
    const { code } = err as NodeJS.ErrnoException;
    return allUnread(`Its schedules can't be read${typeof code === "string" ? ` (${code})` : ""}.`);
  }
}

/** One schedule, for the panel: the same as its row. */
export const loadOutsideJob = recordLoader<OutsideRow>("This job", async (id) => {
  const { outside, unread } = await readOutside();
  const row = outside.find((r) => r.id === id);
  const why = unread.find((u) => u.tool === toolOf(id))?.reason;
  // Without its prompt the reason may be about this one.
  if (row) return { ...row, partial: why && row.firstLine === null ? [{ name: groupLabel(row.tool), reason: why }] : [] };
  if (why) throw new Error(`It is not known whether this one is still there. ${why}`);
  return null;
});
