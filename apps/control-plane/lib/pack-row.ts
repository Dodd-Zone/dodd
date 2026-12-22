// What a pack's row and its panel say about its state, without files or React.
import type { PackStateRow } from "@/lib/pack-state";

type State = PackStateRow["state"];

/** The answer of the last switch, and the state it was made from. */
export interface Switched {
  from: State;
  to: State;
}

/** The state the row shows: the answer of the last switch while the server's state is still the one it was made from, else the server's own. */
export function shownState(serverState: State, switched: Switched | null | undefined): State {
  return switched && switched.from === serverState ? switched.to : serverState;
}

/** The owner turned it off, and nothing else keeps it from running. */
export const isPackOff = (row: Pick<PackStateRow, "state" | "reasons">): boolean => row.state === "disabled" && row.reasons.every((r) => r.code === "disabled");
