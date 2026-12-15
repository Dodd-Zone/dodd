"use client";

// One row of Dodd status's Versions table (components/system/DoddStatus.tsx): the checkout, its
// versions, its state and, for a contract pack, Turn off / Turn on. After a switch the row shows the
// state the switch's answer reports at once, and holds it until the refreshed page carries the new
// state (the page re-reads the install check too, which can take seconds); without that it kept
// saying "Running" beside "Turned off" until the refresh landed (lib/pack-row.ts, shownState).

import { useEffect, useState } from "react";
import { Mono } from "@/components/primitives/text";
import { SeverityChip, type Severity } from "@/components/ui/Chips";
import { PackSwitch } from "@/components/system/PackSwitch";
import { shownState } from "@/lib/pack-row";
import { CHECK_FAILED, NOT_CHECKED, type NewestState } from "@/lib/version-rows";
import type { PackStateRow } from "@/lib/pack-state";

type State = PackStateRow["state"];

export interface VersionRowData {
  key: string;
  name: string;
  /** One line under the name: why the state is what it is. */
  note: string | null;
  installed: string | null;
  /** What the last successful release check found; never the installed version. */
  newest: string | null;
  newestState: NewestState;
  /** The checkout folder, shown under a pack's id (two checkouts can sit on the same branch name). */
  checkout: string | null;
  state: { label: string; severity: Severity };
  onTag: string;
  pack: PackStateRow | null;
}

const OFF_NOTE = "Turned off on this machine; keeps its settings, caches and history";

export function VersionRow({ row: r }: { row: VersionRowData }) {
  // The answer of the last switch, valid until the server's state moves off the one it was made from.
  const [switched, setSwitched] = useState<{ from: State; to: State } | null>(null);
  const server = r.pack?.state ?? null;
  useEffect(() => setSwitched(null), [server]); // the page caught up: the server's state rules again
  const shown = r.pack ? shownState(r.pack.state, switched) : null;
  const moved = r.pack !== null && shown !== r.pack.state;
  const state = moved ? (shown === "active" ? { label: "Running", severity: "success" as Severity } : { label: "Off", severity: "notice" as Severity }) : r.state;
  const note = moved ? (shown === "disabled" ? OFF_NOTE : null) : r.note;
  return (
    <tr data-severity={state.severity}>
      <td className="ds-name">
        <b>{r.name}</b>
        {r.checkout ? <small>Checkout <Mono>{r.checkout}</Mono></small> : null}
        {note ? <small>{note}</small> : null}
      </td>
      <td><Mono>{r.installed ?? "none"}</Mono></td>
      <td>
        {r.newestState === "known" || r.newestState === "none" ? <Mono>{r.newest ?? "—"}</Mono> : <span className="ds-unchecked">{r.newestState === "failed" ? CHECK_FAILED : NOT_CHECKED}</span>}
      </td>
      <td><SeverityChip severity={state.severity} label={state.label} /></td>
      <td className="ds-col-tag"><Mono>{r.onTag}</Mono></td>
      <td className="ds-col-act">
        {r.pack?.switchable ? (
          <PackSwitch
            id={r.pack.id}
            label={r.name}
            on={shown === "active"}
            blocked={switched ? null : r.pack.switchBlocked}
            onSwitched={(enabled) => setSwitched({ from: r.pack!.state, to: enabled ? "active" : "disabled" })}
          />
        ) : null}
      </td>
    </tr>
  );
}
