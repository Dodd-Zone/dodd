"use client";

// Processing one Inbox note, in the page itself (frames 0116 and 0132): a preview that creates nothing, then the
// result. Nothing is written until the one committing button is pressed. Then the inspector stays on what was
// made and the counts after the change (errata E5). The same note again (a stale list, a second tab, a double
// press) makes nothing more: the triage answers with the task it already became, and the result says so.
// The same operations as the shell's process dialog, which the Library's note editor still opens
// (components/shell/ProcessModal.tsx): POST /api/inbox/triage for a task, POST /api/items/move-inbox for another kind.

import Link from "next/link";
import { moveInbox, triageInboxNote, type ProcessingCounts } from "@/lib/api-client";
import { Select } from "@/components/primitives/Select";
import { contentView } from "@/lib/content-model-client";
import { kindLabel } from "@/lib/kind-meta";
import type { InboxNoteRow, ProcessedNote } from "@/lib/inbox-notes";

export const TASK = "@task";
/** The id of the preview form: the committing button sits in the inspector's footer and names it with `form`. */
export const PROCESS_FORM = "ib-process-form";

/** What the result reports once a note is processed. */
export interface ProcessOutcome {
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

export interface ProcessDraft {
  kind: string;
  title: string;
  slug: string;
  domain: string;
}

/** An inbox note can be filed as any capturable kind except another inbox note. */
const processKinds = () => contentView().captureKinds.filter((k) => k !== "inbox-item");

export const draftFor = (note: Pick<InboxNoteRow, "title">): ProcessDraft => ({ kind: TASK, title: note.title, slug: "", domain: "tech" });

export const canSubmit = (d: ProcessDraft) => d.kind !== TASK || d.title.trim() !== "";
export const submitLabel = (d: ProcessDraft, busy: boolean) => (busy ? "Working…" : d.kind === TASK ? "Create task" : "File item");

/** Make the task (or the typed item) from the note. Throws with the server's message when it cannot. */
export async function processNote(noteId: string, d: ProcessDraft): Promise<ProcessOutcome> {
  if (d.kind === TASK) {
    const r = await triageInboxNote(noteId, d.title.trim());
    const t = r.tasks[0];
    return { what: "task", key: t?.key ?? t?.id ?? "", id: t?.id ?? "", title: t?.title ?? d.title.trim(), href: t ? `/tasks?task=${encodeURIComponent(t.id)}` : "/tasks", counts: r.counts, repeated: Boolean(r.repeated), gone: !t };
  }
  const domains = contentView().captureDomains[d.kind];
  const domain = domains?.includes(d.domain) ? d.domain : domains?.[0];
  const r = await moveInbox({ id: noteId, toKind: d.kind, toSlug: d.slug.trim() || undefined, ...(domains ? { toIntelDomain: domain } : {}) });
  return { what: "item", key: r.id, id: r.id, title: kindLabel(d.kind), href: `/library?item=${encodeURIComponent(r.id)}`, counts: r.counts, repeated: false, gone: false };
}

/** The result of a note that was processed before this page was opened (a reload, a stale link). */
export function outcomeOf(p: ProcessedNote): ProcessOutcome {
  const t = p.tasks[0];
  return { what: "task", key: t?.key ?? t?.id ?? "", id: t?.id ?? "", title: t?.title ?? "", href: t ? `/tasks?task=${encodeURIComponent(t.id)}` : "/tasks", counts: p.counts, repeated: true, gone: !t };
}

/** The preview: the note as captured, what it will become, and the sentence that says nothing is made yet. */
export function ProcessPreview({ original, draft, onDraft, onSubmit }: { original: string; draft: ProcessDraft; onDraft: (d: ProcessDraft) => void; onSubmit: () => void }) {
  const asTask = draft.kind === TASK;
  const domains = contentView().captureDomains[draft.kind];
  const domain = domains?.includes(draft.domain) ? draft.domain : domains?.[0];
  return (
    <form
      id={PROCESS_FORM}
      className="ib-process"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <p className="ib-label">Original captured text</p>
      <div className="ib-text ib-text--short" tabIndex={0} role="region" aria-label="Original captured text">
        {original}
      </div>
      <div className="ib-field">
        <label htmlFor="ib-process-kind">Process as</label>
        <Select id="ib-process-kind" aria-label="Process as" value={draft.kind} options={[{ value: TASK, label: "Task" }, ...processKinds().map((k) => ({ value: k, label: kindLabel(k) }))]} onChange={(kind) => onDraft({ ...draft, kind })} />
      </div>
      {asTask ? (
        <div className="ib-field">
          <label htmlFor="ib-process-title">Resulting task title</label>
          <input id="ib-process-title" type="text" autoComplete="off" value={draft.title} onChange={(e) => onDraft({ ...draft, title: e.target.value })} />
        </div>
      ) : (
        <>
          {domains ? (
            <div className="ib-field">
              <label htmlFor="ib-process-domain">Domain</label>
              <Select id="ib-process-domain" aria-label="Domain" value={domain} options={domains.map((d) => ({ value: d, label: d }))} onChange={(v) => onDraft({ ...draft, domain: v })} />
            </div>
          ) : null}
          <div className="ib-field">
            <label htmlFor="ib-process-slug">Slug (optional: defaults to the file name)</label>
            <input id="ib-process-slug" type="text" placeholder="kebab-case-slug" autoComplete="off" value={draft.slug} onChange={(e) => onDraft({ ...draft, slug: e.target.value })} />
          </div>
        </>
      )}
      <p className="ib-effect">{asTask ? "Creates one task and moves the note out of the Inbox. It does not start any work on the task." : "Moves the note out of the Inbox into the item. No task is created."} Opening this preview does not change the note.</p>
    </form>
  );
}

/** The result: what was made, its keys, the source note, and the counts after the change. Reading it again gives the same numbers. */
export function ProcessResult({ outcome, source }: { outcome: ProcessOutcome; source: string }) {
  return (
    <div className="ib-result" role="status" data-state="processed" data-testid="process-result">
      <p className="ib-result-head">
        <span className="ib-state-tag">Processed</span>
        <span>{outcome.gone ? "Already processed, and its task no longer exists" : outcome.repeated ? "Already processed: nothing was created again" : outcome.what === "task" ? "The note is out of the Inbox and is now a task" : "The note is out of the Inbox"}</span>
      </p>
      <p className="ib-counts" data-testid="process-counts">
        Inbox <b>{outcome.counts.inbox}</b> · Open tasks <b>{outcome.counts.openTasks}</b>
      </p>
      <dl className="ib-facts">
        {outcome.gone ? null : (
          <div>
            <dt>{outcome.what === "task" ? "Display key" : "Created"}</dt>
            <dd>{outcome.key}</dd>
          </div>
        )}
        {outcome.what === "task" && !outcome.gone && outcome.id !== outcome.key ? (
          <div>
            <dt>Internal ID</dt>
            <dd>{outcome.id}</dd>
          </div>
        ) : null}
        <div>
          <dt>Source</dt>
          <dd>{source}</dd>
        </div>
      </dl>
      {outcome.gone ? (
        <p className="ib-effect">This note had already been processed into a task that has since been deleted (it is in the trash, Tasks, Settings, Trash). Nothing was created, and the counts above did not change.</p>
      ) : outcome.repeated ? (
        <p className="ib-effect">Repeating this returns the task the note became instead of creating another, and the counts above do not change.</p>
      ) : null}
    </div>
  );
}

/** The link that opens what was made (the result's footer). */
export function OpenCreated({ outcome }: { outcome: ProcessOutcome }) {
  if (outcome.gone) return null;
  return (
    <Link id="process-open" className="c-btn c-btn--open c-btn--lg" href={outcome.href}>
      <span>{outcome.what === "task" ? `Open ${outcome.key}` : "Open the item"}</span>
    </Link>
  );
}
