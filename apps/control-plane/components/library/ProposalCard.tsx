"use client";

// One improvement idea on the Proposals page: edit the title and summary, then decide
// where it goes. Core proposal (an issue on the core repo, after the leak scan of its
// text and a confirmation), a task, a lesson candidate, merge into another idea,
// reject, or done (already built). It shows where the idea came from (each path with
// copy and "show in Explorer"), its detail, and a suggestion when dodd:improve left one
// ("Apply" runs it). An idea already sent to an issue or a task offers only Done.
// An edited title or summary asks before it is left, as the fields of a form do (page/use-draft.ts).
// POSTs to /api/proposals.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useDraft } from "@/components/page/use-draft";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { MergePicker } from "@/components/library/MergeTargets";
import { SourcePath, type SourcePathProps } from "@/components/library/SourcePath";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";

const LAYER_HINT: Record<string, string> = {
  core: "machinery any install could use",
  pack: "org-specific: the pack",
  workspace: "this install's config or content",
  lesson: "knowledge for sessions",
  unsure: "not classified yet",
};

const SUGGESTION_LABEL: Record<string, string> = {
  done: "Mark done",
  merge: "Merge",
  issue: "Preview GitHub issue",
  task: "Make a task",
  lesson: "To lessons",
  reject: "Reject",
  keep: "Keep waiting",
};

export interface ProposalCardProps {
  cid: string;
  title: string;
  summary: string;
  detail?: string;
  layer: string;
  evidence: string[];
  source: SourcePathProps;
  mentions: SourcePathProps[];
  openIssue?: string;
  reviewNotice?: string;
  repo: string | null;
  instanceKind: string | null;
  /** pending, or issue / task (sent on, and only Done is left). */
  status: string;
  /** The issue URL or task id it was sent to. */
  sentTo?: string;
  suggestion?: { action: string; target?: string; targetTitle?: string; note: string; by?: string; at?: string };
}

type Action = "issue" | "task" | "lesson" | "merge" | "reject" | "done";

const FIELDS = { title: "title", summary: "summary" };
/** What in the address says which idea stands here: its name, or else the filters that pick the first one. */
const WHERE = ["idea", "layer", "suggested", "source"];

