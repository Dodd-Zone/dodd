"use client";

// Inspector (Carbon base component, layout L1 "register + inspector", frames
// 0097, 0113, 0136): the selected record's detail beside its list.
//
//   above 1240px  a side panel in the page's grid, next to the list
//   761-1240px    a sheet over the page from the right (modal)
//   760px & less  a full page with Back (modal, covers the page)
//
// The page decides what is selected; the inspector only shows it and calls
// onClose. Where it is modal (sheet, full page), focus stays inside, Escape and
// Android's Back close it and focus returns to the row that opened it
// (lib/use-modal-focus.ts). Beside the list (above 1240px) Escape closes it too,
// unless a dialog or the palette is open or focus is in a text field, and focus
// returns to the row the same way; every page that uses the Inspector gets this
// here, none repeats it. Opening an inspector never writes anything.
//
// A page with no register column to sit in (a roadmap) passes overlay:
// the inspector is then the sheet from the right at every width, a full page on
// a phone. The page keeps the record in its address with lib/use-detail-param.ts,
// so Back closes it.
// Styles: app/styles/components.css. Pinned by scripts/components.selftest.ts.

import { useEffect, useId, useState, type ReactNode } from "react";
import { Icon as Back, useCloseRequest } from "@dodd/ui";
import { Icon } from "@/components/ui/Icon";
import { useModalFocus } from "@/lib/use-modal-focus";

/** Width at and below which the inspector covers the page instead of sitting beside it. */
export const INSPECTOR_MODAL_MAX = 1240;

export function Inspector({
  title,
  meta,
  open,
  onClose,
  actions,
  children,
  closeLabel = "Close",
  overlay = false,
}: {
  title: ReactNode;
  /** One line under the title: record key, state, scope. */
  meta?: ReactNode;
  open: boolean;
  onClose: () => void;
  /** The action surface at the foot: buttons and the sentence stating their effect. */
  actions?: ReactNode;
  children: ReactNode;
  /** On a phone the close control reads "Back". */
  closeLabel?: string;
  /** Always a sheet over the page, never a column beside the list (pages without a register). */
  overlay?: boolean;
}) {
  const titleId = useId();
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const q = window.matchMedia(`(max-width: ${INSPECTOR_MODAL_MAX}px)`);
    const on = () => setNarrow(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  const modal = overlay || narrow;
  const ref = useModalFocus<HTMLDivElement>(open, onClose, { inline: !modal, inertPage: true });
  useCloseRequest(open && modal, onClose);
  if (!open) return null;
  // One element at every width: another tag would draw what is in it anew, and typed text would be gone. The role says what it is.
  return (
    <>
    {/* The scrim behind the sheet (CSS shows it 761px and up): a tap on it closes the sheet. */}
    {modal ? <div className="c-scrim" aria-hidden="true" onClick={onClose} /> : null}
    <div
      ref={ref}
      className="c-inspector"
      data-modal={modal || undefined}
      data-overlay={overlay || undefined}
      role={modal ? "dialog" : "complementary"}
      aria-modal={modal ? true : undefined}
      aria-labelledby={titleId}
    >
      {/* ✕ at the right of the head, as in the register inspectors (DS 3.8; design review N12). */}
      <header className="c-inspector-head">
        <div className="c-inspector-titles">
          <h2 id={titleId} tabIndex={-1} className="dodd-focus">{title}</h2>
          {meta ? <p className="c-inspector-meta">{meta}</p> : null}
        </div>
        <button type="button" className="c-inspector-close" onClick={onClose} aria-label={closeLabel} data-initial-focus={modal || undefined}>
          <Icon name="x" className="c-inspector-x" />
          {/* A phone has its way back at the top left, as the pages do. */}
          <span className="c-inspector-back"><Back name="chevron-left" />Back</span>
        </button>
      </header>
      <div className="c-inspector-body">{children}</div>
      {actions ? <footer className="c-inspector-actions">{actions}</footer> : null}
    </div>
    </>
  );
}
