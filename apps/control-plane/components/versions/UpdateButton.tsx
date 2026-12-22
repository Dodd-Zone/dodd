"use client";

import { Button } from "@dodd/ui";
import type { Update } from "./use-update";

/** "Update all", wherever it stands. Its name says what it takes. */
export function UpdateButton({ update, waiting, primary = false }: { update: Update; waiting: string[]; primary?: boolean }) {
  const words = primary ? "Update now" : waiting.length > 1 ? "Update all" : "Update";
  return (
    <Button
      variant={primary ? "primary" : "secondary"} aria-label={`${words}: ${waiting.join(", ")}`} busy={update.step !== "idle"}
      busyLabel={update.step === "checking" ? "Checking…" : update.step === "starting" || update.away ? "Updating…" : words} onClick={() => void update.update()}
    >
      {words}
    </Button>
  );
}
