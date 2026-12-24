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
// It is @dodd/ui's Dialog: focus stays in it, Escape, Back, the cross and a press
// beside it mean no, and focus returns to the control that asked.
// Where the address goes elsewhere all the same (Back in a browser), every open
// question is answered with no and every notice closes: what they were about is
// not on the screen any more, and nothing may start from there.

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Button, Dialog } from "@dodd/ui";
import { lastOutsideFocus, TYPING } from "@/lib/use-modal-focus";

interface Request {
  /** Each question is a dialog of its own, so that the next one in line takes the focus as the first did. */
  id: number;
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
let asked = 0;

function ask(r: Omit<Request, "id" | "resolve" | "typing">): Promise<boolean> {
  return new Promise((resolve) => {
    const req = { ...r, id: ++asked, typing: !!document.activeElement?.matches(`${TYPING},dialog`), resolve };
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
  const box = useRef<HTMLDialogElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);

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

  // The browser gives the focus back to the control that asked. Where that one had lost it before the dialog came, this finds it.
  const open = current !== null;
  useEffect(() => {
    if (!open) return;
    return () => {
      setTimeout(() => {
        if (!document.activeElement || document.activeElement === document.body) lastOutsideFocus()?.focus();
      });
    };
  }, [open]);

  if (!current) return null;
  const { kind, discards, message } = current;
  return (
    <Dialog
      key={current.id}
      ref={box}
      className="app-dialog"
      role={kind === "confirm" ? "alertdialog" : "dialog"}
      aria-describedby="app-dialog-text"
      tabIndex={-1}
      title={current.title}
      // A confirmation opens on Cancel, so a stray Enter does not reject, post or
      // write anything; a notice opens on its one button. Either one that
      // comes up while the reader types opens on the dialog itself: on a button,
      // the next space or Enter would answer it unread.
      start={current.typing ? box : kind === "confirm" ? no : yes}
      onClose={() => answer(false)}
      footer={
        <div data-part="buttons">
          {kind === "confirm" ? <Button ref={no} variant={discards ? "primary" : "quiet"} onClick={() => answer(false)}>{current.cancelLabel}</Button> : null}
          <Button ref={yes} variant={discards ? "destructive" : "primary"} onClick={() => answer(true)}>{current.confirmLabel}</Button>
        </div>
      }
    >
      <div id="app-dialog-text" data-part="text">
        {message.split(/\n{2,}/).map((l, i) => (l.startsWith("- ") ? (
          <ul key={i}>{l.slice(2).split("\n- ").map((one) => <li key={one}>{one}</li>)}</ul>
        ) : <p key={i}>{l}</p>))}
      </div>
    </Dialog>
  );
}
