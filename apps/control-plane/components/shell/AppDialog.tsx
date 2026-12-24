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
// Focus stays in the dialog, Escape cancels, and focus returns to the control
// that asked (lib/use-modal-focus.ts). Back on a phone closes only the dialog.
// Where the address goes elsewhere all the same (Back in a browser), every open
// question is answered with no and every notice closes: what they were about is
// not on the screen any more, and nothing may start from there.

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Button, useCloseRequest } from "@dodd/ui";
import { TYPING, useModalFocus } from "@/lib/use-modal-focus";

interface Request {
  kind: "confirm" | "notice";
  message: string;
  title: string;
  confirmLabel: string;
  cancelLabel: string;
  /** The yes throws something away: the other button is then the main one. */
  discards?: boolean;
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

/** The button says what happens, so its name has no default. */
export function askConfirm(message: string, opts: { title?: string; confirmLabel: string; cancelLabel?: string }): Promise<boolean> {
  return ask({ kind: "confirm", message, title: opts.title ?? "Are you sure?", confirmLabel: opts.confirmLabel, cancelLabel: opts.cancelLabel ?? "Cancel" });
}

/** Before something typed is lost: true throws it away. "Keep editing" is the main button, and what every other way out means. */
export function askDiscard(message: string, { title = "Discard what you typed?", confirmLabel = "Discard", cancelLabel = "Keep editing" }: { title?: string; confirmLabel?: string; cancelLabel?: string } = {}): Promise<boolean> {
  return ask({ kind: "confirm", message, title, confirmLabel, cancelLabel, discards: true });
}

export function showNotice(message: string, opts: { title?: string } = {}): Promise<void> {
  return ask({ kind: "notice", message, title: opts.title ?? "Notice", confirmLabel: "Close", cancelLabel: "" }).then(() => undefined);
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
    // By itself, not by its place: Escape can reach this twice, as a key and as the request to close.
    setQueue((q) => q.filter((r) => r !== current));
  };
  const dialogRef = useModalFocus<HTMLDivElement>(!!current, () => answer(false));
  useCloseRequest(!!current, () => answer(false));

  const leave = useRef(() => {});
  leave.current = () => {
    if (!queue.length) return;
    for (const r of queue) r.resolve(false);
    setQueue((q) => q.filter((r) => !queue.includes(r)));
  };
  const pathname = usePathname();
  useEffect(() => () => leave.current(), [pathname]);
  // A step in the history can also change the page without its path: a tab of System, the open record.
  useEffect(() => {
    if (!current) return;
    const at = () => location.pathname + location.search;
    const from = at();
    const step = () => {
      if (at() !== from) leave.current();
    };
    window.addEventListener("popstate", step);
    return () => window.removeEventListener("popstate", step);
  }, [current]);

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
          {lines.map((l, i) => (l.startsWith("- ") ? (
            <ul key={i} className="app-dialog-text">
              {l.slice(2).split("\n- ").map((one) => <li key={one}>{one}</li>)}
            </ul>
          ) : (
            <p key={i} className="app-dialog-text">
              {l}
            </p>
          )))}
        </div>
        <div className="capture-footer">
          {current.kind === "confirm" ? (
            <Button ref={cancelRef} variant={current.discards ? "primary" : "secondary"} onClick={() => answer(false)}>
              {current.cancelLabel}
            </Button>
          ) : null}
          <Button ref={okRef} variant={current.discards ? "destructive" : "primary"} onClick={() => answer(true)}>
            {current.confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
