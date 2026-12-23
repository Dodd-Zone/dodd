// What a pack's row and its panel say about its state, without files or React.
import type { PackStateRow } from "@/lib/pack-state";

type State = PackStateRow["state"];

/** The answer of the last switch, and when it came, by the server's clock. */
export interface Switched {
  to: State;
  at: number;
}
const older = (readAt: string, switched: Switched) => Date.parse(readAt) <= switched.at;

/** The state the row shows: the answer of the last switch until the page was read after it, and from then on what was read. */
export const shownState = (read: State, readAt: string, switched: Switched | null | undefined): State => (switched && older(readAt, switched) ? switched.to : read);

/** Whether what was said after the switch is still so: another window may have turned the pack back since. */
export const stillSo = (read: State, readAt: string, switched: Switched): boolean => older(readAt, switched) || (read === "disabled") === (switched.to === "disabled");

/** The owner turned it off, and nothing else keeps it from running. */
export const isPackOff = (row: Pick<PackStateRow, "state" | "reasons">): boolean => row.state === "disabled" && row.reasons.every((r) => r.code === "disabled");
