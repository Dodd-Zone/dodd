'use client';
import { createContext, Fragment, useContext, useId, useLayoutEffect, useRef, useState, type ElementType, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from '../button/Button.tsx';
import { EmptyState } from '../empty-state/EmptyState.tsx';
import { InlineAlert } from '../inline-alert/InlineAlert.tsx';
import type { InlineAlertOptions } from '../inline-alert/tree.ts';
import { PanelHeader, type RecordHeaderProps } from '../record-header/RecordHeader.tsx';
import { refuseSecondPress } from '../second-press.ts';
import { sectionHeader, type SectionHeaderProps } from '../section-header/SectionHeader.tsx';
import type { HeadingLevel } from '../section-header/tree.ts';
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
  /** The id of the record that is open. When it changes, the panel shows another one: it goes to its top, and takes focus. The header and `children` start anew, so nothing typed or asked for one record stands under the next; `footer` stays. */
  record: string;
  /** What became of reading the record. The panel stays mounted through all of them. */
  state?: PanelState;
  /** In place of the words of `missing` or `error`: what is wrong, and what to do about it. */
  message?: string | null;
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
  /** Stays in view at the lower edge: the decision, or Delete. Only while the state is `ready`: nobody decides on a record that could not be read. It stays when `record` changes, so a question or a Decision bar in it needs the `record` too. */
  footer?: ReactNode;
  /** PanelSections. Only while the state is `ready`. */
  children?: ReactNode;
  className?: string;
}

export type SidePanelProps = PanelProps & ({
  /** How it stands. `auto` follows the window; `sheet` is for a page without a list, `page` for a record at an address of its own. */
  form?: Exclude<PanelForm, 'page'>;
  /** ✕, Escape and a press beside a sheet. The host changes its address and takes the panel away. */
  onClose: () => void;
} | { form: 'page'; onClose?: () => void });

const BLANK: Record<PanelState, string> = { ready: 'Untitled', loading: 'Loading…', missing: 'Not found', error: 'Could not be read' };
/** Said when reading ends. An error is an alert of its own. */
const SAID: Partial<Record<PanelState, string>> = { ready: 'Loaded', missing: BLANK.missing };
const ROLE = { panel: 'complementary', sheet: 'dialog', page: 'region' } as const;
/** The level of the sections: right under the title of the record, or in its place where the page shows that title. */
const SectionLevel = createContext<HeadingLevel>(3);
const isNothing = (node: ReactNode) => node === undefined || node === null || typeof node === 'boolean' || node === '';

/**
 * Side panel: one record beside its list, in a sheet, or as a page of the phone; the same elements in all three. It never reads or writes an address.
 * Style it with `side-panel.css`, `record-header.css`, `section-header.css`, `button.css`, `tooltip.css`, `text-link.css`, `skeleton.css`, `row.css`,
 * `empty-state.css`, `inline-alert.css`, `disclosure.css`, `key.css`, `status.css` and `focus.css`.
 */
export function SidePanel(props: SidePanelProps): ReactElement {
  const {
    record, form: wanted = 'auto', state = 'ready', message, sources, onRetry, retrying, onClose, fullPage, as, takeFocus = true, list, footer, children, className,
    title, onRename, ...header
  } = props;
  if (!PANEL_STATES.includes(state)) throw new Error(`unknown panel state: ${String(state)}`);
  const form = usePanelForm(wanted);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const target = useRef<HTMLElement>(null);
  const tooSoon = usePressGuard(record);
  const [read, setRead] = useState({ record, state, said: '' });
  if (read.state !== state || read.record !== record) setRead({ record, state, said: read.state === state ? '' : (SAID[state] ?? '') });

  // Before the hooks that use it.
  useLayoutEffect(() => { target.current = heading.current ?? root.current; });
  const ready = state === 'ready';
  const hasFooter = ready && !isNothing(footer);
  useRoom(root, top, bottom, hasFooter);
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

  const name = textOr(title, BLANK[state]);
  const { hideTitle = false, level = 2 } = header;
  const sections = Math.min(hideTitle ? level : level + 1, 6) as HeadingLevel;
  const link = isSafeHref(fullPage) && fullPage !== '';
  return (
    <>
      {form === 'sheet' ? <div className="dodd-panel-scrim" onClickCapture={guard} onClick={close} /> : null}
      <div
        ref={root} role={ROLE[form]} aria-modal={form === 'sheet' || undefined} tabIndex={-1} data-form={wanted} data-state={state}
        aria-labelledby={hideTitle ? undefined : `${id}-title`} aria-label={hideTitle ? name : undefined}
        className={className ? `dodd-panel dodd-focus ${className}` : 'dodd-panel dodd-focus'} onClickCapture={guard} {...keepFocus}
      >
        <div ref={top} data-part="header">
          <PanelHeader
            {...header} title={title} blank={BLANK[state]} record={record} titleRef={heading} onRename={ready ? onRename : undefined}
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
          {state === 'loading' ? <div data-part="notice"><Skeleton label={textOf(title) ? `Loading ${name}` : 'Loading the record'} layout={{}} note /></div> : null}
          {state === 'missing' ? <div data-part="notice"><EmptyState text={textOr(message, 'This record is not there any more. It may have been moved or deleted.')} /></div> : null}
          {state === 'error' ? <div data-part="notice"><InlineAlert tone="error" text={textOr(message, 'Could not read this record; try again.')} sources={sources} onRetry={onRetry} retrying={retrying} focusAfter={target} /></div> : null}
          {ready ? <SectionLevel key={record} value={sections}>{children}</SectionLevel> : null}
        </div>
        {hasFooter ? <div ref={bottom} data-part="footer">{footer}</div> : null}
        <span data-part="spoken" role="status">{read.said}</span>
      </div>
    </>
  );
}

export interface PanelSectionProps extends Omit<SectionHeaderProps, 'title'> {
  /** Without one the section has no header, so no count and no action either. */
  title?: string | null;
  /** What assistive technology calls a section that has no title. */
  label?: string;
  children?: ReactNode;
}

/** One section of a record: its Section header over its content. Goes into a SidePanel. */
export function PanelSection({ children, className, label, title, ...header }: PanelSectionProps): ReactElement {
  const id = useId();
  const level = useContext(SectionLevel);
  const titled = textOf(title) !== '';
  return (
    <section aria-labelledby={titled ? id : undefined} aria-label={titled ? undefined : textOf(label) || undefined} className={className ? `dodd-panel-section ${className}` : 'dodd-panel-section'}>
      {titled ? sectionHeader({ level, ...header, title }, id) : null}
      {children}
    </section>
  );
}
