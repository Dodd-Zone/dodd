"use client";

// Process-inbox-item modal (frames 0116 and 0132). Contract hooks preserved:
// #process / #process-close. A brain-dump note becomes a task (POST
// /api/inbox/triage) or a typed item (POST /api/items/move-inbox). Nothing is
// written until the button is pressed. Then the dialog stays on the result:
// what was made, and the counts after the change (errata E5). The same note
// again (a stale list, a second tab, a double press) makes nothing more: the
// triage answers with the task it already became, and the dialog says so.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { moveInbox, triageInboxNote, type ProcessingCounts } from "@/lib/api-client";
import { useShellUI } from "@/components/shell/shell-context";
import { useModalFocus } from "@/lib/use-modal-focus";
import { showNotice } from "@/components/shell/AppDialog";
import { contentView } from "@/lib/content-model-client";
import { kindLabel } from "@/lib/kind-meta";
import { Select } from "@/components/primitives/Select";
import { useTyped } from "@/lib/typed-text";

const TASK = "@task";

/** What the dialog reports once the note is processed. */
interface Result {
  what: "task" | "item";
  /** What a person reads (CSA-12 or T-0042), and the id behind it. */
  key: string;
  id: string;
  title: string;
  href: string;
  counts: ProcessingCounts;
  /** The note had already been processed: nothing was created this time. */
  repeated: boolean;
  /** Processed before, but the task it became has since been deleted: there is nothing to open. */
  gone: boolean;
}

// An inbox item can be filed as any capturable kind except another inbox item.
const processKinds = () => contentView().captureKinds.filter((k) => k !== "inbox-item");

interface Typed {
  toKind: string;
  domainPick: string;
  toSlug: string;
  title: string | null;
}
const NOTHING: Typed = { toKind: TASK, domainPick: "", toSlug: "", title: null };