export function ProposalCard(p: ProposalCardProps) {
  const router = useRouter();
  const sent = p.status !== "pending";
  /** The words that a decision has taken: from then on nothing is unsaved. */
  const [taken, setTaken] = useState<{ title: string; summary: string } | null>(null);
  const draft = useDraft(taken ?? { title: p.title, summary: p.summary }, FIELDS, async () => {}, { at: WHERE });
  const { title, summary } = draft.values;
  const [into, setInto] = useState(p.suggestion?.action === "merge" ? (p.suggestion.target ?? "") : "");
  const [doneNote, setDoneNote] = useState(p.suggestion?.action === "done" ? p.suggestion.note : "");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  /** The action being sent, so only its button says "Working…". */
  const [acting, setActing] = useState<Action | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  /** Show the exact text and the leak scan's verdict before anything is posted. */
  async function confirmIssue(): Promise<boolean> {
    const r = await fetch("/api/proposals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cid: p.cid, action: "preview", title, summary }) });
    const v = (await r.json().catch(() => ({}))) as { title?: string; body?: string; repo?: string; findings?: number; lines?: string[]; work?: boolean; error?: string };
    if (!r.ok) {
      setState("error");
      setMessage(v.error || `HTTP ${r.status}`);
      return false;
    }
    const scan = v.findings ? `\n\nLeak scan: ${v.findings} finding(s)${v.work ? " (a work install refuses this; edit the text first)" : ""}:\n${(v.lines ?? []).join("\n")}` : "\n\nLeak scan: clean.";
    if (v.findings && v.work) {
      await showNotice(`Not posted.${scan}`, { title: "The leak scan stopped this issue" });
      return false;
    }
    // The exact text that would be posted, then the scan's verdict.
    return askConfirm(`${v.title}\n\n${(v.body ?? "").slice(0, 1800)}${scan}`, {
      title: `Create this issue in ${v.repo ?? "(no repo)"}?`,
      confirmLabel: "Create issue",
    });
  }

  /** `again`: the id of an earlier attempt without a recorded result, once the owner has confirmed another. */
  async function send(action: Action, force = false, target = into, again?: string) {
    if (action === "issue" && !force && !again && !(await confirmIssue())) return;
    if (action === "reject" && !(await askConfirm(`"${title}"\n\nIt stays in the queue as rejected and is not offered again.`, { title: "Reject this proposal?", confirmLabel: "Reject" }))) return;
    if (action === "merge" && !target) {
      setState("error");
      setMessage("Pick the idea to merge into.");
      return;
    }
    setState("busy");
    setActing(action);
    setMessage(null);
    try {
      const r = await fetch("/api/proposals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cid: p.cid, action, title, summary, into: action === "merge" ? target : undefined, note: action === "done" ? doneNote : undefined, force, again }),
      });
      const data = (await r.json().catch(() => ({}))) as { error?: string; needsConfirm?: boolean; again?: string; outcome?: { ref?: string } };
      if (r.status === 409 && data.again) {
        setState("idle");
        if (await askConfirm(String(data.error), { title: "Is it on GitHub already?", confirmLabel: "Post again" })) return send("issue", force, target, data.again);
        setMessage(String(data.error));
        return;
      }
      if (r.status === 409 && data.needsConfirm) {
        setState("idle");
        if (await askConfirm(String(data.error), { title: "Post it anyway?", confirmLabel: "Post anyway" })) return send("issue", true, target, again);
        setMessage("Not posted. Edit the text and try again.");
        return;
      }
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      setState("done");
      setTaken({ title, summary });
      const ref = data.outcome?.ref ?? "";
      setMessage(
        action === "issue"
          ? `Issue opened: ${ref}`
          : action === "task"
            ? `Task ${ref} created.`
            : action === "lesson"
              ? "It waits in Review now, as a lesson candidate."
              : action === "merge"
                ? "Merged."
                : action === "done"
                  ? "Marked done."
                  : "Rejected.",
      );
      void refreshWhenBack(router);
    } catch (e) {
      setState("error");
      setMessage((e as Error).message);
    }
  }

  const busy = state === "busy" || state === "done";
  const s = p.suggestion;
  return (
    <div className="ll-card" data-state={state === "done" ? "done" : undefined}>
      <div className="ll-card-head">
        <span className="s-chip" title={LAYER_HINT[p.layer] ?? ""}>
          {p.layer}
        </span>
        {sent ? (
          <span className="s-chip" data-tone="accent" title={p.sentTo}>
            {p.status === "issue" ? "issue opened" : "task made"}
          </span>
        ) : null}
        {p.mentions.length ? (
          <span className="s-chip" data-tone="warn" title="Raised in more than one session">
            {p.mentions.length + 1} sessions
          </span>
        ) : null}
        {p.openIssue ? (
          <a className="s-chip" href={p.openIssue} target="_blank" rel="noreferrer" title="An open issue in the core repo has the same idea">
            open issue
          </a>
        ) : null}
        <SourcePath {...p.source} />
      </div>
      {s ? (
        <div className="ll-suggestion" data-action={s.action}>
          <span className="ll-suggestion-head">
            Suggested: <strong>{SUGGESTION_LABEL[s.action] ?? s.action}</strong>
            {s.action === "merge" && s.target ? ` into "${s.targetTitle ?? s.target}"` : ""}
            {s.by ? <span className="ll-source"> · {s.by}</span> : null}
          </span>
          <span>{s.note}</span>
          {s.action !== "keep" && !(sent && s.action !== "done") ? (
            <button type="button" className="btn tiny" disabled={busy} onClick={() => send(s.action as Action, false, s.action === "merge" ? (s.target ?? "") : into)}>
              Apply: {SUGGESTION_LABEL[s.action] ?? s.action}
            </button>
          ) : null}
        </div>
      ) : null}
      {p.reviewNotice ? <p className="ll-why">{p.reviewNotice}</p> : null}
      <div className="ll-grid">
        <label className="ll-field ll-wide">
          <span>Title</span>
          <input value={title} onChange={(e) => draft.set("title", e.target.value)} maxLength={160} disabled={busy || sent} />
        </label>
        <label className="ll-field ll-wide">
          <span>Summary</span>
          <textarea value={summary} onChange={(e) => draft.set("summary", e.target.value)} rows={2} maxLength={600} disabled={busy || sent} />
        </label>
        {p.detail ? (
          <details className="ll-why ll-wide">
            <summary>Detail</summary>
            <div className="ll-detail">{p.detail}</div>
          </details>
        ) : null}
        {p.evidence.length ? <div className="ll-why ll-wide">Evidence: {p.evidence.join("; ")}</div> : null}
        {p.mentions.length ? (
          <div className="ll-why ll-wide ll-paths">
            <span>Also raised in:</span>
            {p.mentions.map((m) => (
              <SourcePath key={m.label} {...m} />
            ))}
          </div>
        ) : null}
      </div>
      <div className="ll-actions">
        {!sent ? (
          <>
            <span className="ll-issue-preview">
              <button
                type="button"
                className="btn tiny secondary"
                disabled={busy || !p.repo || !title.trim() || !summary.trim()}
                title={p.repo ? `Preview an issue in ${p.repo}${p.instanceKind === "work" ? " (work install: refused if the leak scan finds anything)" : ""}` : "No core repo: set modules.dodd-improve.config.proposalsRepo"}
                onClick={() => send("issue")}
              >
                {state === "busy" && acting === "issue" ? "Working…" : "Preview GitHub issue"}
              </button>
              <span className="ll-source">{p.repo ?? "No repository configured"}</span>
            </span>
            <button type="button" className="btn tiny secondary" disabled={busy || !title.trim()} title="A task in this workspace (pack or workspace change)" onClick={() => send("task")}>
              Make a task
            </button>
            <button type="button" className="btn tiny secondary" disabled={busy} title="Knowledge, not machinery: a lesson candidate" onClick={() => send("lesson")}>
              To lessons
            </button>
            <MergePicker self={p.cid} disabled={busy} onPick={setInto} />
            <button type="button" className="btn tiny secondary" disabled={busy || !into} onClick={() => send("merge")}>
              Merge
            </button>
            <button type="button" className="btn tiny secondary" disabled={busy} onClick={() => send("reject")}>
              Reject
            </button>
          </>
        ) : null}
        <input className="ll-merge-input" value={doneNote} onChange={(e) => setDoneNote(e.target.value)} placeholder="Where it landed (PR, release, file)" maxLength={800} disabled={busy} aria-label="Where it landed" />
        <button type="button" className="btn tiny secondary" disabled={busy} title="Already built: record where, and close it" onClick={() => send("done")}>
          Done
        </button>
        {message ? <span className={state === "error" ? "ll-error" : "ll-done"}>{message}</span> : null}
      </div>
    </div>
  );
}
