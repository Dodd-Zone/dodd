"use client";

// Buttons on a Needs-you item: act without leaving Today (switch a failing job
// off, run it, answer a question). Each button POSTs, then the page refreshes
// from the server, which has already written the change. A button may ask
// first (a Claude job's Run now spends tokens) or take a short free-text answer.
//
// The behavior lives in useAttentionRunner so the inspector's buttons and the
// Enter key run the same code; AttentionButtons is the markup.

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { Icon } from "@/components/ui/Icon";
import { askConfirm, showNotice } from "@/components/shell/AppDialog";
import type { AttentionAction } from "@/lib/attention-actions";
import { answerOutcome } from "@/lib/decision-answer";

export type { AttentionAction };

export function useAttentionRunner(actions: AttentionAction[]) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);
  const [asking, setAsking] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function run(i: number, extra?: Record<string, unknown>) {
    const a = actions[i];
    if (!a.post) return;
    if (a.confirm && !(await askConfirm(a.confirm, { title: a.label, confirmLabel: a.label }))) return;
    setBusy(i);
    setError(null);
    try {
      const res = await fetch(a.post.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...(a.post.body ?? {}), ...(extra ?? {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; ran?: boolean; delivery?: { status?: string; error?: string } };
      // A 409 means the item changed (a question answered elsewhere): reload it so
      // its buttons carry the current state, and say why nothing happened.
      const outcome = answerOutcome(res.status, data);
      if (!outcome.ok) {
        if (outcome.refresh) void refreshWhenBack(router);
        throw new Error(outcome.message ?? `HTTP ${res.status}`);
      }
      if (data.ran === false) throw new Error("another run holds the lock, so nothing ran");
      setAsking(null);
      setText("");
      void refreshWhenBack(router);
      // Saved, but not delivered to its task yet: the row leaves the list on refresh,
      // so say it in a dialog that outlives the row.
      if (outcome.message) void showNotice(outcome.message, { title: "Answer saved" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /** Press action i: a link navigates, an input asks first, anything else posts. */
  function press(i: number) {
    const a = actions[i];
    if (!a || busy !== null) return;
    if (a.href) router.push(a.href);
    else if (a.input) setAsking(i);
    else void run(i);
  }

  function submit() {
    if (asking === null || !text.trim()) return;
    const input = actions[asking].input;
    if (input) void run(asking, { [input.field]: text.trim() });
  }

  return { busy, asking, text, setText, error, press, submit, cancel: () => setAsking(null) };
}

export type AttentionRunner = ReturnType<typeof useAttentionRunner>;

/** The inspector's buttons. Action 0 is the primary (coral, with the Enter hint). */
export function AttentionButtons({ actions, runner }: { actions: AttentionAction[]; runner: AttentionRunner }) {
  const { busy, asking, text, setText, error, press, cancel, submit } = runner;

  if (asking !== null) {
    const a = actions[asking];
    return (
      <form
        className="acts acts-ask"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input className="a-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={a.input?.placeholder} aria-label={a.input?.placeholder} autoFocus />
        <button type="submit" className="abtn abtn--primary" disabled={busy !== null || !text.trim()}>
          Send
        </button>
        <button type="button" className="abtn" onClick={cancel}>
          Cancel
        </button>
        {error ? (
          <p className="a-error" role="alert">
            <Icon name="error" size={14} />
            {error}
          </p>
        ) : null}
      </form>
    );
  }

  return (
    <div className="acts">
      {actions.map((a, i) => {
        const primary = i === 0;
        const lead = primary ? <Icon name={/^Run now/.test(a.label) ? "play" : "arrow"} /> : null;
        const hint = primary ? <kbd aria-hidden="true">↵</kbd> : null;
        const cls = `abtn${primary ? " abtn--primary" : ""}`;
        return a.href ? (
          <Link key={a.label} href={a.href} className={cls}>
            {lead}
            {a.label}
            {hint}
          </Link>
        ) : (
          <button key={a.label} type="button" className={cls} disabled={busy !== null} aria-busy={busy === i || undefined} onClick={() => press(i)}>
            {lead}
            {busy === i ? `${a.label.replace(/ \(tokens\)$/, "")}…` : a.label}
            {hint}
          </button>
        );
      })}
      {error ? (
        <p className="a-error" role="alert">
          <Icon name="error" size={14} />
          {error}
        </p>
      ) : null}
    </div>
  );
}
