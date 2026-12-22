"use client";

// Turning a pack on or off. Off keeps the pack's settings, caches and history; on loads them again. The row shows the answer at once and
// holds it until the page that is read again says the same (lib/pack-row.ts, shownState). The message says what changed at once, and
// what waits for the next start.

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Switched } from "@/lib/pack-row";
import type { VersionRow } from "@/lib/version-rows";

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
  failed?: boolean;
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
    const from = row.switch.state;
    const held = presses[row.id]?.switched;
    say({ switched: held, busy: true });
    try {
      const r = await fetch(`/api/packs/${encodeURIComponent(row.id)}/enabled`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: on }) });
      const answer = (await r.json().catch(() => ({}))) as Answer;
      if (!r.ok) return say({ switched: held, message: answer.error || `The pack could not be switched: the dashboard answered with error ${r.status}.`, failed: true });
      say({ switched: { from, to: on ? "active" : "disabled" }, message: inWords(on, answer) });
      router.refresh();
    } catch {
      say({ switched: held, message: "The result could not be confirmed. Reload the page to see the pack's state.", failed: true });
    }
  };
  return { presses, press };
}
