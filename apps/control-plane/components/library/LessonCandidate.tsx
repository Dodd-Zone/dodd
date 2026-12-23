"use client";

// One lesson candidate on the Lessons page: edit the draft, then Accept (writes the
// lesson file), Merge into an existing lesson (adds it as a source), or Reject (kept
// as rejected so it is not offered again). It shows where the candidate came from (the
// full path can be copied or shown in Explorer), its detail, and a suggestion when
// dodd:improve left one: "Use the suggested draft" fills the fields, a merge target is
// preselected. POSTs to /api/lessons/candidates.

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { Select } from "@/components/primitives/Select";
import { SourcePath, type SourcePathProps } from "@/components/library/SourcePath";
import { askConfirm } from "@/components/shell/AppDialog";
import { toast } from "@/components/shell/ToastHost";

const SUMMARY_MAX = 240;
const CATEGORIES = ["action", "topic", "behaviour", "preference", "reference"] as const;

type Draft = {
  title: string;
  summary: string;
  category?: string;
  severity?: string;
  id?: string;
  detail?: string;
  guard?: string;
  triggers?: { prompt?: string[]; tools?: string[]; input?: string[] };
};

const SUGGESTION_LABEL: Record<string, string> = {
  accept: "Accept as a new lesson",
  merge: "Merge into a lesson",
  reject: "Reject",
  "tool-fix": "Fix it in code or config instead",
  keep: "Keep waiting",
};

export interface CandidateProps {
  cid: string;
  source: SourcePathProps;
  sourceKind: string;
  reviewNotice?: string;
  why: string;
  draft: Draft;
  suggestedId: string;
  lessonIds: string[];
  suggestion?: { action: string; target?: string; note: string; draft?: Partial<Draft>; by?: string };
}

export function LessonCandidate({ cid, source, sourceKind, reviewNotice, why, draft, suggestedId, lessonIds, suggestion }: CandidateProps) {
  const router = useRouter();
  const [title, setTitle] = useState(draft.title);
  const [summary, setSummary] = useState(draft.summary);
  const [id, setId] = useState(draft.id ?? suggestedId);
  const [category, setCategory] = useState(draft.category ?? "topic");
  const [severity, setSeverity] = useState(draft.severity ?? "medium");
  const [prompt, setPrompt] = useState((draft.triggers?.prompt ?? []).join(", "));
  const [tools, setTools] = useState((draft.triggers?.tools ?? []).join(", "));
  // Input regexes and a guard have no field: they come from the draft or the suggestion as they are.
  const [extra, setExtra] = useState<{ input?: string[]; detail?: string; guard?: string }>({});
  const [portable, setPortable] = useState(false);
  const [into, setInto] = useState(suggestion?.action === "merge" && suggestion.target && lessonIds.includes(suggestion.target) ? suggestion.target : "");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  function applySuggestedDraft() {
    const d = suggestion?.draft;
    if (!d) return;
    if (d.title) setTitle(d.title);
    if (d.summary) setSummary(d.summary);
    if (d.id) setId(d.id);
    if (d.category) setCategory(d.category);
    if (d.severity) setSeverity(d.severity);
    if (d.triggers?.prompt) setPrompt(d.triggers.prompt.join(", "));
    if (d.triggers?.tools) setTools(d.triggers.tools.join(", "));
    setExtra({ input: d.triggers?.input, detail: d.detail, guard: d.guard });
  }

  async function send(action: "accept" | "merge" | "reject") {
    if (action === "reject" && !(await askConfirm(`"${title}"\n\nIt stays in the queue as rejected and is not offered again.`, { title: "Reject this candidate?", confirmLabel: "Reject" }))) return;
    setState("busy");
    setMessage(null);
    try {
      const r = await fetch("/api/lessons/candidates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          action === "accept"
            ? { cid, action, edits: { id, title, summary, category, severity, prompt, tools, portable, input: extra.input ?? draft.triggers?.input, detail: extra.detail, guard: extra.guard } }
            : action === "merge"
              ? { cid, action, into }
              : { cid, action },
        ),
      });
      const data = (await r.json().catch(() => ({}))) as { error?: string; lesson?: string; memoryError?: string };
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      setState("done");
      setMessage(
        action === "reject"
          ? "Rejected."
          : `${action === "accept" ? "Lesson written" : "Merged into"}: vault/lessons/${data.lesson}/${data.memoryError ? ` (the memory file was not moved: ${data.memoryError})` : ""}`,
      );
      void refreshWhenBack(router);
    } catch (e) {
      setState("error");
      setMessage((e as Error).message);
    }
  }

  const over = summary.length > SUMMARY_MAX;
  const busy = state === "busy" || state === "done";
  return (
    <div className="ll-card" data-state={state === "done" ? "done" : undefined}>
      <div className="ll-card-head">
        <span className="s-chip">{sourceKind}</span>
        <SourcePath {...source} />
      </div>
      {reviewNotice ? <p className="ll-why">{reviewNotice}</p> : null}
      {suggestion ? (
        <div className="ll-suggestion" data-action={suggestion.action}>
          <span className="ll-suggestion-head">
            Suggested: <strong>{SUGGESTION_LABEL[suggestion.action] ?? suggestion.action}</strong>
            {suggestion.action === "merge" && suggestion.target ? ` "${suggestion.target}"${lessonIds.includes(suggestion.target) ? "" : " (written when its leader is accepted)"}` : ""}
            {suggestion.by ? <span className="ll-source"> · {suggestion.by}</span> : null}
          </span>
          <span>{suggestion.note}</span>
          {suggestion.draft ? (
            <button type="button" className="btn tiny secondary" disabled={busy} onClick={applySuggestedDraft}>
              Use the suggested draft
            </button>
          ) : null}
        </div>
      ) : null}
      {why ? <div className="ll-why">{why}</div> : null}
      {draft.detail ? (
        <details className="ll-why">
          <summary>Detail</summary>
          <div className="ll-detail">{draft.detail}</div>
        </details>
      ) : null}
      {draft.triggers?.input?.length || extra.input?.length || extra.guard ? (
        <div className="ll-why">
          {(extra.input ?? draft.triggers?.input)?.length ? <>Input regexes: <code>{(extra.input ?? draft.triggers?.input ?? []).join("  ·  ")}</code></> : null}
          {extra.guard ? ` · guard: ${extra.guard}` : ""}
        </div>
      ) : null}
      <div className="ll-grid">
        <label className="ll-field ll-wide">
          <span>Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} disabled={busy} />
        </label>
        <label className="ll-field ll-wide">
          <span>Summary (injected into sessions; one sentence: the symptom and the fix)</span>
          <textarea value={summary} onChange={(e) => setSummary(e.target.value)} rows={2} disabled={busy} />
          <span className="ll-count" data-over={over ? "true" : undefined}>
            {summary.length}/{SUMMARY_MAX}
          </span>
        </label>
        <label className="ll-field">
          <span>Id (folder name)</span>
          <input value={id} onChange={(e) => setId(e.target.value.toLowerCase())} data-mono disabled={busy} />
        </label>
        <div className="ll-grid">
          <label className="ll-field">
            <span>Category</span>
            <Select aria-label="Category" value={category} disabled={busy} options={CATEGORIES.map((c) => ({ value: c, label: c }))} onChange={setCategory} />
          </label>
          <label className="ll-field">
            <span>Severity</span>
            <Select
              aria-label="Severity"
              value={severity}
              disabled={busy}
              options={[
                { value: "high", label: "high" },
                { value: "medium", label: "medium" },
                { value: "low", label: "low" },
              ]}
              onChange={setSeverity}
            />
          </label>
        </div>
        <label className="ll-field">
          <span>Prompt keywords (comma-separated)</span>
          <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="kafka, consumer lag" disabled={busy} />
        </label>
        <label className="ll-field">
          <span>Tool-name regexes (comma-separated; input regexes: edit the file after)</span>
          <input value={tools} onChange={(e) => setTools(e.target.value)} placeholder="^Bash$, ^mcp__.*search.*$" data-mono disabled={busy} />
        </label>
      </div>
      <div className="ll-actions">
        <button type="button" className="btn tiny" disabled={busy || over || !title.trim() || !summary.trim()} onClick={() => send("accept")}>
          {state === "busy" ? "Saving…" : "Accept as lesson"}
        </button>
        <label className="ll-field" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <input type="checkbox" checked={portable} onChange={(e) => setPortable(e.target.checked)} disabled={busy} />
          <span>portable</span>
        </label>
        <Select
          aria-label="Merge into lesson"
          value={into}
          disabled={busy}
          placeholder="Merge into…"
          options={[{ value: "", label: "Merge into…" }, ...lessonIds.map((l) => ({ value: l, label: l }))]}
          onChange={setInto}
        />
        <button type="button" className="btn tiny secondary" disabled={busy || !into} onClick={() => send("merge")}>
          Merge
        </button>
        <button type="button" className="btn tiny secondary" disabled={busy} onClick={() => send("reject")}>
          Reject
        </button>
        {message ? <span className={state === "error" ? "ll-error" : "ll-done"}>{message}</span> : null}
      </div>
    </div>
  );
}

