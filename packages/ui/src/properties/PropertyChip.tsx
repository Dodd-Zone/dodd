'use client';
import { useEffect, useRef, useState, type MouseEvent, type ReactElement, type Ref } from 'react';
import { spinnerTree } from '../button/spinner.ts';
import { InlineConfirm, type InlineConfirmProps } from '../confirm/InlineConfirm.tsx';
import { ownPresses, useMergedRef } from '../host-events.ts';
import { Icon } from '../icons/Icon.tsx';
import { InlineAlert } from '../inline-alert/InlineAlert.tsx';
import { toReact } from '../react.ts';
import { refuseSecondPress } from '../second-press.ts';
import { labelOf, valueOf, type ListOption } from '../select/options.ts';
import { useOptionList } from '../select/use-option-list.tsx';
import { statusTree, type StatusName } from '../status/glyphs.ts';
import { NO_TEXT, textOf, textOr } from '../text.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import type { OpenProps } from '../use-open.ts';

export const PROPERTY_STATES = ['idle', 'saving', 'failed', 'changed'] as const;
export type PropertyState = (typeof PROPERTY_STATES)[number];

export interface PropertyOption extends ListOption {
  /** The mark of a status, beside its word. */
  status?: StatusName;
  /** Asked before the host hears of this choice: "Put this mission on hold? Its tasks stay open." */
  confirm?: Pick<InlineConfirmProps, 'question' | 'confirmLabel' | 'tone'>;
}

export interface PropertyChipProps extends OpenProps {
  /** What it is: "Status", "Priority". It names the chip and its list. */
  label: string;
  /** The value of the option that holds now; without `options`, the words themselves. A missing one is "–". */
  value: string | number | null | undefined;
  /** In place of the option's own label: "24 Dec" for a date. */
  text?: string | null;
  /** The mark of a status, where the option has none of its own. */
  kind?: StatusName;
  /** A code, such as a key or a priority. */
  mono?: boolean;
  options?: readonly PropertyOption[];
  /** Somebody chose another value. `from` is the one that was shown, for a host that saves only over that. Without it the chip is read-only. */
  onChoose?: (value: string, from: string) => void;
  /** Set `saving` in `onChoose`. After `failed` and `changed` the chip shows `value`, and `message` beside it. */
  state?: PropertyState;
  /** While `saving`: the value on its way. */
  next?: string;
  /** Why it could not be saved, or what was changed elsewhere. */
  message?: string | null;
  /** Saves the same value again, after `failed`. */
  onRetry?: () => void;
  /** The id of the record. An open question closes when it changes, so the answer cannot reach another record. */
  record?: string;
  /** The options are on their way. */
  loading?: boolean;
  className?: string;
  /** The button of a chip that can be changed. */
  ref?: Ref<HTMLButtonElement>;
}

const NONE: readonly PropertyOption[] = [];
const WORDS = { failed: 'Could not save this change', changed: 'Changed elsewhere' };

/**
 * Property chip: one property of a record. With `onChoose` it is a button that opens the list of its values, in a Properties line or alone,
 * as the status in a record header. It saves nothing itself. Style it with `properties.css`, `select.css`, `sheet.css`, `status.css`, `confirm.css`,
 * `inline-alert.css`, `button.css` and `focus.css`.
 */
export function PropertyChip(props: PropertyChipProps): ReactElement {
  // Nothing of one record is kept for the next: no question, no words.
  return <Chip key={props.record} {...props} />;
}

