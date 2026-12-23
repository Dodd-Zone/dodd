"use client";

// In-app confirm and notice dialogs, in place of window.confirm and
// window.alert. The browser's boxes ignore the dark theme and the design, block
// the page, and cannot show a title or a labelled action. Any client code calls
// askConfirm() or showNotice(); the one <AppDialogHost /> in the Shell draws
// the dialog. Both resolve on the user's answer, so a call site reads like the
// old one with an await:
//
//   if (!(await askConfirm("Reject this?", { confirmLabel: "Reject" }))) return;
//
// Focus stays in the dialog, Escape cancels, as Back does on a phone, and focus returns to the control
// that asked (lib/use-modal-focus.ts).

import { useEffect, useRef, useState } from "react";
import { useCloseRequest } from "@dodd/ui";
import { TYPING, useModalFocus } from "@/lib/use-modal-focus";

interface Request {
  kind: "confirm" | "notice";
  message: string;
  title: string;
  confirmLabel: string;
  cancelLabel: string;
  /** It came up by itself, while the reader was typing, or behind one that did. */
  typing: boolean;
  resolve: (ok: boolean) => void;
}

let push: ((r: Request) => void) | null = null;
const waiting: Request[] = [];

function ask(r: Omit<Request, "resolve" | "typing">): Promise<boolean> {
  return new Promise((resolve) => {
    const req = { ...r, typing: !!document.activeElement?.matches(`${TYPING},.modal-backdrop`), resolve };
    if (push) push(req);
    else waiting.push(req); // before the host mounts
  });
}

export function askConfirm(message: string, opts: { title?: string; confirmLabel?: string; cancelLabel?: string } = {}): Promise<boolean> {
  return ask({ kind: "confirm", message, title: opts.title ?? "Are you sure?", confirmLabel: opts.confirmLabel ?? "OK", cancelLabel: opts.cancelLabel ?? "Cancel" });
}

export function showNotice(message: string, opts: { title?: string } = {}): Promise<void> {
  return ask({ kind: "notice", message, title: opts.title ?? "Notice", confirmLabel: "OK", cancelLabel: "" }).then(() => undefined);
}

export function AppDialogHost() {
  const [queue, setQueue] = useState<Request[]>([]);
  const current = queue[0] ?? null;
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    push = (r) => setQueue((q) => [...q, r]);
    if (waiting.length) setQueue((q) => [...q, ...waiting.splice(0)]);
    return () => {
      push = null;
    };
  }, []);

  const answer = (ok: boolean) => {
    if (!current) return;
    current.resolve(ok);
    setQueue((q) => q.slice(1));
  };
  const dialogRef = useModalFocus<HTMLDivElement>(!!current, () => answer(false));
  useCloseRequest(!!current, () => answer(false));

  // A confirmation opens on Cancel, so a stray Enter does not reject, post or
  // write anything; a notice opens on its one button. Either one that
  // comes up while the reader types opens on the dialog itself: on a button,
  // the next space or Enter would answer it unread.
  useEffect(() => {
    if (current) (current.typing ? dialogRef.current : (cancelRef.current ?? okRef.current))?.focus();
  }, [current, dialogRef]);

  if (!current) return null;
  const lines = current.message.split(/\n{2,}/);
  return (
    <div
      ref={dialogRef}
      className="modal-backdrop"
      tabIndex={-1}
      role={current.kind === "confirm" ? "alertdialog" : "dialog"}
      aria-modal="true"
      aria-labelledby="app-dialog-title"
      aria-describedby="app-dialog-body"
      onClick={(e) => {
        if (e.target === e.currentTarget) answer(false);
      }}
    >
      <div className="modal app-dialog">
        <div className="capture-header">
          <strong id="app-dialog-title">{current.title}</strong>
        </div>
        <div className="capture-body" id="app-dialog-body">
          {lines.map((l, i) => (
            <p key={i} className="app-dialog-text">
              {l}
            </p>
          ))}
        </div>
        <div className="capture-footer">
          {current.kind === "confirm" ? (
            <button type="button" ref={cancelRef} className="abtn" onClick={() => answer(false)}>
              {current.cancelLabel}
            </button>
          ) : null}
          <button type="button" ref={okRef} className="abtn abtn--primary" onClick={() => answer(true)}>
            {current.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
