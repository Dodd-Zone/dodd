'use client';
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ElementType, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from '../button/Button.tsx';
import { EmptyState } from '../empty-state/EmptyState.tsx';
import { InlineAlert } from '../inline-alert/InlineAlert.tsx';
import type { InlineAlertOptions } from '../inline-alert/tree.ts';
import { OpenQuestions } from '../open-questions.ts';
import { PanelHeader, type RecordHeaderProps } from '../record-header/RecordHeader.tsx';
import { refuseSecondPress } from '../second-press.ts';
import { sectionHeader, type SectionHeaderProps } from '../section-header/SectionHeader.tsx';
import { Skeleton } from '../skeleton/Skeleton.tsx';
import { textOf, textOr } from '../text.ts';
import { TextLink } from '../text-link/TextLink.tsx';
import { isSafeHref } from '../text-link/tree.ts';
import { usePressGuard } from '../use-press-guard.ts';
import { usePanelFocus } from './use-panel-focus.ts';
import { usePanelForm, type PanelForm } from './use-panel-form.ts';
import { usePanelScroll } from './use-panel-scroll.ts';
import { useRoom } from './use-room.ts';

export const PANEL_STATES = ['ready', 'loading', 'missing', 'error'] as const;
export type PanelState = (typeof PANEL_STATES)[number];

interface PanelProps extends RecordHeaderProps {
  /** The id of the record that is open. When it changes, the panel shows another one: it goes to its top, and takes focus. Everything the host put into it starts anew, so nothing typed or asked for one record stands under the next. */
  record: string;
  /** What became of reading the record. The panel stays mounted through all of them. While a record that is already there is read again, and when that fails, it stays, with everything typed into it. */
  state?: PanelState;
  /** In place of the words of `missing` or `error`: what is wrong, and what to do about it. */
  message?: string | null;
  /** Under the words of `missing` or `error`: the one thing that still can be done, such as "Restore from trash". */
  action?: ReactNode;
  /** What could not be read, in a fold under the error. */
  sources?: InlineAlertOptions['sources'];
  /** Reads the record again. */
  onRetry?: () => void;
  retrying?: boolean;
  /** The record's own page, built by the host: "Open full page". */
  fullPage?: string | null;
  /** The host's router link, for `fullPage`. */
  as?: ElementType;
  /** False where nobody asked for this record: the first row on a page load, or a move through the list with the arrow keys. A sheet takes focus anyway. */
  takeFocus?: boolean;
  /** The list beside the panel. Focus goes back to the record's row in it, or to what remains. */
  list?: RefObject<HTMLElement | null>;
  /** Stays in view at the lower edge: the decision, or Delete. Not before the record has been read. */
  footer?: ReactNode;
  /** For a tall footer that is needed only after reading: on a phone it stands under the text once it takes 40% of what is seen above the tab bar, not only from half of the panel. */
  footerYields?: boolean;
  /** PanelSections. Not before the record has been read. Pass the same ones while it is read again. */
  children?: ReactNode;
  className?: string;
}

export type SidePanelProps = PanelProps & ({
  /** How it stands. `auto` follows the window; `sheet` is for a page without a list, `page` for a record at an address of its own. */
  form?: Exclude<PanelForm, 'page'>;
  /** ✕, Escape and a press beside a sheet. The host changes its address and takes the panel away. */
  onClose: () => void;
} | { form: 'page'; onClose?: () => void });

/** What the status line says of it. Other words than those of the notice, which would else stand twice, and be read twice. */
const GONE_SAID = 'Record not found';
const BLANK: Record<PanelState, string> = { ready: 'Untitled', loading: 'Loading…', missing: 'Not found', error: 'Could not be read' };
const ROLE = { panel: 'complementary', sheet: 'dialog', page: 'region' } as const;
const isNothing = (node: ReactNode) => node === undefined || node === null || typeof node === 'boolean' || node === '';

/**
 * Side panel: one record beside its list, in a sheet, or as a page of the phone; the same elements in all three. It never reads or writes an address.
 * Style it with `side-panel.css`, `record-header.css`, `section-header.css`, `button.css`, `tooltip.css`, `text-link.css`, `skeleton.css`, `row.css`,
 * `empty-state.css`, `inline-alert.css`, `disclosure.css`, `key.css`, `status.css` and `focus.css`.
 */