function Chip(props: PropertyChipProps): ReactElement {
  const { label, value, text, kind, mono = false, options = NONE, onChoose, state = 'idle', next, message, onRetry, loading, open, defaultOpen, onOpenChange, className, ref } = props;
  if (!PROPERTY_STATES.includes(state)) throw new Error(`PropertyChip: unknown state ${String(state)}`);
  const root = useRef<HTMLSpanElement>(null);
  const control = useRef<HTMLButtonElement>(null);
  const controlRef = useMergedRef(control, ref);
  const name = textOr(label, 'Unnamed property');
  const current = textOf(value);
  const saving = state === 'saving';
  /** A choice that waits for its answer, and the value it was made over. */
  const [asked, setAsked] = useState<{ option: PropertyOption; from: string } | null>(null);
  /** The value changed under an open question. */
  const [moved, setMoved] = useState(false);

  const list = useOptionList({
    options, loading, open, defaultOpen, values: [current], several: false, disabled: saving || !onChoose, names: { 'aria-label': name }, root, control,
    onOpenChange: (opens) => {
      if (opens) {
        setAsked(null);
        setMoved(false);
      }
      onOpenChange?.(opens);
    },
    onPick: (picked) => {
      const option = options.find((o) => valueOf(o) === picked);
      if (!option || picked === current) return;
      if (option.confirm) setAsked({ option, from: current });
      else onChoose?.(picked, current);
    },
  });
  // Also when the chip can not be changed any more. In a line it has no box of its own, so there the line takes the focus.
  const keepFocus = useLostFocus(() => control.current ?? root.current?.closest<HTMLElement>('.dodd-properties') ?? root.current);

  const shown = saving && next !== undefined ? next : current;
  const option = options.find((o) => valueOf(o) === shown);
  const word = (saving ? '' : textOf(text)) || (option ? labelOf(option) : shown || NO_TEXT);
  const mark = option?.status ?? kind;
  /** Announced when a change has worked: the word on the button alone is not. */
  const [saved, setSaved] = useState(false);
  const before = useRef(state);
  useEffect(() => {
    if (before.current === state) return;
    setSaved(before.current === 'saving' && state === 'idle');
    before.current = state;
  }, [state]);

  const content = (
    <span data-part="value" dir="auto">
      {saving ? <span data-part="saving">{toReact(spinnerTree)}<span>{word}</span></span> : mark ? toReact(statusTree(mark, { label: word })) : word}
    </span>
  );
  const problem = state === 'failed' || state === 'changed' ? state : moved ? 'changed' : null;
  return (
    <span
      ref={root} tabIndex={-1} className={className ? `dodd-property dodd-focus ${className}` : 'dodd-property dodd-focus'} data-state={problem ?? state} data-mono={mono || undefined}
      {...ownPresses} {...keepFocus}
      onBlur={(e) => { keepFocus.onBlur(); list.onBlur(e); }}
      // Every press here can take its own button away.
      onClickCapture={(e: MouseEvent) => refuseSecondPress(e.nativeEvent)}
    >
      {onChoose ? (
        <button
          {...list.aria}
          ref={controlRef}
          type="button"
          className="dodd-focus"
          data-part="control"
          aria-label={name}
          aria-busy={saving || undefined}
          aria-disabled={saving || undefined}
          onClick={(e) => { if (!saving) list.toggle(e); }}
          onKeyDown={(e) => { if (!saving) list.onKeyDown(e); }}
          // Firefox turns the end of Space into a click, also when its start was handled.
          onKeyUp={(e) => { if (e.key === ' ') e.preventDefault(); }}
        >
          {content}
          <Icon name="chevron-down" />
        </button>
      ) : (
        <span data-part="fact"><span data-part="spoken">{`${name}: `}</span>{content}</span>
      )}
      {onChoose ? <span data-part="spoken" role="status">{saving ? `Saving ${name}: ${word}` : saved ? `${name}: ${word}` : ''}</span> : null}
      {onChoose ? (
        <InlineConfirm
          className="dodd-property-question"
          question={asked?.option.confirm?.question ?? ''} confirmLabel={asked?.option.confirm?.confirmLabel ?? 'Change'} tone={asked?.option.confirm?.tone}
          // Another value under the question: it closes.
          record={current} open={asked !== null}
          onOpenChange={() => {
            setMoved(asked !== null && asked.from !== current);
            setAsked(null);
          }}
          onConfirm={() => { if (asked) onChoose(valueOf(asked.option), asked.from); }}
        />
      ) : null}
      {problem && !asked ? (
        <InlineAlert
          tone={problem === 'failed' ? 'error' : 'warning'} text={textOr(message, problem === 'failed' ? WORDS.failed : `${WORDS.changed}: now ${word}`)}
          onRetry={problem === 'failed' ? onRetry : undefined} focusAfter={control}
        />
      ) : null}
      {list.view()}
    </span>
  );
}
