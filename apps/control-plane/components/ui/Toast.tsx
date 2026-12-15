"use client";

// Toast (Carbon base component, states in frame 0022): a short message after
// an action that finished, in a polite live region so a screen reader
// announces it without moving focus. One region per page (<ToastRegion />),
// fed by showToast() from any client code.
//
// A toast reports a result that is already true ("Saved", "Copied"); it never
// asks a question or offers the only way to undo something. A failure stays on
// the page beside the control that failed instead of a toast that disappears.
// Each tone pairs its colour with an icon and a word.
// Styles: app/styles/components.css. Pinned by scripts/components.selftest.ts.

import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";

export type ToastTone = "success" | "info" | "warning";

export interface ToastMessage {
  id: number;
  tone: ToastTone;
  text: string;
}

const TONE_ICON: Record<ToastTone, IconName> = { success: "success", info: "info", warning: "warning" };
const TONE_WORD: Record<ToastTone, string> = { success: "Done", info: "Note", warning: "Attention" };
export const TOAST_MS = 6000;

let push: ((t: Omit<ToastMessage, "id">) => void) | null = null;
let seq = 0;

/** Show a toast in the page's ToastRegion. A call before the region mounts is dropped. */
export function showToast(text: string, tone: ToastTone = "success") {
  push?.({ text, tone });
}

/** The toasts, as rendered: pure, for the region and its selftest. */
export function ToastList({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss?: (id: number) => void }) {
  return (
    <div className="c-toasts" role="status" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => (
        <div key={t.id} className="c-toast" data-tone={t.tone}>
          <Icon name={TONE_ICON[t.tone]} />
          <span className="c-toast-word">{TONE_WORD[t.tone]}:</span>
          <span className="c-toast-text">{t.text}</span>
          {onDismiss ? (
            <button type="button" className="c-toast-close" aria-label="Dismiss" onClick={() => onDismiss(t.id)}>
              <Icon name="x" />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function ToastRegion() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  useEffect(() => {
    push = (t) => {
      const id = ++seq;
      setToasts((cur) => [...cur.slice(-2), { ...t, id }]);
      setTimeout(() => setToasts((cur) => cur.filter((x) => x.id !== id)), TOAST_MS);
    };
    return () => {
      push = null;
    };
  }, []);
  return <ToastList toasts={toasts} onDismiss={(id) => setToasts((cur) => cur.filter((x) => x.id !== id))} />;
}
