"use client";

// The Inbox page (frames 0115, 0116, 0132, 0157): the unprocessed brain-dump notes as a register, with the capture
// field above it, and the open note in an Inspector beside it (a sheet at 1240px and below, a full page with Back
// on a phone). Processing happens in that inspector: a preview that makes nothing, then the result with the counts
// after the change; a note that was processed before shows its result again, never a second task. Archiving moves
// the note out without making a task. Opening a note writes nothing. Pure of the data layer apart from the POSTs.

import Link from "next/link";
import { useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { closeDetail } from "@/lib/use-detail-param";
import { captureToInbox } from "@/lib/tasks-client";
import { SkippedNotes } from "@/components/inbox/SkippedNotes";
import { OpenCreated, ProcessPreview, ProcessResult, canSubmit, draftFor, outcomeOf, processNote, submitLabel, type ProcessDraft, type ProcessOutcome } from "@/components/inbox/NoteProcess";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import { useShellUI } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/Button";
import { Inspector } from "@/components/ui/Inspector";
import { PageHeading, RegisterLayout } from "@/components/ui/PageFrame";
import { EmptyBlock, ErrorBlock } from "@/components/ui/StateBlocks";
import { HowThisWorks } from "@/components/ui/HowThisWorks";
import { noteExcerpt, noteKey, noteStamp, noteStampZoned, type InboxNoteRow, type ProcessedNote } from "@/lib/inbox-notes";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";

const SHOWN_MAX = 200;
/** The note's file name ("2026-12-12-note-5.md"): what the inspector names it by, and what [[links]] and the Library use. */
const fileOf = (id: string) => id.replace(/^inbox\//, "");
/** The width above which the inspector sits beside the list (components/ui/Inspector.tsx): there, the first note is open by default. */
const BESIDE = "(min-width: 1241px)";

const href = (note: string | null, q: string) => {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (note) p.set("note", note);
  return p.size ? `/inbox?${p}` : "/inbox";
};

/** Where this page is in processing one note: the preview is open, or the result is in. Keyed by the note, so opening another note starts over. */
type Stage = { id: string; step: "preview"; draft: ProcessDraft } | { id: string; step: "done"; outcome: ProcessOutcome; note: InboxNoteRow | null };

export function InboxView({
  notes,
  total,
  query,
  open,
  missing,
  processed = null,
  skipped = [],
  error,
}: {
  notes: InboxNoteRow[];
  total: number;
  query: string;
  open: InboxNoteRow | null;
  missing: boolean;
  /** The note in the address was processed before: its result. */
  processed?: ProcessedNote | null;
  /** Ids of notes that could not be read. */
  skipped?: string[];
  error: string | null;
}) {
  const router = useRouter();
  const { registerRefresh } = useShellUI();
  const [busy, setBusy] = useState(false);
  // Capture times on the workspace's clock, whatever zone the browser is in (the server renders the same text).
  const zone = useWorkspaceZone();
  const [stage, setStage] = useState<Stage | null>(null);
  const [beside, setBeside] = useState(false);
  // The row just chosen, shown at once while the server answers with the note in the address (a press and a click need no wait).
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => registerRefresh(() => router.refresh()), [registerRefresh, router]);
  useEffect(() => setPicked(null), [open?.id, processed?.note, missing]);
  useEffect(() => {
    const q = window.matchMedia(BESIDE);
    const on = () => setBeside(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);

  const rows = notes.slice(0, SHOWN_MAX);
  // Beside the list the first note is open until another is chosen (the register + inspector layout); a note in the address wins.
  const pickedRow = picked ? (notes.find((n) => n.id === picked) ?? null) : null;
  const wantsOne = open === null && !processed && !missing && beside && rows.length > 0;
  const live = pickedRow ?? open ?? (wantsOne ? rows[0] : null);
  const here = live?.id ?? stage?.id ?? processed?.note ?? null;
  // What the inspector shows: the live note, or (after it left the Inbox) its result.
  const mine = stage && stage.id === here ? stage : null;
  const result: ProcessOutcome | null = mine?.step === "done" ? mine.outcome : !live && processed ? outcomeOf(processed) : null;
  const note = live ?? (mine?.step === "done" ? mine.note : null);
  const selected = live?.id ?? null;
  const isOpen = live !== null || result !== null;
  const title = note?.title ?? "";

  async function archive(n: InboxNoteRow) {
    const ok = await askConfirm(`"${n.title}" leaves the Inbox and no task is created. It is kept under inbox/triaged/ with the reason.`, { title: "Archive this note?", confirmLabel: "Archive" });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await fetch("/api/inbox/archive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ noteId: n.id, reason: "Archived from the Inbox without creating a task" }) });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || `HTTP ${r.status}`);
      // One navigation, never two (see create): off the note when the address names one, else a refresh.
      if (new URLSearchParams(window.location.search).has("note")) router.replace(href(null, query), { scroll: false });
      else router.refresh();
    } catch (e) {
      await showNotice((e as Error).message, { title: "Could not archive the note" });
    } finally {
      setBusy(false);
    }
  }

  async function create(n: InboxNoteRow, draft: ProcessDraft) {
    if (busy || !canSubmit(draft)) return;
    setBusy(true);
    try {
      const outcome = await processNote(n.id, draft);
      setStage({ id: n.id, step: "done", outcome, note: n });
      // The note leaves the Inbox: keep it in the address, so a reload shows the same result (processedNote on the server).
      // One navigation, never two: a refresh started right after a replace to the same address is dropped and leaves the list stale.
      const named = new URLSearchParams(window.location.search).get("note");
      if (named === n.id) router.refresh();
      // The default note was not in the address yet: push, or the list's own entry is lost and Close leaves the Inbox.
      else if (!named) router.push(href(n.id, query), { scroll: false });
      else router.replace(href(n.id, query), { scroll: false });
    } catch (e) {
      await showNotice((e as Error).message, { title: draft.kind === "@task" ? "Could not create the task" : "Move failed" });
    } finally {
      setBusy(false);
    }
  }

  // A row click: push from the list, replace from another note. Read from the live address at click time, so a
  // second click before the first lands does not count as moving between records that are not there yet.
  function openRow(e: MouseEvent<HTMLAnchorElement>, id: string) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setPicked(id);
    if (new URLSearchParams(window.location.search).has("note")) router.replace(href(id, query), { scroll: false });
    else router.push(href(id, query), { scroll: false });
  }

  function close() {
    setStage(null);
    setPicked(null);
    closeDetail(router, "note");
  }

  let actions: ReactNode;
  if (result) {
    actions = (
      <div className="ib-actions">
        <div className="ib-buttons">
          <Button variant="secondary" size="lg" onClick={close}>
            Close
          </Button>
          <OpenCreated outcome={result} />
        </div>
      </div>
    );
  } else if (live && mine?.step === "preview") {
    const draft = mine.draft;
    actions = (
      <div className="ib-actions">
        <div className="ib-buttons">
          <Button variant="secondary" size="lg" onClick={() => setStage(null)}>
            Cancel
          </Button>
          <Button variant="primary" size="lg" type="submit" form="ib-process-form" id="process-submit" disabled={busy || !canSubmit(draft)}>
            {submitLabel(draft, busy)}
          </Button>
        </div>
      </div>
    );
  } else if (live) {
    actions = (
      <div className="ib-actions">
        <p className="ib-effect">Opening a note changes nothing. Processing shows a preview first; archiving removes it from the Inbox without creating a task.</p>
        <div className="ib-buttons">
          <Button variant="secondary" size="lg" disabled={busy} onClick={() => void archive(live)}>
            Archive note
          </Button>
          <Button variant="open" size="lg" onClick={() => setStage({ id: live.id, step: "preview", draft: draftFor(live) })}>
            Process note
          </Button>
        </div>
      </div>
    );
  }

  return (
    <section aria-label="Inbox" className="jv-page ib-page">
      <PageHeading
        title="Inbox"
        sub={
          <>
            {total === 0 ? "Nothing waiting" : `${total} note${total === 1 ? "" : "s"}`} · <Link href="/inbound">Inbound</Link> is separate
          </>
        }
      />
      <HowThisWorks>
        Captured notes wait here until you process them into a task or another item, or delete them. Items from outside arrive in{" "}
        <Link href="/inbound">Inbound</Link>, which is separate.
      </HowThisWorks>
      {error ? (
        <ErrorBlock title="The Inbox could not be read" source="content/inbox/" className="ib-state">
          {error}
        </ErrorBlock>
      ) : (
        <>
          <SkippedNotes skipped={skipped} />
          <CapturePanel onSaved={() => router.refresh()} />
          <form className="ib-find" role="search" action="/inbox" method="get">
            <label htmlFor="ib-q">Search the Inbox</label>
            <input id="ib-q" name="q" type="search" defaultValue={query} placeholder="Search the Inbox" autoComplete="off" />
            <Button type="submit" variant="secondary">
              Search
            </Button>
            {query ? (
              <Link className="ib-clear" href="/inbox">
                Clear search
              </Link>
            ) : null}
          </form>
          {missing ? (
            <p role="status" className="ib-missing">
              That note is no longer in the Inbox: it was processed, archived or deleted.
            </p>
          ) : null}
          <RegisterLayout
            label="Inbox notes"
            list={
              rows.length ? (
                <>
                  <ul className="ib-list" aria-label={query ? `Notes matching "${query}"` : "Unprocessed notes"}>
                    {rows.map((n) => (
                      <li key={n.id} className="ib-row" data-selected={n.id === selected ? "true" : undefined}>
                        <span className="ib-row-key">{noteKey(n.id)}</span>
                        <time className="ib-row-when" dateTime={n.when} title={`Captured ${noteStampZoned(n.when, zone)}`}>
                          {noteStamp(n.when, zone)}
                        </time>
                        <Link href={href(n.id, query)} className="ib-row-title" aria-current={n.id === selected ? "true" : undefined} onClick={(e) => openRow(e, n.id)}>
                          {n.title}
                        </Link>
                        <span className="ib-row-text">{noteExcerpt(n)}</span>
                      </li>
                    ))}
                  </ul>
                  {notes.length > SHOWN_MAX ? <p className="ib-more">And {notes.length - SHOWN_MAX} more: narrow them with the search.</p> : null}
                </>
              ) : query ? (
                <EmptyBlock title={`No note matches "${query}"`} className="ib-state">
                  {total} note{total === 1 ? " is" : "s are"} in the Inbox. Search looks at the title and the text.
                </EmptyBlock>
              ) : (
                <EmptyBlock title="The Inbox is empty" className="ib-state">
                  Captured thoughts wait here until you process them into a task or another item, or archive them. Use Quick capture to add one.
                </EmptyBlock>
              )
            }
            inspector={
              <Inspector
                title={result ? "Processed note" : "Captured note"}
                meta={note ? `${fileOf(note.id)} · ${noteStampZoned(note.when, zone)}` : processed ? fileOf(processed.note) : undefined}
                open={isOpen}
                onClose={close}
                closeLabel="Back"
                actions={actions}
              >
                {result ? (
                  <>
                    {title ? <h3 className="ib-note-title">{title}</h3> : null}
                    <ProcessResult outcome={result} source={here ?? ""} />
                  </>
                ) : live ? (
                  <>
                    <h3 className="ib-note-title">{live.title}</h3>
                    {mine?.step === "preview" ? (
                      <ProcessPreview original={live.text} draft={mine.draft} onDraft={(draft) => setStage({ id: live.id, step: "preview", draft })} onSubmit={() => void create(live, mine.draft)} />
                    ) : (
                      <>
                        <p className="ib-label">Original captured text</p>
                        <div className="ib-text" tabIndex={0} role="region" aria-label="Original captured text">
                          {live.text}
                        </div>
                        <Link className="ib-edit" href={`/library?item=${encodeURIComponent(live.id)}`}>
                          Edit the note in the Library
                        </Link>
                      </>
                    )}
                  </>
                ) : null}
              </Inspector>
            }
          />
        </>
      )}
    </section>
  );
}

/** The capture field of frame 0115: one line saved straight into the Inbox (the same call as Quick capture). Hidden on a phone, where Capture is in the tab bar. */
function CapturePanel({ onSaved }: { onSaved: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    // Emptied as it is sent: typing on is a new note. A failure puts the note back in front of anything typed since.
    setText("");
    try {
      const note = await captureToInbox(value, "inbox");
      setSaved(note.title);
      onSaved();
    } catch (err) {
      setText((cur) => (cur.trim() ? `${value} ${cur}` : value));
      await showNotice(`${(err as Error).message} The note is back in the field: “${value}”`, { title: "Could not save the note" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="ib-capture" aria-label="Capture a note" onSubmit={(e) => void save(e)}>
      <div className="ib-capture-head">
        <strong>Quick capture</strong>
        <span>Adds an unprocessed Inbox note. It does not create a task.</span>
      </div>
      <div className="ib-capture-row">
        <label htmlFor="ib-capture-text">Capture a note, observation or follow-up</label>
        <input id="ib-capture-text" type="text" autoComplete="off" value={text} placeholder="Capture a note, observation or follow-up" onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          {busy ? "Saving…" : "Save to Inbox"}
        </Button>
      </div>
      {saved ? (
        <p role="status" className="ib-capture-saved">
          Saved to the Inbox: {saved}
        </p>
      ) : null}
    </form>
  );
}
