"use client";

// One-tap answers with Undo (owner decision Q91, bug B20). A tap does not send
// the answer: it holds it for UNDO_MS and shows "Answered X · Undo". Undo
// within the window drops it, so nothing was ever written. When the window
// ends the answer is POSTed (the row's numbered claim, so a retry is exact).
//
// Nothing tapped is lost: a held answer is sent at once (fetch keepalive) when
// another answer is tapped, when the tab is hidden (visibilitychange), when Today
// unmounts (a link to another page; a failure then reaches a dialog), and on
// pagehide (reload, close, back-forward cache). An answer sent while the page
// went away is remembered for a few seconds in sessionStorage: the reloaded or
// restored page shows it as saving, rereads, and says it was not saved if the
// question is still listed.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { showNotice } from "@/components/shell/AppDialog";
import type { AttentionAction } from "@/lib/attention-actions";
import { answerOutcome } from "@/lib/decision-answer";
import { UNDO_MS } from "@/lib/today-answer";

const SENT_KEY = "dodd.today.sent";
/** How long a reload trusts an answer it sent while unloading. */
const SENT_TTL_MS = 15_000;

interface Held {
  id: string;
  label: string;
  post: NonNullable<AttentionAction["post"]>;
  until: number;
}

export type AnswerState =
  | { kind: "held"; label: string; until: number }
  | { kind: "sending"; label: string }
  | { kind: "saved"; label: string }
  | { kind: "error"; label: string; message: string };

interface Ctx {
  stateOf: (id: string) => AnswerState | null;
  answer: (id: string, action: AttentionAction) => void;
  undo: (id: string) => void;
}

const AnswerContext = createContext<Ctx | null>(null);

export function useAnswers(): Ctx {
  const c = useContext(AnswerContext);
  if (!c) throw new Error("useAnswers outside AnswerProvider");
  return c;
}

function readSent(): Record<string, { label: string; at: number }> {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(SENT_KEY) ?? "{}") as Record<string, { label: string; at: number }>;
    const now = Date.now();
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => v && typeof v.at === "number" && now - v.at < SENT_TTL_MS));
  } catch {
    return {};
  }
}

function writeSent(id: string, label: string | null) {
  try {
    const all = readSent();
    if (label === null) delete all[id];
    else all[id] = { label, at: Date.now() };
    window.sessionStorage.setItem(SENT_KEY, JSON.stringify(all));
  } catch {
    /* no storage: a reload may briefly show the question again */
  }
}

