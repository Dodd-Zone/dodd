"use client";

// Capture (frame 0068): one box for a note that goes to the Inbox (POST /api/inbox). It opens from the top bar, the phone's Capture tab, the
// n key and the palette, in the middle of a wide window and as a sheet on a phone. Ctrl+Enter or "Save" sends it; a toast then leads to the
// note. Closing keeps what is typed, also over a reload, until it is saved or cleared. A note on its way is noted until the answer says
// that it is saved. Where no answer came, the Inbox's list says whether it was; while that can't be read, the dialog says that it isn't
// known and looks again before it sends anything, so the same words are never sent twice. Where the box holds more than the note that
// turns out to be saved, it says that these words are not saved yet and waits for another "Save".

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog, InlineAlert, Textarea } from "@dodd/ui";
import { ApiError, captureToInbox } from "@/lib/tasks-client";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { useShellUI } from "@/components/shell/shell-context";
import { leave } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { LOST_MS, tabId, useTyped } from "@/lib/typed-text";
import { isAway, notAnswering } from "@/components/page/away";
import { reasonOf } from "@/components/page/record-context";
import { lastOutsideFocus } from "@/lib/use-modal-focus";

const NO_NOTE = { text: "" };
/** A note on its way: what was sent, from which tab and since when. */
const NONE_OUT = { text: "", tab: "", since: 0 };
type Sent = typeof NONE_OUT;
/** A note of this window is being sent or looked for. One that a reload has cut off is on no way any more. */
let onItsWay = false;
/** How far the browser's clock may be ahead of the workspace's. */
const CLOCKS_MS = 60_000;
/** The last look into the Inbox got no answer at all. */
let silent = false;
const NO_ANSWER = "No answer came.";
/** `why`: what the dashboard said about the note itself. That nothing answers is said once. */
const unknown = (why = "") => `${why && !isAway(why) && !(silent && why === NO_ANSWER) ? `${why} ` : ""}It isn't known whether the note was saved${silent ? `. ${notAnswering(true)} Then` : ", and the Inbox can't be read. Your text is kept here. To try again,"} press Save: the Inbox is read first.`;
const ELSEWHERE = "Another window has just sent a note. Look at the text here, then press Save again.";
const EARLIER = "The earlier note is saved. The text here is not saved yet: press Save to add it as another note.";
const FOUND = "The earlier note is saved.";
/** Good to know, and no error. */
const isNews = (said: string | null) => said === EARLIER || said === FOUND;
const isSame = (a: Sent, b: Sent) => a.tab === b.tab && a.since === b.since;
/** How long the Inbox's list may take before it counts as unreadable. */
const LOOK_MS = 15_000;
/** How long a note may be on its way: shorter than another window waits for it (LOST_MS). */
const SEND_MS = 30_000;
/** Why a note was not saved, as one or two sentences. A status without words is what a server in between answers. */
const whyOf = (err: unknown) =>
  err instanceof DOMException ? NO_ANSWER : err instanceof ApiError && err.wordless ? `The dashboard could not save the note: it answered with an error (${err.status}).` : `${(err instanceof TypeError ? notAnswering(false) : reasonOf(err)).replace(/\.$/, "")}.`;

