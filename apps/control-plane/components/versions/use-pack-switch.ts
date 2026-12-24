"use client";

// Turning a pack on or off. Off keeps the pack's settings, caches and history; on loads them again. The row shows the answer at once and
// holds it until the page was read after it (lib/pack-row.ts). The message says what changed at once, and what waits for the next start.
// An answer that got lost, or that says that something broke on the way, leaves open whether the pack was switched: the page is read again.

import { useRouter } from "next/navigation";
import { useState } from "react";
import { shownState, stillSo, type Switched } from "@/lib/pack-row";
import type { VersionRow } from "@/lib/version-rows";
import { refreshWhenBack } from "@/components/page/use-refresh";

interface Answer {
  error?: string;
  services?: { id: string; outcome: string }[];
  skippedFires?: string[];
  restartNote?: string;
}
export interface SwitchPress {
  busy?: boolean;
  switched?: Switched;
  /** What came of the last press. */
  message?: string;
  /** It did not work, or nobody knows. */
  failed?: "Not changed" | "Not known";
}

/** A row as it stands after the last press of its switch, until the page was read again, and what is still to be said of that press. */
export function afterSwitch(row: VersionRow, readAt: string, press: SwitchPress | undefined): { row: VersionRow; said?: string } {
  if (!row.switch || !press) return { row };
  const read = row.switch.state;
  const state = shownState(read, readAt, press.switched);
  const said = press.failed || !press.switched || stillSo(read, readAt, press.switched) ? press.message : undefined;
  if (state === read) return { row, said };
  return { row: { ...row, switch: { state, blocked: null }, state: state === "disabled" ? { kind: "off", label: "Off" } : { kind: "done", label: "Turned on" }, reasons: [] }, said };
}

function inWords(on: boolean, { services = [], skippedFires, restartNote }: Answer): string {
  const moved = services.filter((s) => s.outcome === "restarted").map((s) => s.id);
  return [
    on ? "Turned on." : "Turned off; its settings and history are kept.",
    moved.length ? `${on ? "Started" : "Stopped"} ${moved.join(", ")}.` : "",
    skippedFires?.length ? `Missed runs not caught up: ${skippedFires.join(", ")}.` : "",
    restartNote ?? "",
  ].filter(Boolean).join(" ");
}

export function usePackSwitch() {
  const router = useRouter();
  const [presses, setPresses] = useState<Record<string, SwitchPress>>({});
  const press = async (row: VersionRow, on: boolean) => {
    if (!row.switch || presses[row.id]?.busy) return;
    const say = (now: SwitchPress) => setPresses((all) => ({ ...all, [row.id]: now }));
    const switched = presses[row.id]?.switched;
    say({ switched, busy: true });
    const lost = async (why: string) => {
      // Reading the page again while the dashboard is away would leave the page for the browser's own error.
      const there = await fetch("/api/health?scope=web", { cache: "no-store" }).then((r) => r.ok, () => false);
      say({ switched, failed: "Not known", message: `${why} It is not known if the pack was turned ${on ? "on" : "off"}. ${there ? "The switch shows what was read after that." : "Reload the page when the dashboard runs again."}` });
      if (there) router.refresh();
    };
    try {
      const r = await fetch(`/api/packs/${encodeURIComponent(row.id)}/enabled`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: on }) });
      const answer = (await r.json().catch(() => null)) as Answer | null;
      if (r.status >= 500 || (r.ok && !answer)) return await lost(answer?.error ?? "The answer of the dashboard could not be read.");
      if (!r.ok) return say({ switched, failed: "Not changed", message: answer?.error || `The pack could not be switched: the dashboard answered with an error (${r.status}).` });
      // By the clock of the server, as the time of a read is.
      const at = Date.parse(r.headers.get("date") ?? "") || Date.now();
      say({ switched: { to: on ? "active" : "disabled", at }, message: inWords(on, answer!) });
      void refreshWhenBack(router);
    } catch {
      await lost("The answer of the dashboard got lost.");
    }
  };
  return { presses, press };
}
