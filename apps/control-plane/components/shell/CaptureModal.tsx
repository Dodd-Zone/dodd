"use client";

// Capture-new-item modal. Contract hooks preserved verbatim from index.html:
//   #capture / #capture-kind / #capture-domain-row / #capture-slug /
//   #capture-title-input / #capture-hint / #capture-submit / #capture-cancel /
//   #capture-close
// On success: POST /api/items/create, fire the page refresh, then deep-link to
// the new item in the Library (mirrors modals.js capture submit).
//
// It opens as the brain dump (Quick capture in the top bar, the phone's Capture
// tab, the palette, the n key): one text box that saves through POST /api/inbox,
// so every capture reads back the same (a dated file, the text as its title and
// body). "More options" shows the full form for another kind. A preset (a broken
// Library link with its slug, a kind) opens the full form. An inbox note from the
// full form goes through the same /api/inbox call.
//
// Closing keeps what is typed, also over a reload: it stands there when the dialog opens again. Cancel throws it
// away, and asks first.

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { slugify } from "@dodd/tasks/derive";
import { createItem } from "@/lib/api-client";
import { captureToInbox, getTaskSettings, localDate } from "@/lib/tasks-client";
import { kindDestination, kindLabel } from "@/lib/kind-meta";
import { contentView } from "@/lib/content-model-client";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { useShellUI } from "@/components/shell/shell-context";
import { useModalFocus } from "@/lib/use-modal-focus";
import { askDiscard, showNotice } from "@/components/shell/AppDialog";
import { leave } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { Select } from "@/components/primitives/Select";
import { afterSending, useTyped } from "@/lib/typed-text";

const NO_NOTE = { text: "", project: "" };

