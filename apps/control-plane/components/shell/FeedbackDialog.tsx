"use client";

// The Feedback dialog (frame 0067): write a report about Dodd and keep it in the workspace. Nothing is
// sent. It stands in the shell, so what was typed stays while it is closed; the texts also survive a
// reload (localStorage) until the report is kept or "Cancel" gives them up. The picture stays until the
// page is reloaded. Browser tests: e2e/specs/39-feedback.spec.mjs.

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button, ChoiceChips, Dialog, Field, FileButton, InlineAlert, Textarea } from "@dodd/ui";
import { Icon } from "@dodd/ui/icons/react";
import { toast } from "@/components/shell/ToastHost";
import { FEEDBACK_KIND_NAMES } from "@/lib/feedback-words";
import { aboutOf, detailsText, DRAFT_KEY, emptyDraft, isTyped, readDraft, type DetailsFrom, type FeedbackDraft } from "@/lib/feedback-draft";
import type { NavDestination } from "@/lib/nav";
import { recentErrors } from "@/lib/page-errors";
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

/** Where the draft is kept. A browser that keeps nothing still holds it while the page is open. */
function store(draft: FeedbackDraft | null): void {
  try {
    if (draft && isTyped(draft)) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage is blocked or full */
  }
}
function stored(): FeedbackDraft | null {
  try {
    return readDraft(localStorage.getItem(DRAFT_KEY));
  } catch {
    return null;
  }
}

export function FeedbackDialog({ from, nav, onClose }: {
  /** The address it was opened from; null: closed. */
  from: string | null;
  nav: NavDestination[];
  onClose: () => void;
}) {
  const open = from !== null;
  const [draft, setDraft] = useState<FeedbackDraft>(() => emptyDraft(null));
  const [picture, setPicture] = useState<Picture | null>(null);
  const [context, setContext] = useState<DetailsFrom | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const happened = useRef<HTMLTextAreaElement>(null);
  const formId = useId();
  const shown = useRef(open);
  shown.current = open;
  const wasOpen = useRef(false);
  const sending = useRef(false);

  // Every opening: what was typed stays, else the form starts with the page it is opened from.
  useEffect(() => {
    if (from === null) return;
    setErrors(recentErrors());
    setFailed(null);
    setRefused(null);
    setAsked(false);
    setDraft((held) => {
      if (isTyped(held) || picture) return held;
      return stored() ?? emptyDraft(aboutOf(from, nav));
    });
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
    setDraft((held) => {
      const next = { ...held, ...more };
      store(next);
      return next;
    });
  };
  const clear = () => {
    store(null);
    setDraft(emptyDraft(null));
    setPicture(null);
  };

  const about = draft.detached ? null : draft.about;
  const details = draft.details ?? detailsText(context, about?.page ?? null, errors);
  const happenedError = asked && !draft.happened.trim() ? "Write what happened." : tooLong(draft.happened, TEXT_MAX);

  const pick = async (chosen: File) => {
    setFailed(null);
    if (!IMAGE_TYPES.includes(chosen.type)) return setRefused(`${chosen.name} is not a PNG, JPEG or WebP image. Choose one of these.`);
    if (chosen.size > IMAGE_MAX) return setRefused(`${chosen.name} is ${size(chosen.size)}. An image may be at most 5 MB.`);
    try {
      (await createImageBitmap(chosen)).close();
      setPicture({ name: chosen.name, bytes: chosen.size, url: await dataUrl(chosen) });
      setRefused(null);
    } catch {
      setRefused(`${chosen.name} could not be read as an image. Choose another one.`);
    }
  };

  const keep = async (event: FormEvent) => {
    event.preventDefault();
    setAsked(true);
    if (!draft.happened.trim()) return happened.current?.focus();
    if (sending.current || tooLong(draft.happened, TEXT_MAX) || tooLong(draft.expected, TEXT_MAX) || tooLong(details, DETAILS_MAX)) return;
    sending.current = true;
    setBusy(true);
    setFailed(null);
    let why: string | null = null;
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
          image: picture ? { data: picture.url.slice(picture.url.indexOf(",") + 1) } : null,
        }),
      });
      if (!res.ok) why = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `The dashboard answered ${res.status}.`;
    } catch {
      why = "The dashboard did not answer, so it is not known whether the report was kept.";
    }
    sending.current = false;
    setBusy(false);
    if (why === null) {
      clear();
      if (shown.current) onClose();
      toast("Feedback kept");
      return;
    }
    if (shown.current) setFailed(why);
    else toast(`Feedback was not kept: ${why} Your text is still in Feedback.`, { tone: "error" });
  };

  const onKey = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.currentTarget.requestSubmit();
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
          {failed ? <InlineAlert tone="error" text={`${failed} Your text is still here.`} /> : null}
          <div data-part="buttons">
            <Button
              variant="quiet"
              onClick={() => {
                // While it is being sent there is nothing to give up any more: then it only closes.
                if (!sending.current) clear();
                onClose();
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" type="submit" form={formId} busy={busy} busyLabel="Keeping…">Keep in workspace</Button>
          </div>
        </>
      }
    >
      <form id={formId} onSubmit={(e) => void keep(e)} onKeyDown={onKey} noValidate>
        <Field label="Kind" group>
          <ChoiceChips options={KINDS} value={draft.kind} onValueChange={(kind) => change({ kind: kind as FeedbackDraft["kind"] })} />
        </Field>
        <Field label="What happened" error={happenedError}>
          <Textarea ref={happened} rows={3} value={draft.happened} readOnly={busy} onChange={(e) => change({ happened: e.target.value })} />
        </Field>
        <Field label="What you expected" error={tooLong(draft.expected, TEXT_MAX)}>
          <Textarea rows={2} value={draft.expected} readOnly={busy} onChange={(e) => change({ expected: e.target.value })} />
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
              <Button variant="quiet" icon="x" label="Remove image" onClick={() => { setPicture(null); happened.current?.focus(); }} />
            </span>
          ) : null}
          <FileButton icon="photo-plus" accept={IMAGE_TYPES.join(",")} inputLabel="Image file" onFile={(chosen) => void pick(chosen)}>
            {picture ? "Replace image" : "Upload image"}
          </FileButton>
          {refused ? <span data-part="refused" role="alert">{refused}</span> : null}
        </div>
        <Field label="Technical details" help="Change or delete anything you don't want to keep." error={tooLong(details, DETAILS_MAX)}>
          <Textarea mono rows={8} dir="ltr" spellCheck={false} value={details} readOnly={busy} onChange={(e) => change({ details: e.target.value })} />
        </Field>
        <p data-part="note">This report stays in this workspace. Nothing is sent.</p>
      </form>
    </Dialog>
  );
}
