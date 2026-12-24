"use client";

// The Feedback dialog (frame 0067): write a report about Dodd and keep it in the workspace. Nothing is
// sent. It stands in the shell, so what was typed stays while it is closed; the texts also survive a
// reload and are the same in another tab (lib/typed-text.ts) until the report is kept or "Cancel" gives
// them up, which asks first. The picture stays until the page is reloaded. Browser tests: e2e/specs/39-feedback.spec.mjs.

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { Button, ChoiceChips, Dialog, Field, FileButton, InlineAlert, InlineConfirm, Textarea } from "@dodd/ui";
import { Icon } from "@dodd/ui/icons/react";
import { notKnown } from "@/components/page/away";
import { leave } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { FEEDBACK_KIND_NAMES } from "@/lib/feedback-words";
import { aboutOf, detailsText, draftOf, emptyDraft, isTyped, type DetailsFrom, type FeedbackDraft } from "@/lib/feedback-draft";
import type { NavDestination } from "@/lib/nav";
import { recentErrors } from "@/lib/page-errors";
import { answeredWith } from "@/lib/pages/words";
import { afterSending, useTyped } from "@/lib/typed-text";
import { lastOutsideFocus } from "@/lib/use-modal-focus";

const KINDS = Object.entries(FEEDBACK_KIND_NAMES).map(([value, label]) => ({ value, label }));
// The limits of the store (@dodd/tasks/feedback), said here before a send that would be refused.
const TEXT_MAX = 5000;
const DETAILS_MAX = 50_000;
const IMAGE_MAX = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const tooLong = (text: string, max: number) => (text.length > max ? `Shorten this to ${max.toLocaleString("en")} characters. It has ${text.length.toLocaleString("en")}.` : undefined);

interface Picture {
  name: string;
  bytes: number;
  url: string;
}

const dataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** The picture of a chosen file, or why it is refused. */
async function readPicture(file: File): Promise<Picture | string> {
  if (!IMAGE_TYPES.includes(file.type)) return `${file.name} is not a PNG, JPEG or WebP image. Choose one of these.`;
  if (file.size > IMAGE_MAX) return `${file.name} is ${size(file.size)}. An image may be at most 5 MB.`;
  try {
    (await createImageBitmap(file)).close();
    return { name: file.name, bytes: file.size, url: await dataUrl(file) };
  } catch {
    return `${file.name} could not be read as an image. Choose another one.`;
  }
}

const NOTHING = emptyDraft(null);

