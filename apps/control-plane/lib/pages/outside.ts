// What the Jobs list and its panel read of the schedules that other tools keep. Only read, and it never throws: what can't be read is named with
// its tool. Pinned by scripts/jobs-outside-read.selftest.ts.

import { loadOutsideSchedules } from "@/lib/data/outside-schedules";
import { makeLogger } from "@/lib/logger";
import { allUnread, groupLabel, mayBeMore, outsideRows, toolOf, type OutsideRow, type OutsideRows } from "@/lib/outside-rows";
import { recordLoader } from "./record-view";

/** `closed`: why the three tools are not looked at in this workspace. */
export async function readOutside(): Promise<OutsideRows & { closed?: string }> {
  try {
    const all = await loadOutsideSchedules();
    return { ...outsideRows(all), closed: all.tools.find((t) => t.state === "none" && t.reason)?.reason ?? undefined };
  } catch (err) {
    // The reader names what fails by itself. Of what it doesn't expect only the code is kept, for the log: the words could hold a folder of this computer.
    makeLogger("jobs").error("outside schedules not read", { code: (err as NodeJS.ErrnoException)?.code ?? "none" });
    return allUnread("Its schedules can't be read.");
  }
}

/** One schedule, for the panel: the same as its row. */
export const loadOutsideJob = recordLoader<OutsideRow>("This job", async (id) => {
  const { outside, unread, closed } = await readOutside();
  const row = outside.find((r) => r.id === id);
  const short = unread.find((u) => u.tool === toolOf(id));
  const why = short?.reason;
  // Without its prompt the reason may be about this one.
  if (row) return { ...row, partial: why && row.firstLine === null ? [{ name: groupLabel(row.tool), reason: why }] : [] };
  if (closed) throw new Error(`It is not known whether this one is there. ${closed}`);
  if (mayBeMore(short)) throw new Error(`It is not known whether this one is still there. ${why}`);
  return null;
});
