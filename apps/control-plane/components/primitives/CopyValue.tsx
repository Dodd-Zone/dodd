"use client";

// A copy button for a long machine value (a folder path, a command) shown
// beside it, so a value that has to wrap on a phone can still be taken whole.
// Styles: app/styles/surfaces.css (.c-copy).

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";

export function CopyValue({ value, label }: { value: string; /** What the value is, for the button's name: "the folder path". */ label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 1500);
  }
  return (
    <button type="button" className="c-copy" onClick={copy} aria-label={`Copy ${label}`} title={state === "failed" ? "Could not copy" : state === "copied" ? "Copied" : `Copy ${label}`}>
      <Icon name={state === "copied" ? "success" : "copy"} size={14} />
      <span aria-live="polite" className="c-copy-note">{state === "copied" ? "Copied" : state === "failed" ? "Could not copy" : ""}</span>
    </button>
  );
}