export function AnswerProvider({ children, listed }: { children: ReactNode; /** Ids of the questions the page lists now. */ listed: Set<string> }) {
  const router = useRouter();
  const held = useRef<Held | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sentIds = useRef(new Set<string>());
  const unloadSent = useRef(new Map<string, string>());
  const [states, setStates] = useState<Record<string, AnswerState>>({});

  const set = useCallback((id: string, s: AnswerState | null) => {
    setStates((cur) => {
      const next = { ...cur };
      if (s) next[id] = s;
      else delete next[id];
      return next;
    });
  }, []);


  // The questions the page lists now (props, refreshed by the server): a question
  // still listed after its answer was sent while unloading was not saved.
  const listedRef = useRef(listed);
  listedRef.current = listed;
  const refreshRef = useRef(() => void refreshWhenBack(router));
  refreshRef.current = () => void refreshWhenBack(router);

  /** Report a sent answer the server refused or never got: on the row while it is shown, and in a dialog that outlives it. */
  const fail = useCallback(
    (h: Pick<Held, "id" | "label">, message: string, live: boolean) => {
      sentIds.current.delete(h.id);
      writeSent(h.id, null);
      if (live) set(h.id, { kind: "error", label: h.label, message });
      else set(h.id, null);
      void showNotice(`Your answer "${h.label}" was not saved: ${message}`, { title: "Answer not saved" });
    },
    [set],
  );

  /**
   * Send a held answer now (always with keepalive).
   *   live     Today is on screen: the row shows saving, then saved or the error.
   *   unmount  Today is being left inside the app: the request is still awaited, and a failure is a dialog.
   *   unload   the page is going away (pagehide): only the request matters. The row is marked sending,
   *            so a page restored from the back-forward cache shows no dead Undo, and is rechecked then.
   */
  const send = useCallback(
    (h: Held, mode: "live" | "unmount" | "unload") => {
      if (sentIds.current.has(h.id)) return;
      sentIds.current.add(h.id);
      writeSent(h.id, h.label);
      set(h.id, { kind: "sending", label: h.label });
      const req = fetch(h.post.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(h.post.body ?? {}), keepalive: true });
      if (mode === "unload") {
        unloadSent.current.set(h.id, h.label);
        return;
      }
      const live = mode === "live";
      void req
        .then(async (res) => {
          const data = (await res.json().catch(() => ({}))) as { error?: string; delivery?: { status?: string; error?: string } };
          const outcome = answerOutcome(res.status, data);
          if (!outcome.ok) {
            fail(h, outcome.message ?? `HTTP ${res.status}`, live);
            if (outcome.refresh && live) refreshRef.current();
            return;
          }
          if (live) {
            set(h.id, { kind: "saved", label: h.label });
            refreshRef.current();
          }
          // Saved but not delivered to its task: the row leaves on refresh, so a dialog says it.
          if (outcome.message) void showNotice(outcome.message, { title: "Answer saved" });
        })
        .catch((e: Error) => fail(h, e.message, live));
    },
    [fail, set],
  );

  const flush = useCallback(
    (mode: "live" | "unmount" | "unload" = "live") => {
      const h = held.current;
      if (!h) return;
      held.current = null;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      send(h, mode);
    },
    [send],
  );

  const answer = useCallback(
    (id: string, action: AttentionAction) => {
      if (!action.post || sentIds.current.has(id)) return;
      // One held answer at a time: tapping another sends the first.
      if (held.current && held.current.id !== id) flush();
      else if (held.current) return;
      const h: Held = { id, label: action.label, post: action.post, until: Date.now() + UNDO_MS };
      held.current = h;
      set(id, { kind: "held", label: h.label, until: h.until });
      timer.current = setTimeout(() => {
        if (held.current === h) flush();
      }, UNDO_MS);
    },
    [flush, set],
  );

  const undo = useCallback(
    (id: string) => {
      // Only a held answer can be taken back; once sent, the button is gone.
      if (held.current?.id !== id) return;
      held.current = null;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      set(id, null);
    },
    [set],
  );

  // Mount and unmount only: a re-render must never send a held answer early.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  const failRef = useRef(fail);
  failRef.current = fail;
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    /** Answers sent while the page went away: show them as saving, reread, then say so if one is still listed. */
    const recheck = (sent: Record<string, string>) => {
      const ids = Object.keys(sent);
      if (!ids.length) return;
      for (const id of ids) {
        sentIds.current.add(id);
        set(id, { kind: "sending", label: sent[id] });
      }
      timers.push(setTimeout(() => refreshRef.current(), 1_500));
      timers.push(
        setTimeout(() => {
          for (const id of ids) {
            if (listedRef.current.has(id)) failRef.current({ id, label: sent[id] }, "the question is still open, so the server did not record it. Answer it again.", false);
            else {
              sentIds.current.delete(id);
              writeSent(id, null);
              set(id, null);
            }
          }
        }, 5_000),
      );
    };
    // A reload that interrupted a send.
    recheck(Object.fromEntries(Object.entries(readSent()).map(([id, v]) => [id, v.label])));
    const onHide = () => flushRef.current("unload");
    // A page restored from the back-forward cache: its unload sends are rechecked like a reload's.
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted || !unloadSent.current.size) return;
      const sent = Object.fromEntries(unloadSent.current);
      unloadSent.current.clear();
      for (const id of Object.keys(sent)) sentIds.current.delete(id);
      recheck(sent);
    };
    // A phone switching apps may never come back: send what is held now, and keep awaiting it.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushRef.current("live");
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisibility);
      timers.forEach(clearTimeout);
      // Leaving Today (a link to another page) sends what is held; a failure still reaches a dialog.
      flushRef.current("unmount");
    };
  }, [set]);

  const stateOf = useCallback((id: string) => states[id] ?? null, [states]);
  return <AnswerContext.Provider value={{ stateOf, answer, undo }}>{children}</AnswerContext.Provider>;
}

/** "Answered X" and the Undo button with the seconds left. */
function UndoLine({ id, label, until }: { id: string; label: string; until: number }) {
  const { undo } = useAnswers();
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((until - Date.now()) / 1000)));
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000))), 250);
    return () => clearInterval(t);
  }, [until]);
  return (
    <span className="td-answered" role="status" onClick={(e) => e.stopPropagation()}>
      <span>
        Answered <b>{label}</b>
      </span>
      <button type="button" className="td-undo" aria-label="Undo" onClick={() => undo(id)}>
        Undo <span className="t-mono">{left}s</span>
      </button>
    </span>
  );
}

/** A question's answer state where its buttons were, or null when it has none (show the buttons). */
export function AnswerStatus({ id }: { id: string }) {
  const { stateOf } = useAnswers();
  const s = stateOf(id);
  if (!s || s.kind === "error") return null;
  if (s.kind === "held") return <UndoLine id={id} label={s.label} until={s.until} />;
  return (
    <span className="td-answered" role="status" data-state={s.kind}>
      <span>
        Answered <b>{s.label}</b>
      </span>
      <span className="t-mono">{s.kind === "sending" ? "saving…" : "saved"}</span>
    </span>
  );
}
