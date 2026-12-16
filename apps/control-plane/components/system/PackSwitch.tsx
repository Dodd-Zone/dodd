"use client";
// Turn one contract pack on or off (Dodd status, Packs). Off keeps the pack's configuration, caches,
// state and history; on loads them again. The page re-reads the pack state after the change. The message says
// what changed at once (services restarted, missed fires recorded as skipped) and what waits for the next start.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Stack } from "@/components/primitives/layout";
import { Text } from "@/components/primitives/text";

interface SwitchAnswer {
  error?: string;
  services?: { id: string; outcome: string }[];
  skippedFires?: string[];
  restartNote?: string;
}

function describe(wasOn: boolean, r: SwitchAnswer): string {
  const parts = [wasOn ? "Turned off; its settings and history are kept." : "Turned on."];
  const restarted = (r.services ?? []).filter((s) => s.outcome === "restarted").map((s) => s.id);
  if (restarted.length) parts.push(`${wasOn ? "Stopped" : "Started"} ${restarted.join(", ")}.`);
  if (r.skippedFires?.length) parts.push(`Missed runs not caught up: ${r.skippedFires.join(", ")}.`);
  if (r.restartNote) parts.push(r.restartNote);
  return parts.join(" ");
}

/** `label`: what the row calls the pack (its accessible name says which pack the switch changes). `blocked`: why the switch could not change whether the pack runs; the button is then disabled with that reason.
 *  `onSwitched(enabled)`: called with the new state once the answer says it changed. */
export function PackSwitch({ id, label, on, blocked = null, onSwitched }: { id: string; label?: string; on: boolean; blocked?: string | null; onSwitched?: (enabled: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  async function toggle() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/packs/${encodeURIComponent(id)}/enabled`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !on }),
      });
      const result = (await response.json().catch(() => ({}))) as SwitchAnswer;
      if (!response.ok) setMessage(result.error || `The pack could not be switched (HTTP ${response.status}).`);
      else {
        setMessage(describe(on, result));
        onSwitched?.(!on); // the row shows the new state now, not when the refresh below lands
        router.refresh();
      }
    } catch {
      setMessage("The result could not be confirmed. Reload the page to see the pack's state.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack gap={1}>
      <Button disabled={busy || !!blocked} reason={blocked} onClick={toggle} aria-label={`${on ? "Turn off" : "Turn on"} ${label ?? id}`}>
        {busy ? "Saving…" : on ? "Turn off" : "Turn on"}
      </Button>
      {message ? <Text role="meta" tone="muted"><span role="status">{message}</span></Text> : null}
    </Stack>
  );
}
