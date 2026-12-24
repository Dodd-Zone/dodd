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
// full form goes the same way (sendNote).
//
// Closing keeps what is typed, also over a reload: it stands there when the dialog opens again. Cancel throws it
// away, and asks first. A note on its way is kept too, until the answer says that it is saved. Where no answer came, the
// Inbox's list says whether it was; while that can't be read, the dialog says that it isn't known.

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { slugify } from "@dodd/tasks/derive";
import { useCloseRequest } from "@dodd/ui";
import { createItem } from "@/lib/api-client";
import { ApiError, captureToInbox, getTaskSettings, localDate } from "@/lib/tasks-client";
import { kindDestination, kindLabel } from "@/lib/kind-meta";
import { contentView } from "@/lib/content-model-client";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { useShellUI } from "@/components/shell/shell-context";
import { useModalFocus } from "@/lib/use-modal-focus";
import { askDiscard, showNotice } from "@/components/shell/AppDialog";
import { leave } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { Select } from "@/components/primitives/Select";
import { afterSending, LOST_MS, tabId, useTyped } from "@/lib/typed-text";

const NO_NOTE = { text: "", project: "" };
/** A note on its way: what was sent, from which tab and since when, and whether from the Title of the full form. */
const NONE_OUT = { text: "", project: "", titled: false, tab: "", since: 0 };
type Sent = typeof NONE_OUT;
/** A note of this window is being sent or looked for. One that a reload has cut off is on no way any more. */
let onItsWay = false;
/** How far the browser's clock may be ahead of the workspace's. */
const CLOCKS_MS = 60_000;

/** What a field holds beside what was pressed in it, once that is sent; null where it was changed otherwise. */
const left = (now: string, pressed: string) => (now.startsWith(pressed) ? now.slice(pressed.length).trimStart() : null);

