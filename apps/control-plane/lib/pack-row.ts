// What a row of Dodd status, "Pack state" shows (components/system/PackRow.tsx), without React so a self-test can
// check it: the state line, and which state the row shows while a switch's answer waits for the refreshed page.
import type { PackStateRow } from "@/lib/pack-state";

type State = PackStateRow["state"];

export const PACK_TONE = { active: "ok", disabled: undefined, incompatible: "danger", broken: "danger", legacy: "warn" } as const;
const WORD = { active: "Running", disabled: "Off", incompatible: "Not compatible with this core", broken: "Cannot run", legacy: "Held" } as const;

/** The state the row shows: the answer of the last switch ({from, to}) while the server's state is still the one
 *  it was made from, else the server's own. */
export function shownState(serverState: State, switched: { from: State; to: State } | null): State {
  return switched && switched.from === serverState ? switched.to : serverState;
}

/** The state line. The reasons are the server's, so they are shown only while the row still shows its state. */
export function packMeta(p: Pick<PackStateRow, "state" | "reasons" | "modules">, state: State = p.state): string {
  const parts: string[] = [WORD[state]];
  if (state === "disabled") parts.push("its settings, caches and history are kept");
  else if (state !== "active" && state === p.state && p.reasons.length) parts.push(p.reasons.map((r) => r.message).join("; "));
  if (p.modules.length) parts.push(`modules: ${p.modules.join(", ")}`);
  return parts.join(" · ");
}
