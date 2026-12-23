"use client";

// Inspector v2 (v0.53 step R4; frames 0160, 0158, 0153 desktop, 0164, 0154
// phone): the selected record, in the form RegisterSplit gives it.
//
//   split  a pane beside the list (role complementary): the key and status tag with ✕
//          on the first line, the title, a mono meta line; the body scrolls
//          between the head and a sticky action footer. Escape closes it
//          unless focus is in a text field or a dialog is open; focus then
//          goes to the selected row.
//   sheet  the same, as a modal sheet from the right (761-1240px).
//   page   a full detail page over the tab bar (760px and less): "‹ Back" with
//          the page's name, then the key and tag, an optional menu at the
//          right; the footer actions are 44px. Modal: focus stays inside, and
//          Escape and Back close it; focus returns to the row.
//
// Inside a RegisterSplit it reads its form and its close from the split; out
// of one, pass `mode` and `onClose`. Opening it never writes anything.
//
//   <RegisterInspector recordKey="ATL-151" tag={<StatusTag state="doing" />} title="..." meta="asked by cx-21 · Codex · Dec 14"
//     banner={<>Needs you · 1 · Q-073 blocks ATL-119</>}
//     actions={<><Button>Later</Button><Button variant="primary">Submit answer B</Button></>}
//     actionNote="You can undo for 5 seconds.">
//     <InspectorFacts items={[{ label: "Status", value: <StatusTag state="doing" /> }, { label: "Who", value: "AI" }]} />
//     <InspectorSection label="Checkpoints · 3 of 5" aside="STREAM · rollback">...</InspectorSection>
//   </RegisterInspector>
//
// Styles: app/styles/register.css. Pinned by scripts/register-split.selftest.ts.

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon } from "@/components/ui/Icon";
import { useModalFocus } from "@/lib/use-modal-focus";
import { useRegister } from "./RegisterSplit";
import type { SplitMode } from "./selection";

export function RegisterInspector({
  title,
  recordKey,
  tag,
  meta,
  menu,
  banner,
  actions,
  actionNote,
  children,
  mode: modeProp,
  onClose: onCloseProp,
  backLabel: backProp,
  closeLabel = "Close",
}: {
  title: ReactNode;
  /** The record key, in mono before the tag (ATL-151, Q-073). */
  recordKey?: ReactNode;
  /** The status tag beside the key. */
  tag?: ReactNode;
  /** One mono line under the title: who, where, when. */
  meta?: ReactNode;
  /** A control at the right of the head (a "⋯" menu). */
  menu?: ReactNode;
  /** A full-width strip under the head: what needs the owner, a stale or partial read. */
  banner?: ReactNode;
  /** The action surface in the sticky footer: buttons, the committing one last. */
  actions?: ReactNode;
  /** The sentence in the footer stating what the actions do. */
  actionNote?: ReactNode;
  children: ReactNode;
  /** Outside a RegisterSplit: the form (default "split"). */
  mode?: SplitMode;
  /** Outside a RegisterSplit: what ✕, Escape and Back do. */
  onClose?: () => void;
  /** Outside a RegisterSplit: what the phone's Back reads. */
  backLabel?: string;
  closeLabel?: string;
}) {
  const reg = useRegister();
  const mode = modeProp ?? reg?.mode ?? "split";
  const onClose = onCloseProp ?? reg?.close ?? (() => {});
  const backLabel = backProp ?? reg?.backLabel ?? "Back";
  const modal = mode !== "split";
  const titleId = useId();
  // The sheet and the page are modal dialogs (focus trapped, the page behind inert, focus returned to the opener on close).
  const ref = useModalFocus<HTMLDivElement>(modal, onClose, { inertPage: true });
  // Beside the list, Escape closes from anywhere on the page, unless a dialog is open, focus is in a text
  // field, or something already handled it (a page's popover calls preventDefault). Where focus goes on
  // close is the split's job: it puts it on the selected row (RegisterSplit, close).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (modal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
      if (e.target instanceof Element && e.target.closest(TYPING)) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [modal]);

  // One element type in every form (a div with the role), so crossing 1240px with a record open does not
  // remount it and focus stays where it was.
  return (
    <>
    {/* The scrim behind the sheet (761-1240px): a tap on it closes the sheet. */}
    {mode === "sheet" ? <div className="c-scrim" aria-hidden="true" onClick={onClose} /> : null}
    <div
      ref={ref}
      className="rg-inspector"
      data-mode={mode}
      role={modal ? "dialog" : "complementary"}
      aria-modal={modal ? true : undefined}
      aria-labelledby={titleId}
    >
      <header className="rg-ins-head">
        <div className="rg-ins-bar">
          {mode === "page" ? (
            <button type="button" className="rg-ins-back" onClick={onClose} data-initial-focus>
              <Icon name="chevron" className="rg-ins-back-icon" />
              <span>{backLabel}</span>
            </button>
          ) : null}
          {recordKey ? <span className="rg-ins-key">{recordKey}</span> : null}
          {tag ? <span className="rg-ins-tag">{tag}</span> : null}
          <span className="rg-ins-bar-end">
            {menu}
            {mode !== "page" ? (
              <button type="button" className="rg-ins-close" onClick={onClose} aria-label={closeLabel} data-initial-focus={modal || undefined}>
                <Icon name="x" />
              </button>
            ) : null}
          </span>
        </div>
        <h2 id={titleId} tabIndex={-1} className="rg-ins-title dodd-focus">
          {title}
        </h2>
        {meta ? <p className="rg-ins-meta">{meta}</p> : null}
      </header>
      {banner ? <div className="rg-ins-banner">{banner}</div> : null}
      <div className="rg-ins-body">{children}</div>
      {actions || actionNote ? (
        <footer className="rg-ins-actions">
          {actionNote ? <p className="rg-ins-note">{actionNote}</p> : null}
          {actions ? <div className="rg-ins-buttons">{actions}</div> : null}
        </footer>
      ) : null}
    </div>
    </>
  );
}

const TYPING = "input,textarea,select,[contenteditable=''],[contenteditable='true']";

/** A section of the inspector body: a mono label ("Checkpoints · 3 of 5"), an optional right-hand note, then its content; 1px rules between sections. */
export function InspectorSection({ label, aside, children }: { label: ReactNode; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="rg-ins-section" aria-labelledby={id}>
      <h3 className="rg-ins-section-head">
        <span id={id}>{label}</span>
        {aside ? <span className="rg-ins-section-aside">{aside}</span> : null}
      </h3>
      {children}
    </section>
  );
}

/** The record's fields as label and value rows (0154: Status, Who, Priority, Project, Due). Empty values are left out. */
export function InspectorFacts({ items }: { items: { label: ReactNode; value: ReactNode; key?: string }[] }) {
  const shown = items.filter((i) => i.value !== null && i.value !== undefined && i.value !== "");
  if (!shown.length) return null;
  return (
    <dl className="rg-facts">
      {shown.map((i, n) => (
        <div key={i.key ?? n} className="rg-fact">
          <dt>{i.label}</dt>
          <dd>{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}
