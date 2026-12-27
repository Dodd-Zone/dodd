"use client";

// The questions of a round, the look before sending, and the bar with what comes next. Nothing goes to the agent before "Send" on the look,
// and what goes is what stood there: the digests of the look are in the request, and the store compares them.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button, CopyButton, Disclosure, InlineAlert, InlineConfirm, PanelSection, Progress, refuseSecondPress, usePanelForm } from "@dodd/ui";
import { awaitsReply, canTake, countsOf, draftOf, isRoundOpen, nextOpen, type RoundDraft, type RoundQuestion } from "@dodd/tasks/round-model";
import { notAnswering, notKnown } from "@/components/page/away";
import { RecordFooter } from "@/components/page/DraftBar";
import { useLeaveGuard } from "@/components/shell/leave-guard";
import { usePhoneBack } from "@/components/shell/TopBar";
import type { RoundState } from "@/lib/data/rounds";
import type { RoundPage } from "@/lib/pages/rounds";
import { counted } from "@/lib/pages/words";
import { clean } from "@/lib/review-queue";
import { useDetailParam, withoutParam } from "@/lib/use-detail-param";
import { useClock } from "../parts";
import { Keeper, type Answer, type Send } from "./keeper";
import { DocumentLink, LinkedDocument } from "./LinkedDocument";
import { Question } from "./Question";
import { answerWords, atWords, dismissWords, groupFigure, groupsOf, isKept, lineFor, lines, lookWords, partsOf, progressWords, refusedWords, sentWords, wholeWords } from "./words";