/** Verify (last_verified = today) and, when proposed, apply an escalation. */
export function LessonActions({ id, escalateTo, escalateLabel }: { id: string; escalateTo?: number; escalateLabel?: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const verified = useRef<HTMLButtonElement>(null);
  async function post(body: Record<string, unknown>, confirmText?: string) {
    if (state === "busy") return;
    if (confirmText && !(await askConfirm(confirmText, { title: escalateLabel ?? "Change this lesson?", confirmLabel: escalateLabel ?? "Apply" }))) return;
    setState("busy");
    setError(null);
    try {
      const r = await fetch(`/api/lessons/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json().catch(() => ({}))) as { error?: string; approved?: boolean };
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      setState("idle");
      // Escalate goes away now that it is applied; Verified stays.
      if (confirmText) verified.current?.focus();
      // The page shows neither: the date can be today's already, and a change that waits looks like one that was refused.
      if (!confirmText) toast("Verified today");
      else if (data.approved === false) toast(`The change to ${escalateLabel} is saved. It now waits for your approval.`);
      void refreshWhenBack(router);
    } catch (e) {
      setError(e instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (e as Error).message);
      setState("error");
    }
  }
  return (
    <span className="ll-actions">
      <button ref={verified} type="button" className="btn tiny secondary" aria-disabled={state === "busy" || undefined} title="Set last_verified to today" onClick={() => post({ action: "verify" })}>
        Verified
      </button>
      {escalateTo ? (
        <button
          type="button"
          className="btn tiny"
          aria-disabled={state === "busy" || undefined}
          onClick={() =>
            post({ action: "escalate", rung: escalateTo }, `Escalate ${id} to ${escalateLabel}?\n\n${escalateTo === 5 ? "Matching tool calls will need your confirmation." : "It will be in every session's start set."} The lesson file is changed.`)
          }
        >
          Escalate: {escalateLabel}
        </button>
      ) : null}
      {error ? <span role="alert" className="ll-error">{error}</span> : null}
    </span>
  );
}
