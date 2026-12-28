"use client";

// One question of a round: its words, its answers and what was said about it. All text of the agent is drawn as text.

import { useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { Button, Checkbox, CheckboxGroup, Icon, InlineAlert, RadioGroup, Status, Tag, Textarea } from "@dodd/ui";
import { awaitsReply, holdsAnswer, ROUND_LIMITS, stateOf, type DraftInput, type RoundDraft, type RoundQuestion } from "@dodd/tasks/round-model";
import { clean } from "@/lib/review-queue";
import { notAnswering } from "@/components/page/away";
import { notDone } from "@/lib/pages/words";
import type { Typed } from "./keeper";
import { DocumentLink } from "./LinkedDocument";
import { Agent, answerWords, atWords, changedWords, isKept, lines, statusOf, wholeWords, type Clock } from "./words";

/** After the last letter; a choice is saved at once. */
const TYPING_MS = 500;

export interface QuestionProps {
  q: RoundQuestion;
  draft: RoundDraft | null;
  typed: Typed | undefined;
  /** What is stored, where it differs from what is typed. */
  stored: RoundDraft | null;
  clock: Clock;
  closed: boolean;
  document: { open: boolean; onPress: (e: MouseEvent) => void };
  onEdit: (input: DraftInput, wait?: number) => void;
  onKeepMine: () => void;
  onTakeOther: () => void;
}

const Points = ({ label, all, mark }: { label: string; all?: readonly string[]; mark: "for" | "against" }) => all?.map((text, i) => (
  <span key={`${mark}${i}`} data-point={mark}><Icon name={mark === "for" ? "plus" : "minus"} /><span dir="auto"><b>{label}</b> {clean(text)}</span></span>
));
function more(o: NonNullable<RoundQuestion["options"]>[number]) {
  if (!o.detail && !o.for?.length && !o.against?.length) return undefined;
  return (
    <>
      {o.detail ? <span dir="auto">{clean(o.detail)}</span> : null}
      {o.for?.length || o.against?.length ? <span className="qf-points"><Points label="For:" all={o.for} mark="for" /><Points label="Against:" all={o.against} mark="against" /></span> : null}
    </>
  );
}

/** What both sides said about it before it is decided. */
function Talk({ q, clock }: Pick<QuestionProps, "q" | "clock">) {
  if (!q.talk?.length) return null;
  return (
    <ol className="qf-talk" aria-label="What was said about it">
      {q.talk.map((said, i) => (
        <li key={i} data-by={said.by}>
          <span className="qf-meta">{said.by === "me" ? "You" : Agent({ agent: said.name })}, {atWords(said.at, clock)}</span>
          <p dir="auto">{lines(said.text) || "Discuss before deciding"}</p>
        </li>
      ))}
    </ol>
  );
}

export function Question({ q, draft, typed, stored, clock, closed, document, onEdit, onKeepMine, onTakeOther }: QuestionProps) {
  const title = useId(), state = stateOf(q);
  const [editing, setEditing] = useState(false), [noting, setNoting] = useState(false);
  const input: DraftInput = { choices: draft?.choices, text: draft?.text, note: draft?.note, discuss: draft?.discuss };
  // In a round that was withdrawn nobody is left to discuss with, so any change drops that wish.
  const put = (change: DraftInput, wait?: number) => onEdit({ ...input, ...change, ...(closed ? { discuss: undefined } : {}) }, wait);
  const fixed = state === "withdrawn" || state === "read" || (closed && state !== "sent");
  const form = !fixed && (editing || (draft !== null && !isKept(q, draft)) || (state !== "sent" && !awaitsReply(q)));
  /** The sent answer comes into the fields, to be changed there; one that waited beside a wish to discuss is the owner's answer from here on. */
  const change = () => {
    setEditing(true);
    const from = q.answer ?? (isKept(q, draft) ? draft : null);
    if (from) onEdit({ choices: from.choices, text: from.text, note: from.note });
  };
  /** The note that was taken away, until another one is begun. */
  const [removed, setRemoved] = useState(""), adder = useRef<HTMLButtonElement>(null), leaving = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null), returning = useRef(false);
  const noted = input.note !== undefined || noting || Boolean(input.discuss);
  const leaveNote = () => {
    leaving.current = true;
    setRemoved(input.note?.trim() ? input.note : "");
    setNoting(false);
    if (input.note !== undefined) put({ note: undefined });
  };
  // The button that was pressed is gone; the focus goes to what stands there now: "Add a note", or the note that came back.
  useLayoutEffect(() => {
    if (noted ? !returning.current : !leaving.current) return;
    leaving.current = returning.current = false;
    (noted ? field : adder).current?.focus({ preventScroll: true });
    // A field that was just made has its cursor before the first letter: what is typed next belongs after the last one.
    if (noted && field.current) field.current.selectionStart = field.current.value.length;
  }, [noted]);
  const box = useRef<HTMLDivElement>(null), changer = useRef<HTMLButtonElement>(null), goTo = useRef<"answer" | "change" | null>(null);
  // "Clear the answer", "Change the answer", "Keep what was sent" and "Use this" go away with their press: the focus stays on this question.
  // Not after "Use this" with a finger: the text field would open the phone's keyboard over an answer that is ready.
  useLayoutEffect(() => {
    const to = goTo.current, own = box.current!, at = own.ownerDocument.activeElement;
    if (!to) return;
    goTo.current = null;
    if (at !== own.ownerDocument.body && !own.contains(at)) return;
    const next = to === "change" ? changer.current : own.querySelector<HTMLElement>(".qf-options input:checked") ?? own.querySelector<HTMLElement>(".qf-inside :is(input, textarea)") ?? changer.current;
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "nearest" });
    if (next instanceof HTMLTextAreaElement) next.selectionStart = next.value.length;
  });
  const rest = fixed ? wholeWords(draft) : "";
  const labels = q.options?.map((o) => o.label) ?? [];
  const names = { "aria-labelledby": title };

  return (
    <div ref={box} className="qf-question" id={`question-${q.id}`}>
      <div className="qf-head">
        <span className="qf-number">{q.id}</span>
        <h3 id={title} dir="auto">{clean(q.question)}</h3>
        <Status {...statusOf(q, draft, clock)} />
      </div>
      <div className="qf-inside">
        {form ? <p className="qf-quiet" dir="auto">{q.help ? lines(q.help) : q.kind === "many" ? "Choose as many as you like." : null}</p> : null}
        {q.document ? (
          <p><DocumentLink id={q.id} document={q.document} {...document} /></p>
        ) : null}
        <Talk q={q} clock={clock} />
        {state === "withdrawn" ? <p className="qf-quiet" dir="auto">{q.withdrawn!.by === "me" ? "You closed it" : `${Agent({ agent: q.withdrawn!.name })} took it back`} at {atWords(q.withdrawn!.at, clock)}: {clean(q.withdrawn!.reason)}</p> : null}
        {!form && q.answer ? (
          <>
            <p className="qf-answer" dir="auto">{answerWords(q.answer)}</p>
            {q.answer.note ? <p className="qf-note" dir="auto">{q.answer.note}</p> : null}
            {state === "read" ? <p className="qf-meta">{Agent({ agent: q.answer.read!.by })} read it at {atWords(q.answer.read!.at, clock)}, so it can&apos;t be changed any more.</p> : null}
          </>
        ) : null}
        {rest ? <InlineAlert tone="info" text={`You had typed this, and it was not sent: ${rest}`} action={typed ? <Button variant="quiet" onClick={onTakeOther}>Discard it</Button> : undefined} /> : null}
        {!form && !fixed && isKept(q, draft) ? <p className="qf-meta" dir="auto">Your answer waits here and isn&apos;t sent: “{answerWords(draft!)}”</p> : null}
        {!form && !fixed ? (
          <div className="qf-more">
            <Button ref={changer} variant="quiet" onClick={() => { goTo.current = "answer"; change(); }} aria-label={`${q.answer ? "Change the answer" : "Decide it now"}: ${clean(q.question)}`}>{q.answer ? "Change the answer" : "Decide it now"}</Button>
            <span className="qf-meta">{q.answer ? "You can change it until the agent has read it." : "The reply appears here. You can decide it before that."}</span>
          </div>
        ) : null}
        {form ? (
          <>
            {q.kind === "text" ? (
              <Textarea rows={1} {...names} placeholder="Your answer" maxLength={ROUND_LIMITS.text} value={input.text ?? ""} onChange={(e) => put({ text: e.target.value }, TYPING_MS)} />
            ) : q.kind === "one" ? (
              <RadioGroup
                className="qf-options" {...names} value={input.choices?.[0] ?? null} onValueChange={(v) => put({ choices: [v] })}
                options={q.options!.map((o) => ({ value: o.label, label: clean(o.label), tag: o.recommended ? <Tag kind="kind" label="Recommended" /> : undefined, more: more(o) }))}
              />
            ) : (
              <CheckboxGroup className="qf-options" {...names}>
                {q.options!.map((o) => (
                  <Checkbox
                    key={o.label} label={clean(o.label)} tag={o.recommended ? <Tag kind="kind" label="Recommended" /> : undefined} more={more(o)} checked={input.choices?.includes(o.label) ?? false}
                    onChange={(e) => put({ choices: labels.filter((l) => (l === o.label ? e.target.checked : input.choices?.includes(l))) })}
                  />
                ))}
              </CheckboxGroup>
            )}
            {q.kind === "text" && q.recommended && input.text !== q.recommended ? (
              <div className="qf-more"><span className="qf-quiet" dir="auto">Recommended: {clean(q.recommended)}</span><Button variant="quiet" onClick={(e) => { if ((e.nativeEvent as PointerEvent).pointerType !== "touch") goTo.current = "answer"; put({ text: q.recommended }); }}>Use this</Button></div>
            ) : null}
            {noted ? (
              <Textarea ref={field} rows={1} aria-label={`Your note: ${clean(q.question)}`} placeholder="Your note" maxLength={ROUND_LIMITS.note} autoFocus={noting && !input.note} value={input.note ?? ""} onChange={(e) => { setNoting(true); put({ note: e.target.value }, TYPING_MS); }} />
            ) : null}
            <div className="qf-more">
              {noted ? (
                <>
                  {input.discuss ? null : input.note?.trim() ? <Button variant="quiet" onClick={leaveNote} aria-label={`Remove the note: ${clean(q.question)}`}>Remove the note</Button> : <Button variant="quiet" onClick={leaveNote} aria-label={`Cancel the note: ${clean(q.question)}`}>Cancel</Button>}
                  <span className="qf-meta">{input.discuss ? "Your note is what you want to discuss." : "Your note goes with the answer."}</span>
                </>
              ) : (
                <>
                  <Button ref={adder} variant="quiet" icon="plus" onClick={() => { setRemoved(""); setNoting(true); }} aria-label={`Add a note: ${clean(q.question)}`}>Add a note</Button>
                  {removed ? <Button variant="quiet" onClick={() => { returning.current = true; put({ note: removed }); setRemoved(""); }} aria-label={`Bring the note back: ${clean(q.question)}`}>Bring the note back</Button> : null}
                </>
              )}
              {q.kind === "one" && input.choices?.length ? <Button variant="quiet" onClick={() => { goTo.current = "answer"; put({ choices: [] }); }} aria-label={`Clear the answer: ${clean(q.question)}`}>Clear the answer</Button> : null}
              {q.answer ? <Button variant="quiet" onClick={() => { goTo.current = "change"; setEditing(false); onEdit({}); }}>Keep what was sent</Button> : null}
              {closed && !input.discuss ? null : <Checkbox label="Discuss before deciding" checked={input.discuss ?? false} onChange={(e) => put({ discuss: e.target.checked })} />}
            </div>
            {input.discuss && holdsAnswer(input) ? <p className="qf-meta">Only your note is sent, not the answer. You decide after the reply.</p> : null}
          </>
        ) : null}
        {typed?.problem === "changed" ? (
          <InlineAlert
            tone="warning" text={changedWords(typed.input, stored, q.answer)}
            action={<span className="qf-both"><Button onClick={onKeepMine}>Keep mine</Button><Button variant="quiet" onClick={onTakeOther}>Take the other</Button></span>}
          />
        ) : typed?.problem === "away" ? <InlineAlert tone="warning" text={`Not saved yet. ${notAnswering(true)}`} />
          : typed?.problem === "failed" ? <InlineAlert tone="error" text={notDone("Not saved", typed.why ?? "The dashboard didn't say why")} /> : null}
      </div>
    </div>
  );
}