export function ProcessModal() {
  const { processOpen, processId, closeProcess, fireRefresh } = useShellUI();
  // Kept for each note until it is processed or cancelled. Without a title of your own it is the note's.
  const [typed, setTyped] = useTyped<Typed>(`process:${processId}`, NOTHING);
  const { toKind, domainPick, toSlug } = typed;
  const change = (part: Partial<Typed>) => setTyped((now) => ({ ...now, ...part }));
  /** The note whose request is on its way: another one can be opened meanwhile. */
  const [sending, setSending] = useState<string | null>(null);
  const busy = processId !== null && sending === processId;
  const shown = useRef<string | null>(null);
  shown.current = processOpen ? processId : null;
  const [noteTitle, setNoteTitle] = useState("");
  const taskTitle = typed.title ?? noteTitle;
  const [original, setOriginal] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const dialogRef = useModalFocus<HTMLDivElement>(processOpen, closeProcess);

  useEffect(() => {
    if (!processOpen) return;
    setNoteTitle("");
    setOriginal(null);
    setResult(null);
    // The note's own words, for the preview and the task title.
    let cancelled = false;
    fetch("/api/inbox")
      .then((r) => r.json())
      .then((d: { notes?: { id: string; title: string; text: string }[] }) => {
        const note = d.notes?.find((n) => n.id === processId);
        if (cancelled || !note) return;
        setOriginal(note.text);
        setNoteTitle(note.title);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [processOpen, processId]);

  if (!processOpen) return null;

  const domains = contentView().captureDomains[toKind];
  const domain = domains?.includes(domainPick) ? domainPick : domains?.[0];

  const asTask = toKind === TASK;

  async function submit() {
    if (!processId || !toKind || busy || (asTask && !taskTitle.trim())) return;
    setSending(processId);
    // An answer that comes when another note is open is not shown in its dialog.
    const report = (made: Result) => { if (shown.current === processId) setResult(made); };
    try {
      if (asTask) {
        const r = await triageInboxNote(processId, taskTitle.trim());
        const t = r.tasks[0];
        report({ what: "task", key: t?.key ?? t?.id ?? "", id: t?.id ?? "", title: t?.title ?? taskTitle.trim(), href: t ? `/tasks?task=${encodeURIComponent(t.id)}` : "/tasks", counts: r.counts, repeated: Boolean(r.repeated), gone: !t });
      } else {
        const r = await moveInbox({
          id: processId,
          toKind,
          toSlug: toSlug.trim() || undefined,
          ...(domains ? { toDomain: domain } : {}),
        });
        report({ what: "item", key: r.id, id: r.id, title: kindLabel(toKind), href: `/library?item=${encodeURIComponent(r.id)}`, counts: r.counts, repeated: false, gone: false });
      }
      setTyped(NOTHING);
      fireRefresh();
    } catch (err) {
      void showNotice((err as Error).message, { title: asTask ? "Could not create the task" : "Move failed" });
    } finally {
      setSending((now) => (now === processId ? null : now));
    }
  }

  return (
    <div
      id="process"
      ref={dialogRef}
      className="modal-backdrop modal-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="process-title"
      aria-describedby="process-sub"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeProcess();
      }}
    >
      <form className="modal cm" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="capture-header">
          <div>
            <strong id="process-title" className="cm-title">{result ? "Processed" : "Process brain-dump note"}</strong>
            <span id="process-sub" className="cm-sub">
              {result ? (result.gone ? "Already processed, and its task no longer exists" : result.repeated ? "Already processed: nothing was created again" : result.what === "task" ? "The note is out of the brain dump and is now a task" : "The note is out of the brain dump") : asTask ? "Creates one task. Nothing is made until you press Create task." : "Moves the note out of the brain dump. No task is created."}
            </span>
          </div>
          <button type="button" className="icon-btn" id="process-close" aria-label="Close" title="Close (Esc)" onClick={closeProcess}>
            ×
          </button>
        </div>
        {result ? (
          <div className="capture-body" id="process-body" data-state="processed" role="status">
            <p className="cm-counts" data-testid="process-counts">
              Brain dump <b>{result.counts.inbox}</b> · Open tasks <b>{result.counts.openTasks}</b>
            </p>
            {result.gone ? null : (
              <div className="cm-fact">
                <span className="cm-fact-label">{result.what === "task" ? "Display key" : "Created"}</span>
                <span className="cm-fact-value">{result.key}</span>
              </div>
            )}
            {result.what === "task" && !result.gone && result.id !== result.key ? (
              <div className="cm-fact">
                <span className="cm-fact-label">Internal ID</span>
                <span className="cm-fact-value">{result.id}</span>
              </div>
            ) : null}
            <div className="cm-fact">
              <span className="cm-fact-label">Source</span>
              <span className="cm-fact-value">{processId}</span>
            </div>
            {result.gone ? (
              <p className="cm-note">This note had already been processed into a task that has since been deleted (it is in the trash, Tasks, Settings, Trash). Nothing was created, and the counts above did not change.</p>
            ) : result.repeated ? (
              <p className="cm-note">This note had already been processed, so the task it became is shown and the counts above did not change.</p>
            ) : null}
          </div>
        ) : (
          <div className="capture-body" id="process-body">
            <div className="cm-fact" id="process-source">
              <span className="cm-fact-label">{original !== null ? "Original captured text" : "Source"}</span>
              <span className="cm-fact-value cm-original">{original ?? processId}</span>
            </div>
            <label>
              Process as
              <Select
                id="process-kind"
                aria-label="Process as"
                value={toKind}
                options={[{ value: TASK, label: "Task" }, ...processKinds().map((k) => ({ value: k, label: kindLabel(k) }))]}
                onChange={(kind) => change({ toKind: kind })}
                autoFocus
              />
            </label>
            {asTask ? (
              <label>
                Task title
                <input id="process-title-input" type="text" autoComplete="off" value={taskTitle} onChange={(e) => change({ title: e.target.value })} />
              </label>
            ) : (
              <>
                {domains && (
                  <label id="process-domain-row">
                    Domain
                    <Select id="process-domain" aria-label="Domain" value={domain} options={domains.map((d) => ({ value: d, label: d }))} onChange={(domain) => change({ domainPick: domain })} />
                  </label>
                )}
                <label>
                  Slug (optional — defaults to filename)
                  <input id="process-slug" type="text" placeholder="kebab-case-slug" autoComplete="off" value={toSlug} onChange={(e) => change({ toSlug: e.target.value })} />
                </label>
              </>
            )}
          </div>
        )}
        <div className="capture-footer">
          <span className="cm-foot-note">{result ? "" : "Opening this does not change the note"}</span>
          <div className="cm-actions">
            {result ? (
              <>
                <button type="button" id="process-cancel" className="btn" onClick={closeProcess}>
                  Close
                </button>
                {result.gone ? null : (
                  <Link id="process-open" className="c-btn c-btn--open" href={result.href} onClick={closeProcess}>
                    {result.what === "task" ? `Open ${result.key}` : "Open the item"}
                  </Link>
                )}
              </>
            ) : (
              <>
                <button type="button" id="process-cancel" className="btn" onClick={() => { setTyped(NOTHING); closeProcess(); }}>
                  Cancel
                </button>
                <button type="submit" id="process-submit" className="btn primary" disabled={!toKind || (asTask && !taskTitle.trim())} aria-disabled={busy || undefined}>
                  {busy ? "Working…" : asTask ? "Create task" : "File item"}
                </button>
              </>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
