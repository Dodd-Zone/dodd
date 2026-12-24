'use client';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { AppliedConfirmation, type AppliedConfirmationProps } from '../applied-confirmation/AppliedConfirmation.tsx';
import { Button, type ButtonVariant } from '../button/Button.tsx';
import { spinnerTree } from '../button/spinner.ts';
import { Checkbox } from '../choice/Choice.tsx';
import { InlineConfirm } from '../confirm/InlineConfirm.tsx';
import { Icon } from '../icons/Icon.tsx';
import { InlineAlert } from '../inline-alert/InlineAlert.tsx';
import { toReact } from '../react.ts';
import { refuseSecondPress } from '../second-press.ts';
import { Textarea } from '../text-field/TextField.tsx';
import { textOf, textOr } from '../text.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { usePressGuard } from '../use-press-guard.ts';

export const DECISION_STATES = ['open', 'busy', 'applied', 'already', 'failed', 'uncertain'] as const;
export type DecisionState = (typeof DECISION_STATES)[number];

/** A text that goes with a decision: a reason, a note to the agent, another answer. */
export interface DecisionText {
  label: string;
  placeholder?: string;
}

export interface DecisionChoice {
  id: string;
  /** What the button says: "Approve". */
  label: string;
  /** What it does, shown before it is pressed: "Delivered to every session on this machine". */
  effect: string;
  /** `primary` for the one that is asked for; `quiet` ones stand at the end. */
  tone?: ButtonVariant;
  /** The ids of the `checks` that have to be ticked for it. */
  needs?: readonly string[];
  /** It needs the `note` of the bar. */
  needsNote?: boolean;
  /** A text of its own, beside its button. It can't be chosen while that is empty. */
  field?: DecisionText;
  /** Why nobody can choose it here: "Needs core 0.66". Not for a step that somebody still has to do. */
  blocked?: string | null;
  /** Asked before it is decided: "Reject this proposal? It is not offered again." */
  confirm?: string;
}

/** What was decided, on which revision, and with what. */
export interface Decision {
  choice: string;
  revision?: string;
  checks: string[];
  note: string;
  /** The text of the choice's own `field`. */
  text: string;
}

/** What is typed and not sent yet: the note, and by the id of its choice each choice's own text. */
export interface DecisionTyped {
  note: string;
  texts: Readonly<Record<string, string>>;
}
export const NOTHING_TYPED: DecisionTyped = { note: '', texts: {} };

export interface DecisionBarProps {
  choices: readonly DecisionChoice[];
  /** The one thing the bar does. Set `state` to `busy` in it, and return the promise of the work: until it settles, or `state` is
   *  `failed` or `open` again, nothing more is sent. It must settle, also when no answer comes: give the work a time limit. */
  onDecide: (decision: Decision) => void | Promise<unknown>;
  /** `uncertain`: no answer came, so it may have been applied. The choices are then not offered again. */
  state?: DecisionState;
  /** In place of the state's own words: what was applied, why it failed. */
  message?: string | null;
  /** The exact words of the fault, in a fold under a `message` that says plainly why it failed. */
  details?: string | null;
  /** The id of what is decided. Everything typed and ticked belongs to it, and goes when it changes. */
  record?: string;
  /** The revision on the page. When it changes, the ticks go and the choices wait until somebody has asked to see the new one. */
  revision?: string;
  /** Its short name: "r5". */
  revisionLabel?: string;
  /** What to say then: "An agent updated this change". */
  revisionNote?: string;
  /** Somebody wants to see the new revision: bring its beginning into view. */
  onReview?: (revision: string | undefined) => void;
  /** What has to be ticked: "I reviewed this revision". */
  checks?: readonly { id: string; label: string }[];
  /** One text for all choices. */
  note?: DecisionText;
  /** What is typed, for a host that keeps it longer than the bar is there. With it the host also empties it, once it was sent. */
  typed?: DecisionTyped;
  onTyped?: (typed: DecisionTyped) => void;
  /** More that belongs to a choice, such as the picker of a merge target. Say what is picked in the choice's `effect`. */
  children?: ReactNode;
  /** Looks up what became of a decision, in the state `uncertain`. */
  onCheck?: () => void;
  /** What follows when it is applied: `waiting`, `onNext`, `nextLabel`, `action`, `onAnnounced` of Applied confirmation. */
  after?: Pick<AppliedConfirmationProps, 'waiting' | 'onNext' | 'nextLabel' | 'action' | 'onAnnounced'>;
  /** Names the bar for assistive technology. */
  label?: string;
  className?: string;
}

const quoted = (label: string) => `“${textOr(label, 'Unnamed')}”`;