interface Listed { title: string; text: string; captured: string }
/** Words without what the Inbox lays out in its own way: line ends, the "#" of a heading and the ":" after a name. */
const words = (s: string) => s.replace(/[\s#:]+/g, "");
/** Whether a note of the list is the one that was sent: captured since, with the same words. */
function isSent(note: Listed, sent: Sent): boolean {
  if (!(Date.parse(note.captured) >= sent.since - CLOCKS_MS)) return false;
  const [all, title, typed] = [words(note.text), words(note.title), words(sent.text)];
  // As typed; with the name before it, where the text begins with that name; under a heading, which stands twice.
  return all === typed || words(note.title + note.text) === typed || all === title + typed;
}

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
  const [out, setOut] = useTyped("capture-out", NONE_OUT);
  /** The last look into the Inbox failed: whether `out` was saved isn't known. */
  const [unsure, setUnsure] = useState(false);
  const [again, lookAgain] = useState(0);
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
  useCloseRequest(captureOpen, closeCapture);
  /** Another one each time the dialog opens or closes. */
  const turn = useRef({});
  useEffect(() => { turn.current = {}; }, [captureOpen]);

  useEffect(() => {
    if (!captureOpen) return;
    setSaved(null);
    // A choice without a word typed is not worth keeping: the next note would go to that project.
    if (!text.trim() && !(itemTyped && kind === "inbox-item")) setNote(NO_NOTE);
    if (!itemTyped) setItem(blank);
    // The full form, too, while a note from its Title is on its way: what follows it is typed there.
    const goesOn = !text.trim() && (out.text ? onItsWay && out.titled : itemTyped);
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

  // A note that no answer came for, and that nothing here waits for: looked for when this window comes, and again when the dialog opens.
  useEffect(() => {
    if (!out.text || onItsWay) return;
    const wait = out.tab === tabId() ? 0 : out.since + LOST_MS - Date.now();
    if (wait > 0) {
      const later = setTimeout(() => lookAgain((n) => n + 1), wait);
      return () => clearTimeout(later);
    }
    void look(out);
  }, [captureOpen, out.since, again]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each occasion

  /** Takes the note off its way; false where that was done already. */
  function arrived(sent: Sent): boolean {
    let mine = false;
    setOut((now) => {
      mine = now.since === sent.since;
      return mine ? NONE_OUT : now;
    });
    return mine;
  }
  /** Back where it was typed: into the full form's Title while that and the box are free, else into the box, before what is typed there. */
  function putBack(sent: Sent, why: string) {
    if (!arrived(sent)) return;
    let titled = false;
    setNote((box) => {
      if (sent.titled && !box.text.trim()) setItem((now) => ((titled = !now.title.trim()) ? { ...now, kind: "inbox-item", title: sent.text } : now));
      if (titled) return { ...box, project: sent.project };
      return box.text.trim() ? { ...box, text: `${sent.text}\n${box.text}` } : { text: sent.text, project: sent.project };
    });
    if (sent.titled) setMode(titled ? "item" : "dump");
    void showNotice(`${why} The note is back in ${titled ? "the Title field" : "the box"}: “${sent.text}”`, { title: "Not saved" });
  }
  function savedAs(title: string) {
    setSaved(title);
    fireRefresh();
    void refreshWhenBack(router);
  }
  /** It is saved if the Inbox has it (true). Only a list that was read says that it hasn't. `failure`: why the answer is missing, to be told. */
  async function look(sent: Sent, failure?: string): Promise<boolean> {
    onItsWay = true;
    try {
      const res = await fetch("/api/inbox", { cache: "no-store" }).catch(() => null);
      const list = res?.ok ? ((await res.json().catch(() => null)) as { notes?: Listed[] } | null) : null;
      setUnsure(!list?.notes);
      if (!list?.notes) {
        if (failure) void showNotice(`${failure} It isn't known whether the note was saved, and the Inbox can't be read. The note is kept here.`, { title: "Not known if saved" });
        return false;
      }
      const found = list.notes.find((n) => isSent(n, sent));
      if (!found) putBack(sent, `${failure ?? "No answer came."} It is not among the waiting notes of the Inbox.`);
      else if (arrived(sent)) savedAs(found.title);
      return Boolean(found);
    } finally {
      onItsWay = false;
    }
  }

  /**
   * The one way a note goes to the Inbox, from the box and from the full form. `take` calls `go` and removes what is sent from its form in
   * the same step, so the note is in the browser all the time and what is typed beside it stays; where the form no longer holds it as it
   * was pressed, it does neither. True: it is saved.
   */
  async function sendNote(pressed: { text: string; project: string; titled: boolean }, take: (go: () => void) => void): Promise<boolean> {
    if (busy || onItsWay) return false;
    // One at a time: what became of the last one is found out before the next goes out.
    if (out.text) {
      if (out.tab !== tabId() && Date.now() < out.since + LOST_MS) {
        void showNotice("A note from another window is still on its way. What you typed stays here. Try again in a moment.", { title: "Not sent yet" });
        return false;
      }
      setBusy(true);
      const there = await look(out, "The note before this one got no answer.");
      setBusy(false);
      if (!there) return false;
    }
    const sent = { ...pressed, tab: tabId(), since: Date.now() };
    let going = false;
    take(() => {
      going = onItsWay = true;
      setOut(sent);
    });
    if (!going) {
      void showNotice("The text was changed while the Inbox was read, so it was not sent. Send it again.", { title: "Not sent yet" });
      return false;
    }
    setBusy(true);
    setSaved(null);
    setUnsure(false);
    try {
      const made = await captureToInbox(sent.text, "capture", sent.project || undefined);
      arrived(sent);
      savedAs(made.title);
      return true;
    } catch (err) {
      // A refusal saved nothing. After anything else it may have been saved, with only the answer lost.
      const why = `${(err as Error).message.replace(/\.$/, "")}.`;
      if (!(err instanceof ApiError && err.status < 500)) return await look(sent, why);
      putBack(sent, why);
      return false;
    } finally {
      onItsWay = false;
      setBusy(false);
    }
  }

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
    const [typed, value] = [text, text.trim()];
    if (!value) return;
    await sendNote({ text: value, project, titled: false }, (go) => setNote((now) => {
      const rest = left(now.text, typed);
      if (rest === null) return now;
      go();
      return { ...now, text: rest };
    }));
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
      // The brain-dump path: the same note, on the same way.
      const saved = await sendNote({ text: title.trim(), project, titled: true }, (go) => setItem((now) => {
        const rest = left(now.title, title);
        if (rest === null || now.kind !== kind) return now;
        go();
        return { ...blank, kind, title: rest };
      }));
      if (saved) done("/inbox");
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

  /** What is said of a note on its way, in both forms, and the line under the form that says it. */
  const onWay = out.text ? (unsure && !busy ? `It isn't known whether this was saved: “${out.text}”` : `Saving: “${out.text}”`) : null;
  const status = (words: string) => <p className="cm-sub" role="status">{words}</p>;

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
            {status(onWay ?? (saved ? `Saved to Inbox: ${saved}` : "Saves to Inbox as a note, not a task."))}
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
          {onWay ? status(onWay) : null}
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