export function SidePanel(props: SidePanelProps): ReactElement {
  const {
    record, form: wanted = 'auto', state = 'ready', message, action, sources, onRetry, retrying, onClose, fullPage, as, takeFocus = true, list, footer, footerYields = false, children, className,
    title, onRename, ...header
  } = props;
  if (!PANEL_STATES.includes(state)) throw new Error(`unknown panel state: ${String(state)}`);
  const form = usePanelForm(wanted);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const over = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const target = useRef<HTMLElement>(null);
  const tooSoon = usePressGuard(record);
  const [read, setRead] = useState({ record, state, drawn: state === 'ready', said: '' });
  // Once it has been read, a record stays through every other reading: what somebody types into it must not go.
  const drawn = state === 'ready' || (state !== 'missing' && read.drawn && read.record === record);
  if (read.state !== state || read.record !== record) {
    setRead({ record, state, drawn, said: state === 'ready' && read.state !== 'ready' ? 'Loaded' : state === 'loading' && drawn ? 'Reading this record again' : '' });
  }

  // A record that is not there is said once the status line is there, also in a panel that is drawn so from the start, and again for another record.
  const missing = state === 'missing';
  const [told, setTold] = useState<string | null>(null);
  useEffect(() => setTold(missing ? record : null), [missing, record]);

  const [asked] = useState(() => new Map<object, string>());
  const questions = useMemo(() => ({ record, asked }), [record, asked]);

  // Before the hooks that use it.
  useLayoutEffect(() => { target.current = heading.current ?? root.current; });
  const hasFooter = drawn && !isNothing(footer);
  // Once everything of this record has been drawn, what was asked about the one before is over.
  useEffect(() => {
    if (drawn) asked.forEach((of, question) => { if (of !== record) asked.delete(question); });
  }, [drawn, record, asked]);
  useRoom(root, top, over, bottom, drawn && state === 'error', hasFooter, footerYields);
  usePanelScroll(root, record, wanted, form, takeFocus); // first, because focus may scroll too
  const keepFocus = usePanelFocus({ root, target, list, record, form, alone: wanted === 'page', takeFocus, onClose });

  // The second press of the double click that opened this record is not meant for what now stands under it.
  const guard = (e: MouseEvent) => {
    if (!tooSoon(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  // Closing takes the button away: its second press must not open the row that then stands there.
  const close = (e: MouseEvent) => {
    refuseSecondPress(e.nativeEvent);
    onClose?.();
  };

  const blank = BLANK[drawn ? 'ready' : state];
  const name = textOr(title, blank);
  const { hideTitle = false } = header;
  const link = isSafeHref(fullPage) && fullPage !== '';
  return (
    <OpenQuestions value={questions}>
      {form === 'sheet' ? <div className="dodd-panel-scrim" onClickCapture={guard} onClick={close} /> : null}
      <div
        ref={root} role={ROLE[form]} aria-modal={form === 'sheet' || undefined} tabIndex={-1} data-form={wanted} data-state={state}
        aria-labelledby={hideTitle ? undefined : `${id}-title`} aria-label={hideTitle ? name : undefined}
        className={className ? `dodd-panel dodd-focus ${className}` : 'dodd-panel dodd-focus'} onClickCapture={guard} {...keepFocus}
      >
        {state === 'loading' && drawn ? <span data-part="reading" aria-hidden /> : null}
        <div ref={top} data-part="header">
          <PanelHeader
            {...header} title={title} blank={blank} record={record} titleRef={heading} onRename={drawn ? onRename : undefined}
            titleAttrs={[['id', `${id}-title`], ['class', 'dodd-focus'], ['tabindex', '-1']]}
            lineId={`${id}-line`}
            tools={link || onClose ? (
              <>
                {link ? <TextLink href={fullPage} label="Open full page" kind="page" as={as} /> : null}
                {onClose ? <Button icon="x" label="Close panel" variant="quiet" onClick={close} /> : null}
              </>
            ) : undefined}
          />
        </div>
        <div data-part="body" aria-busy={state === 'loading' || undefined}>
          {state === 'loading' && !drawn ? <div data-part="notice"><Skeleton label={textOf(title) ? `Loading ${name}` : 'Loading the record'} layout={{}} note /></div> : null}
          {state === 'missing' ? <div data-part="notice"><EmptyState text={textOr(message, 'This record is not there any more. It may have been moved or deleted.')} action={action} /></div> : null}
          {state === 'error' ? <div ref={over} data-part="notice"><InlineAlert tone="error" text={textOr(message, 'Could not read this record; try again.')} sources={sources} action={action} onRetry={onRetry} retrying={retrying} focusAfter={target} /></div> : null}
          {drawn ? <Fragment key={record}>{children}</Fragment> : null}
        </div>
        {hasFooter ? <div ref={bottom} data-part="footer"><Fragment key={record}>{footer}</Fragment></div> : null}
        <span data-part="spoken" role="status">{missing ? (told === record ? GONE_SAID : '') : read.said}</span>
      </div>
    </OpenQuestions>
  );
}

export interface PanelSectionProps extends SectionHeaderProps {
  children?: ReactNode;
}

/** One section of a record: its Section header over its content. Goes into a SidePanel. */
export function PanelSection({ children, className, ...header }: PanelSectionProps): ReactElement {
  const id = useId();
  return (
    <section aria-labelledby={id} className={className ? `dodd-panel-section ${className}` : 'dodd-panel-section'}>
      {sectionHeader(header, id)}
      {children}
    </section>
  );
}