export function FeedbackDialog({ from, nav, onClose }: {
  /** The address it was opened from; null: closed. */
  from: string | null;
  nav: NavDestination[];
  onClose: () => void;
}) {
  const open = from !== null;
  const router = useRouter();
  // What holds something of the owner's is kept by useTyped; `fresh` is the form before that, and never holds text.
  const [saved, setSaved] = useTyped<FeedbackDraft>("feedback", NOTHING);
  const [fresh, setFresh] = useState<FeedbackDraft>(NOTHING);
  const held = draftOf(saved);
  const draft = held && isTyped(held) ? held : fresh;
  const [picture, setPicture] = useState<Picture | null>(null);
  /** The picture as of the last choice, which may still be read: keeping the report waits for it. */
  const latest = useRef<Promise<Picture | null>>(Promise.resolve(null));
  const [discarding, setDiscarding] = useState(false);
  const [context, setContext] = useState<DetailsFrom | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const happened = useRef<HTMLTextAreaElement>(null);
  const expected = useRef<HTMLTextAreaElement>(null);
  const technical = useRef<HTMLTextAreaElement>(null);
  const formId = useId();
  const shown = useRef(open);
  shown.current = open;
  const wasOpen = useRef(false);
  const sending = useRef(false);

  // Every opening: what was typed stays, else the form starts with the page it is opened from. It has that page from the first
  // drawing on, so it is put there while drawing: a letter typed at once, before an effect has run, would keep a form without it.
  const [openedFrom, setOpenedFrom] = useState<string | null>(null);
  if (from !== openedFrom) {
    setOpenedFrom(from);
    // A picture that waits keeps its page; a kind chosen before any word stays chosen.
    if (from !== null && !picture) setFresh((now) => ({ ...emptyDraft(aboutOf(from, nav)), kind: now.kind }));
  }

  useEffect(() => {
    if (from === null) return;
    setErrors(recentErrors());
    setFailed(null);
    setRefused(null);
    setAsked(false);
    setDiscarding(false);
    let live = true;
    fetch("/api/feedback/context", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<DetailsFrom>) : null))
      .then((got) => { if (live && got) setContext(got); })
      .catch(() => {});
    return () => { live = false; };
    // Only an opening starts it: a picture or new pages of the menu do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from]);

  // A row of the palette that opened it is gone by now: the focus goes back to what opened the palette.
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const soon = setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) lastOutsideFocus()?.focus();
    });
    return () => clearTimeout(soon);
  }, [open]);

  const change = (more: Partial<FeedbackDraft>) => {
    setFailed(null);
    const next = { ...draft, ...more };
    const typed = isTyped(next);
    setSaved(typed ? next : NOTHING);
    setFresh(typed ? { ...emptyDraft(next.about), kind: next.kind, detached: next.detached } : next);
  };
  const holdPicture = (next: Promise<Picture | null>) => {
    latest.current = next;
    void next.then((got) => { if (latest.current === next) setPicture(got); });
  };
  const clear = () => {
    setSaved(NOTHING);
    setFresh(NOTHING);
    holdPicture(Promise.resolve(null));
  };

  const about = draft.detached || !draft.about.page ? null : draft.about;
  const details = draft.details ?? detailsText(context, about?.page ?? null, errors);
  const happenedError = asked && !draft.happened.trim() ? "Write what happened." : tooLong(draft.happened, TEXT_MAX);

  const pick = (chosen: File) => {
    if (sending.current) return;
    setFailed(null);
    const before = latest.current;
    const read = readPicture(chosen);
    const next = read.then((got) => (typeof got === "string" ? before : got));
    holdPicture(next);
    void read.then((got) => { if (latest.current === next) setRefused(typeof got === "string" ? got : null); });
  };

  // An image in the clipboard is taken as a chosen one; pasted text goes where it was pasted.
  const onPaste = (e: ClipboardEvent<HTMLFormElement>) => {
    const file = e.clipboardData.files[0];
    if (!file || e.clipboardData.getData("text/plain")) return;
    e.preventDefault();
    pick(file);
  };

  const keep = async (event: FormEvent) => {
    event.preventDefault();
    setAsked(true);
    if (!draft.happened.trim()) return happened.current?.focus();
    const long = tooLong(draft.happened, TEXT_MAX) ? happened : tooLong(draft.expected, TEXT_MAX) ? expected : tooLong(details, DETAILS_MAX) ? technical : null;
    if (long) return long.current?.focus();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailed(null);
    let why: string | null = null;
    let advice = "";
    let made: string | undefined;
    let unknown = false;
    const image = await latest.current;
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: draft.kind,
          happened: draft.happened,
          expected: draft.expected,
          page: about?.page ?? null,
          record: about?.record ?? null,
          details,
          image: image ? { data: image.url.slice(image.url.indexOf(",") + 1) } : null,
        }),
      });
      const answer = (await res.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (res.ok) made = answer?.id;
      else why = answer?.error ?? answeredWith(res.status);
      // The route says what failed; what to do about it is said here.
      if (res.status === 500) advice = " Check that the workspace folder can be written, then try again.";
    } catch {
      unknown = true;
      why = "It isn't known whether the report was kept.";
    }
    sending.current = false;
    setBusy(false);
    if (why === null) {
      // Another tab may have typed on meanwhile: that is another report, and it stays.
      setSaved(afterSending(draft, NOTHING));
      setFresh(NOTHING);
      holdPicture(Promise.resolve(null));
      if (shown.current) onClose();
      if (location.pathname === "/system") router.refresh(); // the list of reports may be open: it is read with the new one
      const to = made && `/system?tab=feedback&report=${made}`;
      toast("Feedback kept", to ? { action: { label: "Open", onSelect: () => leave(() => router.push(to)) } } : {});
      return;
    }
    if (shown.current) setFailed(unknown ? notKnown(why, "", true) : `${why} Your text is still here.${advice}`);
    else toast(`${unknown ? notKnown(why) : `Feedback was not kept: ${why}${advice}`} Your text is still in Feedback.`, { tone: "error" });
  };

  const onKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.currentTarget.requestSubmit();
  };

  const give = () => {
    // While it is being sent there is nothing to give up any more: then it only closes.
    if (!sending.current) clear();
    onClose();
  };

  if (!open) return null;
  return (
    <Dialog
      className="dodd-feedback"
      title="Feedback"
      start={happened}
      onClose={onClose}
      footer={
        <>
          {failed ? <InlineAlert tone="error" text={failed} /> : null}
          <div data-part="buttons">
            {(isTyped(draft) || picture) && !busy ? (
              <InlineConfirm
                question={isTyped(draft) ? "Discard what you typed?" : "Discard the image?"}
                confirmLabel="Discard"
                cancelLabel="Keep editing"
                tone="destructive"
                open={discarding}
                onOpenChange={setDiscarding}
                trigger={<Button variant="quiet">Cancel</Button>}
                onConfirm={give}
              />
            ) : (
              <Button variant="quiet" onClick={give}>Cancel</Button>
            )}
            {discarding ? null : <Button variant="primary" type="submit" form={formId} busy={busy} busyLabel="Keeping…">Keep in workspace</Button>}
          </div>
        </>
      }
    >
      <form id={formId} onSubmit={(e) => void keep(e)} onKeyDown={onKey} onPaste={onPaste} noValidate>
        <Field label="Kind" group>
          <ChoiceChips options={KINDS} value={draft.kind} onValueChange={(kind) => change({ kind: kind as FeedbackDraft["kind"] })} />
        </Field>
        <Field label="What happened" error={happenedError}>
          <Textarea ref={happened} rows={3} value={draft.happened} readOnly={busy} onChange={(e) => change({ happened: e.target.value })} />
        </Field>
        <Field label="What you expected" error={tooLong(draft.expected, TEXT_MAX)}>
          <Textarea ref={expected} rows={2} value={draft.expected} readOnly={busy} onChange={(e) => change({ expected: e.target.value })} />
        </Field>
        {about ? (
          <div data-part="attached" role="group" aria-label="Attached">
            <span data-part="heading">Attached</span>
            <span data-part="item">
              <Icon name="file-text" />
              <span data-part="what">Page and record</span>
              <span data-part="name" dir="auto">{about.name}</span>
              <Button variant="quiet" icon="x" label="Remove page and record" onClick={() => { change({ detached: true }); happened.current?.focus(); }} />
            </span>
          </div>
        ) : null}
        <div data-part="image">
          {picture ? (
            <span data-part="item">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={picture.url} alt="Your image" />
              <span data-part="name" dir="auto">{picture.name}</span>
              <span data-part="what">{size(picture.bytes)}</span>
              <Button variant="quiet" icon="x" label="Remove image" onClick={() => { holdPicture(Promise.resolve(null)); happened.current?.focus(); }} />
            </span>
          ) : null}
          <FileButton icon="photo-plus" accept={IMAGE_TYPES.join(",")} inputLabel="Image file" onFile={pick}>
            {picture ? "Replace image" : "Upload image"}
          </FileButton>
          {refused ? <span data-part="refused" role="alert">{refused}</span> : null}
        </div>
        <Field label="Technical details" help="Change or delete anything you don't want to keep." error={tooLong(details, DETAILS_MAX)}>
          <Textarea ref={technical} mono rows={8} dir="ltr" spellCheck={false} value={details} readOnly={busy} onChange={(e) => change({ details: e.target.value })} />
        </Field>
        <p data-part="note">This report stays in this workspace. Nothing is sent.</p>
      </form>
    </Dialog>
  );
}