interface Listed { id: string; title: string; text: string; captured: string }
/** Words without what the Inbox lays out in its own way: line ends, the "#" of a heading and the ":" after a name. */
const words = (s: string) => s.replace(/[\s#:]+/g, "");
/** Whether a note of the list is the one that was sent: captured since, with the same words. */
function isSent(note: Listed, sent: Sent): boolean {
  if (!(Date.parse(note.captured) >= sent.since - CLOCKS_MS)) return false;
  const [all, title, typed] = [words(note.text), words(note.title), words(sent.text)];
  // As typed; with the name before it, where the text begins with that name; under a heading, which stands twice.
  return all === typed || words(note.title + note.text) === typed || all === title + typed;
}

/** The note of the Inbox that was sent, `null` if the Inbox does not have it, `undefined` if the Inbox can't be read. */
async function look(sent: Sent): Promise<Listed | null | undefined> {
  const res = await fetch("/api/inbox", { cache: "no-store", signal: AbortSignal.timeout(LOOK_MS) }).catch(() => null);
  silent = !res;
  const list = res?.ok ? ((await res.json().catch(() => null)) as { notes?: Listed[] } | null) : null;
  return list?.notes ? (list.notes.find((note) => isSent(note, sent)) ?? null) : undefined;
}

export function CaptureModal() {
  const { captureOpen, closeCapture, fireRefresh } = useShellUI();
  const router = useRouter();
  const [{ text }, setNote] = useTyped("capture", NO_NOTE);
  const [out, setOut] = useTyped("capture-out", NONE_OUT);
  /** What the button says while nothing can be typed. */
  const [busy, setBusy] = useState<"Saving…" | "Checking…" | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [again, lookAgain] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  // What stands in the box now, also for an answer that comes later.
  const typed = useRef(text);
  typed.current = text;
  // An answer can come after the dialog was closed.
  const open = useRef(captureOpen);
  useEffect(() => { open.current = captureOpen; }, [captureOpen]);

  // A row of the palette that opened it is gone by now: the focus goes back to what opened the palette.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (captureOpen) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const soon = setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) lastOutsideFocus()?.focus();
    });
    return () => clearTimeout(soon);
  }, [captureOpen]);

  /** Said in the dialog, or where that is closed in a toast. */
  function fail(why: string) {
    if (open.current) setFailed(why);
    else toast(`Capture: ${why}`, { tone: "error" });
  }

  /** This note is on its way no more. Another window may have sent a newer one since: that one stays noted. */
  const arrived = (sent: Sent) => setOut((now) => (isSame(now, sent) ? NONE_OUT : now));

  /**
   * The note is in the Inbox and the toast leads to it. The box is empty again and the dialog closes, unless something else stands there.
   * `asked`: somebody pressed Save for it. A dialog that was only opened stays, for the next note.
   */
  function saved(id: string, sent: Sent, asked = true) {
    arrived(sent);
    setNote((now) => (now.text.trim() === sent.text ? NO_NOTE : now));
    const more = typed.current.trim() !== "" && typed.current.trim() !== sent.text;
    setFailed(more ? EARLIER : !asked && open.current ? FOUND : null);
    if (open.current && !more && asked) closeCapture();
    fireRefresh();
    void refreshWhenBack(router);
    const to = `/inbox?note=${encodeURIComponent(id)}`;
    // The page behind may hold something typed: then it asks first.
    toast("Saved to Inbox", { action: { label: "Open", onSelect: () => leave(() => router.push(to), new URL(to, window.location.href)) } });
  }

  /** What became of a note without an answer. False: it isn't known, so nothing else may be sent. */
  async function settle(sent: Sent, why: string, asked = true): Promise<boolean> {
    const found = await look(sent);
    if (found === undefined) {
      fail(unknown(why));
      return false;
    }
    if (found) saved(found.id, sent, asked);
    else {
      arrived(sent);
      // An empty box gets the words back: they may be kept nowhere else.
      setNote((now) => (now.text.trim() ? now : { text: sent.text }));
      fail(`${why} It is not among the waiting notes of the Inbox. Your text is still here.`);
    }
    return true;
  }

  // A note that no answer came for, and that nothing here waits for: looked for when this window comes, and again when the dialog opens.
  useEffect(() => {
    if (!out.text || onItsWay) return;
    const wait = out.tab === tabId() ? 0 : out.since + LOST_MS - Date.now();
    if (wait > 0) {
      const later = setTimeout(() => lookAgain((n) => n + 1), wait);
      return () => clearTimeout(later);
    }
    onItsWay = true;
    setBusy("Checking…");
    void settle(out, NO_ANSWER, false).finally(() => {
      onItsWay = false;
      setBusy(null);
    });
  }, [captureOpen, out.since, again]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each occasion

  async function save() {
    const value = text.trim();
    if (!value) {
      setFailed("Write something first.");
      box.current?.focus();
      return;
    }
    if (onItsWay) return;
    if (out.text && out.tab !== tabId() && Date.now() < out.since + LOST_MS) return fail("A note from another window is still on its way. Try again in a moment.");
    onItsWay = true;
    setBusy("Saving…");
    setFailed(null);
    try {
      // One at a time: what became of the last one is found out before the next goes out.
      if (out.text) {
        const found = await look(out);
        if (found === undefined) return fail(unknown());
        // Saved after all: if that was not these words, they wait for another "Save".
        if (found) return saved(found.id, out);
      }
      const sent = { text: value, tab: tabId(), since: Date.now() };
      // Another window may have sent a note while the Inbox was read, perhaps this one: the text is the same in both.
      let free = false;
      setOut((now) => ((free = isSame(now, out)) ? sent : now));
      if (!free) return fail(ELSEWHERE);
      try {
        const made = await captureToInbox(value, "capture", AbortSignal.timeout(SEND_MS));
        // An answer without the note's id says nothing about it: the Inbox is asked, as when no answer came.
        if (!made?.id) throw new Error("The dashboard's answer could not be read.");
        saved(made.id, sent);
      } catch (err) {
        const why = whyOf(err);
        // A refusal saved nothing. After anything else it may have been saved, with only the answer lost.
        if (err instanceof ApiError && err.status < 500) {
          arrived(sent);
          fail(`${why} Your text is still here.`);
        } else await settle(sent, why);
      }
    } finally {
      onItsWay = false;
      setBusy(null);
    }
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void save();
  };

  if (!captureOpen) return null;
  const close = () => {
    setFailed(null);
    closeCapture();
  };
  return (
    <Dialog
      id="capture"
      className="dodd-capture"
      title="Capture"
      start={box}
      onClose={close}
      footer={
        <>
          {failed && !isNews(failed) ? <InlineAlert tone="error" text={failed} /> : null}
          {/* There all the time, so that a screen reader says the news when it comes: an error says itself, this note does not. */}
          <div data-part="news" role="status">{failed && isNews(failed) ? <InlineAlert tone="info" text={failed} /> : null}</div>
          <p data-part="note">Saved to the Inbox. If you close without saving, the text stays here.</p>
          <div data-part="buttons">
            <Button id="capture-submit" variant="primary" busy={busy !== null} busyLabel={busy ?? "Saving…"} onClick={() => void save()}>Save</Button>
          </div>
        </>
      }
    >
      <Textarea
        ref={box}
        id="capture-text"
        aria-label="Note"
        placeholder="What is on your mind?"
        rows={8}
        value={text}
        readOnly={busy !== null}
        onChange={(e) => { const typed = e.target.value; setFailed(null); setNote({ text: typed }); }}
        onKeyDown={onKey}
      />
    </Dialog>
  );
}