/**
 * Decision bar: the choices for one record, each with its effect and what it still needs, for the `footer` of a Side panel. It knows no kind
 * of record and decides nothing itself. Style it with `decision-bar.css`, `applied-confirmation.css`, `choice.css`, `text-field.css`,
 * `confirm.css`, `inline-alert.css`, `button.css` and `focus.css`.
 */
export function DecisionBar(props: DecisionBarProps): ReactElement {
  // Nothing that was ticked, typed or asked for one record is kept for the next.
  return <Bar key={props.record} {...props} />;
}

function Bar(props: DecisionBarProps): ReactElement {
  const { choices, onDecide, state = 'open', message, details, revision, revisionLabel, revisionNote, onReview, checks = [], note, typed, onTyped, children, onCheck, after, label = 'Decision', className } = props;
  if (!DECISION_STATES.includes(state)) throw new Error(`DecisionBar: unknown state ${String(state)}`);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState(revision);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [own, setOwn] = useState(NOTHING_TYPED);
  const { note: noted, texts } = typed ?? own;
  /** The choice whose question is open. */
  const [asked, setAsked] = useState<string | null>(null);
  /** The choice that was sent, until something is ticked or typed: it can be tried again only as it was. */
  const [last, setLast] = useState<string | null>(null);
  const type = (next: Partial<DecisionTyped>) => {
    setLast(null);
    setOwn({ note: noted, texts, ...next });
    onTyped?.({ note: noted, texts, ...next });
  };
  /** The failure was of the revision before. */
  const [over, setOver] = useState(false);
  /** The decision that the host still works on. Each has a token of its own, so that an old promise does not end a newer one. */
  const sent = useRef<symbol | null>(null);
  // The host has given its answer, also where its promise is still on the way.
  useLayoutEffect(() => { if (state === 'failed' || state === 'open') sent.current = null; }, [state]);

  const ended = state === 'busy' || state === 'applied' || state === 'already' || state === 'uncertain';
  const phase = ended ? state : revision !== read ? 'stale' : over ? 'open' : state;
  if (over && state !== 'failed') setOver(false);
  // What was ticked and asked was about the revision before. A text stays: it is work, and somebody can still read it before it is sent.
  if (phase === 'stale' && (ticked.length || asked !== null || last !== null)) {
    setTicked([]);
    setAsked(null);
    setLast(null);
  }
  const tooSoon = usePressGuard(phase);

  const missing = (choice: DecisionChoice): string | undefined => {
    if (textOf(choice.blocked)) return textOf(choice.blocked);
    const open = (choice.needs ?? []).filter((need) => !ticked.includes(need)).map((need) => {
      const found = checks.find((c) => c.id === need);
      if (!found) throw new Error(`DecisionBar: ${choice.id} needs ${need}, which is not one of the checks`);
      return quoted(found.label);
    });
    if (open.length) return `First tick ${open.join(' and ')}`;
    if (choice.needsNote && !noted.trim()) return `First fill in ${quoted(note?.label ?? 'Note')}`;
    if (choice.field && !texts[choice.id]?.trim()) return `First fill in ${quoted(choice.field.label)}`;
    return undefined;
  };
  const decide = (choice: DecisionChoice) => {
    if (sent.current || missing(choice)) return; // a second press before the page has changed, or while the host still works on the first
    const token = Symbol(choice.id);
    sent.current = token;
    setLast(choice.id);
    const decision = { choice: choice.id, revision, checks: ticked.filter((t) => checks.some((c) => c.id === t)), note: noted.trim(), text: choice.field ? (texts[choice.id] ?? '').trim() : '' };
    // An error of the host is still reported as its own.
    void (async () => { try { await onDecide(decision); } finally { if (sent.current === token) sent.current = null; } })();
  };

  // A question whose choice lost what it needs is not asked any more.
  const asking = choices.some((c) => c.id === asked && !missing(c)) ? asked : null;
  // Nor again once it has it: the question would come back in the middle of a word.
  if (asked !== null && asking === null) setAsked(null);
  const offers = phase === 'open' || phase === 'failed';
  // A question that closes gives the focus back to its own choice, where that is still offered. Everything else that goes leaves it to the bar.
  const before = useRef(asking);
  const keepFocus = useLostFocus(() => (offers && asking === null && choices.some((c) => c.id === before.current && c.confirm) ? null : root.current));
  useLayoutEffect(() => { before.current = asking; });

  const draw = (choice: DecisionChoice) => {
    const { tone = 'secondary', field, confirm } = choice;
    const effectId = `${id}-${choice.id}`;
    const needs = missing(choice);
    const blocked = Boolean(textOf(choice.blocked));
    const button = (
      <Button variant={tone} aria-describedby={effectId} disabledReason={needs} blocked={blocked} onClick={confirm ? undefined : (e) => { if (!tooSoon(e)) decide(choice); }}>
        {textOr(choice.label, 'Unnamed choice')}
      </Button>
    );
    return (
      <div key={choice.id} data-part="choice" data-tone={tone} data-lacks={needs === undefined ? undefined : true} data-wide={field || asking !== null ? true : undefined} hidden={asking !== null && asking !== choice.id}>
        <span id={effectId} data-part="effect" dir="auto">{textOr(choice.effect, 'What this does is not known')}</span>
        {field ? <Textarea rows={1} aria-label={field.label} placeholder={field.placeholder} value={texts[choice.id] ?? ''} onChange={(e) => type({ texts: { ...texts, [choice.id]: e.target.value } })} /> : null}
        {confirm ? (
          <InlineConfirm
            question={confirm} confirmLabel={textOr(choice.label, 'Confirm')} tone={tone === 'destructive' ? 'destructive' : 'plain'} trigger={button}
            open={asking === choice.id} onOpenChange={(opens) => setAsked(opens ? choice.id : null)} onConfirm={() => decide(choice)}
          />
        ) : button}
      </div>
    );
  };

  // What is picked in the `children` is not known here, so with them only the choices themselves send again.
  const repeats = children ? undefined : choices.find((c) => c.id === last && !missing(c));
  /** As many choices as stand side by side where there is room; one alone is not as wide as the bar. */
  const columns = Math.max(2, choices.filter((c) => c.tone !== 'quiet' && !c.field).length);
  const tick = (check: string, on: boolean) => {
    setAsked(null);
    setLast(null);
    setTicked(on ? [...ticked, check] : ticked.filter((t) => t !== check));
  };
  const line = phase === 'busy' ? textOr(message, 'Applying decision…')
    : phase === 'uncertain' ? textOr(message, 'No answer came, so it is not known whether this was applied')
    : phase === 'stale' ? `${textOr(revisionNote, 'This was changed while you had it open')}; review the new revision`
    : '';
  return (
    <div
      ref={root} role="group" aria-label={label} tabIndex={-1} data-state={asking !== null && offers ? 'confirming' : phase}
      className={className ? `dodd-decision dodd-focus ${className}` : 'dodd-decision dodd-focus'} {...keepFocus}
      // Every button here can go with its press. A field is not a button: a double click in it selects a word.
      onClickCapture={(e: MouseEvent) => { if ((e.target as Element).closest('button')) refuseSecondPress(e.nativeEvent); }}
    >
      <div data-part="line" data-empty={line ? undefined : true}>
        {/* Always there, so that its words are announced when they come. */}
        <span data-part="status" role="status">
          {line ? <span data-part="glyph" aria-hidden="true">{phase === 'busy' ? toReact(spinnerTree) : <Icon name="alert-triangle" />}</span> : null}
          {line ? <span dir="auto">{line}</span> : null}
        </span>
        {phase === 'busy' && textOf(revisionLabel) ? <span data-part="revision">{textOf(revisionLabel)}</span> : null}
        {phase === 'uncertain' && onCheck ? <Button onClick={(e) => { if (!tooSoon(e)) onCheck(); }}>Check again</Button> : null}
        {phase === 'stale' ? (
          <Button
            onClick={(e) => {
              if (tooSoon(e)) return;
              setRead(revision);
              setOver(state === 'failed');
              onReview?.(revision);
            }}
          >
            {textOf(revisionLabel) ? `Review ${textOf(revisionLabel)}` : 'Review it'}
          </Button>
        ) : null}
      </div>
      <AppliedConfirmation {...after} text={phase === 'applied' || phase === 'already' ? (message ?? '') : null} already={phase === 'already'} />
      {phase === 'failed' ? (
        <InlineAlert
          tone="error" text={textOr(message, 'Could not apply this decision')} sources={textOf(details) ? [{ name: 'What was reported', reason: details }] : null} sourceNoun={null} focusAfter={root}
          action={repeats ? <Button onClick={(e) => { if (!tooSoon(e)) decide(repeats); }}>{`Try ${quoted(repeats.label)} again`}</Button> : undefined}
        />
      ) : null}
      {offers && (checks.length || note || children) ? (
        <div data-part="needs">
          {checks.map((c) => <Checkbox key={c.id} label={c.label} checked={ticked.includes(c.id)} onChange={(e) => tick(c.id, e.target.checked)} />)}
          {children}
          {note ? <Textarea rows={1} aria-label={note.label} placeholder={note.placeholder} value={noted} onChange={(e) => type({ note: e.target.value })} /> : null}
        </div>
      ) : null}
      {offers ? <div data-part="choices" style={{ '--_columns': columns } as CSSProperties}>{choices.map(draw)}</div> : null}
    </div>
  );
}