export function CaptureModal() {
  const { captureOpen, capturePreset, closeCapture, fireRefresh } = useShellUI();
  const router = useRouter();
  // The full form as it opens: a form that was opened for something else has its own text.
  const { presetKind = "", presetSlug = "" } = capturePreset;
  const preferred = presetKind || "inbox-item";
  const blank = { kind: !captureOpen || contentView().captureKinds.includes(preferred) ? preferred : "", domain: "", slug: presetSlug, title: "" };
  const [item, setItem] = useTyped(`capture:${presetKind}:${presetSlug}`, blank);
  const { kind, slug, title } = item;
  const itemTyped = Boolean(title.trim() || slug !== presetSlug);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"dump" | "item">("dump");
  const [note, setNote] = useTyped("capture", NO_NOTE);
  const { text, project } = note;
  const setText = (next: (now: string) => string) => setNote((now) => ({ ...now, text: next(now.text) }));
  const setProject = (key: string) => setNote((now) => ({ ...now, project: key }));
  const [saved, setSaved] = useState<string | null>(null);
  // The task projects a note can be filed under (optional; the note stays in the Inbox either way).
  const [projects, setProjects] = useState<{ key: string; name: string }[]>([]);
  // "More options" moves focus to the full form's Title (the button that had it is gone).
  const [focusTitle, setFocusTitle] = useState(false);
  useEffect(() => {
    if (mode !== "item" || !focusTitle) return;
    document.getElementById("capture-title-input")?.focus();
    setFocusTitle(false);
  }, [mode, focusTitle]);
  const dialogRef = useModalFocus<HTMLDivElement>(captureOpen, closeCapture);
  /** Another one each time the dialog opens or closes. */
  const turn = useRef({});
  useEffect(() => { turn.current = {}; }, [captureOpen]);

  useEffect(() => {
    if (!captureOpen) return;
    setSaved(null);
    // A choice without a word typed is not worth keeping: the next note would go to that project.
    if (!text.trim()) setNote(NO_NOTE);
    if (!itemTyped) setItem(blank);
    const goesOn = itemTyped && !text.trim();
    if (goesOn) setFocusTitle(true);
    setMode(presetSlug || preferred !== "inbox-item" || goesOn ? "item" : "dump");
  }, [captureOpen, capturePreset]); // eslint-disable-line react-hooks/exhaustive-deps -- as it stands when the dialog opens

  // Fetch the project choices each time the dialog opens; a failure leaves the picker out.
  useEffect(() => {
    if (!captureOpen) return;
    let live = true;
    // Drop the last open's choices at once: a project retired since then must not stay selectable while this load runs.
    setProjects([]);
    getTaskSettings().then((r) => {
      if (!live) return;
      const list = r.settings.projects.map(({ key, name }) => ({ key, name }));
      setProjects(list);
      setNote((now) => (list.some((p) => p.key === now.project) ? now : { ...now, project: "" }));
    }, () => {});
    return () => { live = false; };
  }, [captureOpen, setNote]);

  if (!captureOpen) return null;

  const view = contentView();
  const domains = view.captureDomains[kind];
  const domain = domains?.includes(item.domain) ? item.domain : domains?.[0];
  // An inbox note is a dated brain-dump note named from its title (/api/inbox), so it has no slug of its own.
  const isInbox = kind === "inbox-item";
  const fileSlug = slug.trim() || (title.trim() ? slugify(title, 48, "note") : "");
  const dest = isInbox ? `inbox/${localDate()}-<named from the title>.md` : kindDestination(kind)?.replace("<slug>", fileSlug || "<slug>");
  const ready = Boolean(kind) && (isInbox ? Boolean(title.trim()) : Boolean(fileSlug));

  async function dump() {
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    // The box empties as the note is sent, so whatever is typed next is a new note (never the sent text again).
    // A failed save puts the note back in front of anything typed since, and the notice quotes it.
    setText(() => "");
    try {
      const made = await captureToInbox(value, "capture", project || undefined);
      setSaved(made.title);
      fireRefresh();
      void refreshWhenBack(router);
    } catch (err) {
      setText((cur) => (cur.trim() ? `${value}\n${cur}` : value));
      void showNotice(`${(err as Error).message} The note is back in the box: “${value}”`, { title: "Not saved" });
    } finally {
      setBusy(false);
    }
  }

  /** To what was just captured. The page behind the dialog may hold something typed: then it asks first. */
  const goTo = (href: string) => leave(() => router.push(href), new URL(href, window.location.href));

  /** Throws away what is typed in the form on the screen. */
  async function cancel() {
    const typed = mode === "dump" ? Boolean(text.trim()) : itemTyped;
    if (typed && !(await askDiscard("It can't be brought back."))) return;
    if (mode === "dump") setNote(NO_NOTE);
    else setItem(blank);
    closeCapture();
  }

  async function submit() {
    if (!ready || busy) return;
    const [mine, from, name] = [turn.current, window.location.href, title.trim() || fileSlug];
    // Somebody who closed the dialog or went on to another page meanwhile stays there, with what they type now.
    const done = (href: string) => {
      fireRefresh();
      if (turn.current !== mine || window.location.href !== from) return toast(`Saved “${name}”`, { action: { label: "Open", onSelect: () => goTo(href) } });
      closeCapture();
      goTo(href);
    };
    if (isInbox) {
      // The brain-dump path: the same note the header and the Capture tab write.
      setBusy(true);
      try {
        await captureToInbox(title.trim(), "capture", project || undefined);
        setItem(afterSending(item, blank));
        done("/inbox");
      } catch (err) {
        void showNotice((err as Error).message, { title: "Not saved" });
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      const payload = {
        kind,
        slug: fileSlug,
        title: title.trim() || undefined,
        ...(domains ? { domain } : {}),
      };
      const result = await createItem(payload);
      setItem(afterSending(item, blank));
      done(`/library?item=${encodeURIComponent(result.id)}`);
    } catch (err) {
      void showNotice((err as Error).message, { title: "Create failed" });
    } finally {
      setBusy(false);
    }
  }

  if (mode === "dump") {
    return (
      <div
        id="capture"
        ref={dialogRef}
        className="modal-backdrop modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Quick capture"
        aria-describedby="capture-sub"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeCapture();
        }}
      >
        <form className="modal cm" onSubmit={(e) => { e.preventDefault(); void dump(); }}>
          <div className="cm-grabber" aria-hidden="true" />
          <div className="capture-header">
            <div>
              <strong id="capture-title" className="cm-title">Quick capture</strong>
              <span id="capture-sub" className="cm-sub">A note in the Inbox, to process later. No task is created.</span>
            </div>
            <button type="button" className="icon-btn" id="capture-close" aria-label="Close" title="Close (Esc)" onClick={closeCapture}>
              ×
            </button>
          </div>
          <div className="capture-body">
            <label>
              What is on your mind?
              <textarea
                id="capture-text"
                rows={4}
                data-initial-focus
                value={text}
                onChange={(e) => { const typed = e.target.value; setText(() => typed); setSaved(null); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void dump();
                  }
                }}
              />
            </label>
            {projects.length ? (
              projects.length <= 6 ? (
                <div className="cm-projects" role="group" aria-label="Project (optional)">
                  <button type="button" className="c-chip" aria-pressed={!project} onClick={() => setProject("")}>Unassigned</button>
                  {projects.map((p) => (
                    <button key={p.key} type="button" className="c-chip" aria-pressed={project === p.key} onClick={() => setProject(p.key)}>{p.name}</button>
                  ))}
                </div>
              ) : (
                <Select
                  id="capture-project"
                  aria-label="Project (optional)"
                  value={project}
                  options={[{ value: "", label: "Unassigned (optional)" }, ...projects.map((p) => ({ value: p.key, label: p.name }))]}
                  onChange={setProject}
                />
              )
            ) : null}
            <p className="cm-sub" role="status">{saved ? `Saved to Inbox: ${saved}` : "Saves to Inbox as a note, not a task."}</p>
          </div>
          <div className="capture-footer">
            <button type="button" className="btn" id="capture-more" onClick={() => { setMode("item"); setFocusTitle(true); }}>
              More options
            </button>
            <div className="cm-actions">
              <button type="button" id="capture-cancel" className="btn" onClick={() => void cancel()}>
                {saved && !text.trim() ? "Done" : "Cancel"}
              </button>
              <button type="submit" id="capture-submit" className="btn primary" disabled={!text.trim()} aria-disabled={busy || undefined}>
                {busy ? "Saving…" : "Save to Inbox"}
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div
      id="capture"
      ref={dialogRef}
      className="modal-backdrop modal-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="Capture new item"
      aria-describedby="capture-sub"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeCapture();
      }}
    >
      <form className="modal cm" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="capture-header">
          <div>
            <strong id="capture-title" className="cm-title">Capture new item</strong>
            <span id="capture-sub" className="cm-sub">
              {kind === "inbox-item" ? "Adds an unprocessed inbox note. No task is created." : "Creates the item and opens it in the Library."}
            </span>
          </div>
          <button type="button" className="icon-btn" id="capture-close" aria-label="Close" title="Close (Esc)" onClick={closeCapture}>
            ×
          </button>
        </div>
        <div className="capture-body">
          <label>
            Kind
            <Select
              id="capture-kind"
              aria-label="Kind"
              value={kind}
              placeholder="Choose a kind"
              options={view.captureKinds.map((k) => ({ value: k, label: kindLabel(k) }))}
              onChange={(next) => setItem({ ...item, kind: next })}
            />
          </label>
          {domains && (
            <label id="capture-domain-row">
              {kindLabel(kind)} domain
              <Select
                id="capture-domain"
                aria-label={`${kindLabel(kind)} domain`}
                value={domain}
                options={domains.map((d) => ({ value: d, label: d }))}
                onChange={(next) => setItem({ ...item, domain: next })}
              />
            </label>
          )}
          <label>
            Title
            <input
              id="capture-title-input"
              type="text"
              autoComplete="off"
              data-initial-focus={!capturePreset.presetSlug || undefined}
              value={title}
              onChange={(e) => setItem({ ...item, title: e.target.value })}
            />
          </label>
          {isInbox ? null : (
          <label>
            Slug (optional)
            <input
              id="capture-slug"
              type="text"
              placeholder={title.trim() ? slugify(title, 48, "note") : "Derived from title"}
              autoComplete="off"
              data-initial-focus={Boolean(capturePreset.presetSlug) || undefined}
              value={slug}
              onChange={(e) => setItem({ ...item, slug: e.target.value })}
            />
          </label>
          )}
          {dest ? (
            <div className="cm-fact" id="capture-hint">
              <span className="cm-fact-label">Destination</span>
              <span className="cm-fact-value">{dest}</span>
            </div>
          ) : null}
        </div>
        <div className="capture-footer">
          <span className="cm-foot-note">Esc closes and keeps the text</span>
          <div className="cm-actions">
            <button type="button" id="capture-cancel" className="btn" onClick={() => void cancel()}>
              Cancel
            </button>
            <button type="submit" id="capture-submit" className="btn primary" disabled={!ready} aria-disabled={busy || undefined}>
              {busy ? "Creating…" : "Create"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