const AGAIN_MS = 5_000;
/** `last`: the page goes away, and the request goes on without it. */
const sendTo: Send = async (path, body, last) => {
  let res: Response;
  try {
    if (path === "record") {
      const view = (await (await fetch(`/api/rounds/record?id=round:${body.id}`, { cache: "no-store" })).json()) as Partial<RoundPage>;
      return view.round ? { ok: true, state: view as RoundPage } : null;
    }
    res = await fetch(`/api/rounds/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: last });
  } catch {
    return null;
  }
  const said = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok) return said ? { ok: true, state: said as unknown as RoundState } : null;
  return { ok: false, error: `The dashboard answered with an error (${res.status}).`, ...(said ?? {}) } as Answer;
};
/** This tab's own store: a second window has typed something else. Blocked in some browsers. */
const storeOf = (id: string) => ({
  read: () => { try { return sessionStorage.getItem(`dodd.round:${id}`); } catch { return null; } },
  write: (text: string | null) => { try { if (text === null) sessionStorage.removeItem(`dodd.round:${id}`); else sessionStorage.setItem(`dodd.round:${id}`, text); } catch { /* the page still holds it */ } },
});

/** The keepers of this window, by round. They outlive the page: Back draws it from its first reading, which knows nothing of what was saved since. */
const keepers = new Map<string, Keeper>();
function keeperOf(record: RoundPage): Keeper {
  const id = record.round.id, known = keepers.get(id);
  if (known) return known;
  const keeper = new Keeper(record, sendTo, storeOf(id));
  if (typeof window === "undefined") return keeper; // on the server each drawing has its own
  keepers.set(id, keeper);
  window.addEventListener("pagehide", () => keeper.leave()); // also after its page was left: a save can still wait then
  return keeper;
}

/** What is typed, kept while this window is there and after it was loaded again. */
function useKeeper(record: RoundPage) {
  const [keeper] = useState(() => keeperOf(record));
  const kept = useSyncExternalStore(keeper.listen, keeper.now, keeper.now);
  useEffect(() => keeper.take(record), [keeper, record]);
  useEffect(() => {
    keeper.restore();
    return () => keeper.leave(true);
  }, [keeper]);
  const away = Object.values(kept.typed).some((t) => t.problem === "away");
  useEffect(() => {
    if (!away) return;
    const again = setInterval(() => void keeper.settle(), AGAIN_MS);
    return () => clearInterval(again);
  }, [keeper, away]);
  useLeaveGuard(Object.values(kept.typed).some((t) => t.problem) ? "answers" : null, undefined, JSON.stringify(Object.entries(kept.typed).map(([id, t]) => [id, t.input])));
  return { keeper, ...kept, drafts: keeper.drafts() };
}

const at = (question: string) => document.getElementById(`question-${question}`);
/** Brings a question into view, with the focus on its first field, or on its button. */
function goTo(question: string) {
  const place = at(question);
  place?.closest("details")?.setAttribute("open", "");
  place?.scrollIntoView({ block: window.matchMedia("(min-width: 1100px)").matches ? "center" : "start" });
  place?.querySelector<HTMLElement>("input:checked, input, textarea, button")?.focus({ preventScroll: true });
}

function LookList({ items, word, onChange }: { items: { q: RoundQuestion; draft: RoundDraft | null }[]; word: "Change" | "Answer"; onChange: (question: string) => void }) {
  return (
    <ol className="qf-list">
      {items.map(({ q, draft }) => {
        const answer = draft && !draft.discuss ? answerWords(draft) : "", taken = draft?.taken ? q.options?.find((o) => o.recommended)?.detail : null;
        return (
          <li key={q.id}>
            <span className="qf-number">{q.id}</span>
            <div className="qf-words">
              <span className="qf-meta" dir="auto">{clean(q.question)}</span>
              {answer ? <span className="qf-answer" dir="auto">{answer}</span> : null}
              {taken ? <span className="qf-quiet" dir="auto">{clean(taken)}</span> : null}
              {draft?.note?.trim() ? <p className="qf-note" dir="auto">{draft.note.trim()}</p> : null}
              {draft?.discuss && !draft.note?.trim() ? <span className="qf-quiet">Without a note. The agent only learns that you want to talk about it.</span> : null}
              {awaitsReply(q) && (!draft || isKept(q, draft)) ? <span className="qf-quiet">You wait for a reply.</span> : null}
              {q.answer && draft ? <span className="qf-meta">In place of what you sent: {wholeWords(q.answer)}</span> : null}
            </div>
            <Button variant="quiet" aria-label={`${word}: ${clean(q.question)}`} onClick={() => onChange(q.id)}>{word}</Button>
          </li>
        );
      })}
    </ol>
  );
}

const Bar = ({ first, second, small, children }: { first: string; second: string; small?: boolean; children: ReactNode }) => (
  <RecordFooter>
    <div className="qf-bar">
      <div className="dodd-save-bar" role="group" aria-label="Send answers" data-state="dirty" data-layout="box">
        <div data-part="text"><span data-part="status">{first}</span><span data-part="change" data-small={small || undefined}>{second}</span></div>
        <div data-part="actions">{children}</div>
      </div>
    </div>
  </RecordFooter>
);

export function RoundForm({ record }: { record: RoundPage }) {
  const { keeper, state: { round, drafts: stored }, state, typed, drafts } = useKeeper(record);
  const clock = useClock(), path = usePathname(), query = useSearchParams().toString();
  const look = useDetailParam("look", { shallow: true }), doc = useDetailParam("document", { shallow: true });
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  /** What the look shows. It stands still while it is read: something newer is said when it is sent. */
  const [looked, setLooked] = useState<RoundState | null>(null);
  const top = useRef<HTMLDivElement>(null), next = useRef<string | null>(null), shown = useRef<string | null>(null), form = usePanelForm();
  const looking = look.value !== null, open = isRoundOpen(round);
  // The open document: the round's own, or that of a question.
  const documented = looking ? undefined : doc.value === "round" ? round.document : round.questions.find((q) => q.id === doc.value)?.document;
  const href = (param: string) => withoutParam(`${path}?${query}`, param);
  usePhoneBack(looking ? href("look") : documented ? href("document") : null, () => (looking ? look : doc).close());

  useEffect(() => { if (looking && !looked) setLooked(state); if (!looking && looked) setLooked(null); }, [looking, looked, state]);
  // The other view begins at its top, or at the question that was asked for.
  const seen = useRef(looking);
  useLayoutEffect(() => {
    const to = next.current;
    next.current = null;
    if (to) return goTo(to);
    if (seen.current === looking) return;
    seen.current = looking;
    window.scrollTo(0, 0);
    top.current?.focus({ preventScroll: true });
  }, [looking, doc.value]);
  // A closed document, also by the browser's Back, gives the focus back to its link. The page stays where the reader is; only on a phone, where the document stood in its place, does it go to the link.
  useLayoutEffect(() => {
    const id = shown.current;
    shown.current = doc.value;
    if (!id || doc.value || form === "sheet") return; // a pop-up gives it back by itself
    const link = top.current?.querySelector<HTMLElement>(`a[href="?document=${CSS.escape(id)}"]`);
    if (form === "page") link?.scrollIntoView({ block: "center" });
    link?.focus({ preventScroll: true });
  }, [doc.value, form]);

  /** One press of the owner. What is typed is saved first, so nothing is decided without it. */
  const press = async (what: string, run: () => Promise<Answer>, unknown: string): Promise<Answer> => {
    setBusy(what);
    setError(null);
    try {
      if (!(await keeper.settle())) {
        setError("Not everything you typed is saved yet, so nothing else was done. The question says why.");
        return null;
      }
      const answer = await run();
      if (!answer) setError(notKnown(unknown, "", true));
      else if (!answer.ok) setError(refusedWords(answer.error, answer.refused));
      return answer;
    } finally {
      setBusy(null);
    }
  };
  const openLook = (now: RoundState) => { setLooked(now); look.open("1"); };
  const toLook = async (e: MouseEvent) => {
    refuseSecondPress(e.nativeEvent);
    setBusy("look");
    const saved = await keeper.settle();
    setBusy(null);
    if (saved) { setError(null); openLook(keeper.now().state); } else setError("Not everything you typed is saved yet. The question says why.");
  };
  const take = async (e: MouseEvent) => {
    refuseSecondPress(e.nativeEvent);
    const answer = await press("take", () => keeper.act("take"), "It isn't known whether the recommendations were taken.");
    if (answer?.ok && answer.state) openLook(answer.state);
  };
  const undo = async () => {
    const answer = await press("undo", () => keeper.act("undo"), "It isn't known whether they were taken back.");
    if (answer?.state) setLooked(answer.state);
    if (answer?.ok && answer.state && !partsOf(answer.state.round, answer.state.drafts).ready.length) look.close();
  };
  const send = async (shown: RoundState) => {
    const all = Object.fromEntries(partsOf(shown.round, shown.drafts).ready.map(({ q }) => [q.id, shown.looks[q.id]]));
    const answer = await press("send", () => keeper.act("send", { looked: all, confirmed: true }, shown), "It isn't known whether the answers were sent. This page says it when Dodd answers again.");
    if (answer?.ok) look.close();
    else if (answer?.state) setLooked(answer.state);
  };
  const change = (question: string) => { next.current = question; setError(null); look.close(); };

  const said = sentWords(round, clock);
  if (looking && looked) {
    const parts = partsOf(looked.round, looked.drafts), words = lookWords(looked.round, looked.drafts);
    return (
      <div className="qf qf-questions" ref={top} tabIndex={-1}>
        <div className="dodd-panel-section">
          <p className="qf-quiet">Nothing is sent yet. Look through it, then send it.</p>
          {error ? <InlineAlert tone="error" text={error} /> : null}
        </div>
        {parts.taken.length ? <PanelSection title="Recommendations you just took" count={parts.taken.length} action={<Button variant="quiet" busy={busy === "undo"} onClick={() => void undo()}>Undo</Button>}><LookList items={parts.taken} word="Change" onChange={change} /></PanelSection> : null}
        {parts.own.length ? <PanelSection title="Your own answers" count={parts.own.length}><LookList items={parts.own} word="Change" onChange={change} /></PanelSection> : null}
        {parts.discuss.length ? <PanelSection title="To discuss before deciding" count={parts.discuss.length}><LookList items={parts.discuss} word="Change" onChange={change} /></PanelSection> : null}
        {parts.open.length ? <PanelSection title="Stays open" count={parts.open.length}><LookList items={parts.open} word="Answer" onChange={change} /></PanelSection> : null}
        <Bar first={words.goes} second={words.rest}>
          <Button onClick={() => { setError(null); look.close(); }}>Back</Button>
          {parts.ready.length ? <Button variant="primary" busy={busy === "send"} busyLabel="Sending…" onClick={() => void send(looked)}>{words.send}</Button> : null}
        </Bar>
      </div>
    );
  }

  const ready = countsOf(round.questions, drafts).ready, fill = round.withdrawn ? 0 : round.questions.filter((q) => canTake(q, draftOf(q, drafts))).length, following = nextOpen(round, drafts);
  const { answered, total, discuss } = countsOf(round.questions, drafts);
  const linkOf = (id: string) => ({
    open: Boolean(documented) && doc.value === id,
    onPress: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab
      e.preventDefault();
      if (documented && doc.value === id) doc.close(); else doc.open(id);
    },
  });
  const one = (q: RoundQuestion) => (
    <Question
      // What was typed before the last sending is not wanted any more; a reply of the agent must not take the focus away.
      key={`${q.id} ${q.answer?.at ?? ""} ${q.talk?.filter((t) => t.by === "me").length ?? 0}`} q={q} draft={draftOf(q, drafts)} typed={typed[q.id]} stored={draftOf(q, stored)} clock={clock} closed={Boolean(round.withdrawn)}
      document={linkOf(q.id)}
      onEdit={(input, wait) => { setError(null); keeper.edit(q.id, input, wait); }} onKeepMine={() => keeper.keepMine(q.id)} onTakeOther={() => keeper.takeOther(q.id)}
    />
  );
  return (
    <div className="qf qf-columns" data-document={documented ? "" : undefined}>
      <div className="qf-questions" ref={top} tabIndex={-1}>
        <div className="dodd-panel-section">
          <p className="qf-quiet" dir="auto">{lines(round.settles)}</p>
          {round.document ? <p><DocumentLink id="round" document={round.document} {...linkOf("round")} /></p> : null}
          {round.withdrawn ? <InlineAlert tone="info" text={round.withdrawn.by === "me" ? `You dismissed this round at ${atWords(round.withdrawn.at, clock)}. What you had sent before stays.` : `The agent withdrew this round at ${atWords(round.withdrawn.at, clock)}: ${clean(round.withdrawn.reason)}`} /> : null}
          {said ? <InlineAlert tone="info" text={said} action={<CopyButton value={lineFor(round)} label="Copy a line for the agent" words />} /> : null}
          {error ? <InlineAlert tone="error" text={error} /> : null}
          {total ? <div className="qf-progress"><Progress label="Answers" total={total} done={answered} waiting={discuss} /><span aria-hidden="true">{progressWords(round, drafts)}</span></div> : null}
          {fill ? (
            <div className="qf-take">
              <Button busy={busy === "take"} onClick={(e) => void take(e)}>Take all recommendations</Button>
              <p className="qf-meta">Fills the {counted(fill, "open question")} that {fill === 1 ? "has" : "have"} one. You see them before anything is sent.</p>
            </div>
          ) : null}
        </div>
        <div className="qf-groups">
          {groupsOf(round.questions).map((g) => (g.name === null ? <div key="all">{g.questions.map(one)}</div> : (
            <Disclosure key={g.name} variant="group" level={2} label={g.name} detail={groupFigure(g.questions, drafts)} defaultOpen>{g.questions.map(one)}</Disclosure>
          )))}
        </div>
        {open ? (
          <div className="dodd-panel-section qf-dismiss">
            <InlineConfirm
              question={dismissWords(round, drafts)} confirmLabel="Dismiss" tone="destructive" busy={busy === "dismiss"} record={round.id}
              trigger={<Button variant="quiet">Dismiss this round</Button>}
              onConfirm={() => void press("dismiss", () => keeper.act("dismiss", { confirmed: true }), "It isn't known whether the round was dismissed.")}
            />
            <p className="qf-meta">For a round that nobody needs any more, such as when its agent is gone.</p>
          </div>
        ) : null}
      </div>
      {documented ? <LinkedDocument key={doc.value} title={clean(documented.title)} path={documented.path} onClose={doc.close} /> : null}
      {!open && !ready ? null : (
        <Bar small first={ready ? `${ready} ready to send` : "Nothing new to send"} second={Object.values(typed).some((t) => t.problem === "away") ? notAnswering(true) : "Saved while you type. Nothing goes out by itself."}>
          {following ? <Button onClick={() => goTo(following.id)}>Next open question</Button> : null}
          {ready ? <Button variant="primary" busy={busy === "look"} onClick={(e) => void toLook(e)}>Look and send</Button> : null}
        </Bar>
      )}
    </div>
  );
}
