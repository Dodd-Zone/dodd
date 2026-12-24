'use client';
import { useId, useLayoutEffect, useRef, useState, type FocusEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { Field } from '../field/Field.tsx';
import { refuseSecondPress } from '../second-press.ts';
import { countOf, NO_TEXT, textOr } from '../text.ts';

/** More filters than this, the order counted as one, do not fit one line, and nobody uses them. */
export const MOST_CONTROLS = 4;

export interface ToolbarFilter {
  id: string;
  /** The filter's control, with its chosen value in it: "Status: Open". */
  control: ReactNode;
  /** Choice chips in its place where the filters are folded, for a filter with two to four options. */
  chips?: ReactNode;
  /** Names the chips: "Status". */
  label?: string;
}

/** Choosing several records takes the place of the tools. */
export interface ToolbarSelection {
  count: number;
  /** What happens to all of them: a reason field, "Reject 2". */
  children?: ReactNode;
  onCancel: () => void;
}

export interface RegisterToolbarProps {
  /** Names the toolbar, for assistive technology: "Filter tasks". */
  label: string;
  /** A Search field. */
  search?: ReactNode;
  /** At most four, or three beside a `sort`. */
  filters?: readonly ToolbarFilter[];
  /** Only where the list can be sorted. */
  sort?: ReactNode;
  /** How many filters are not at their first value. It stands on the button that unfolds them: "Filters · 2". */
  active?: number;
  /** Back to the first values. Pass it only while there is something to clear: without it there is no "Clear". */
  onClear?: () => void;
  /** "24 of 61". `null` is a number that could not be read. Without `shown` there is no count, without `total` only that one. */
  shown?: number | null;
  total?: number | null;
  /** There may be more than `total`, because something could not be read: "24 of 61+", said as "24 of at least 61". */
  atLeast?: boolean;
  /** The count is announced and not drawn: what stands under the toolbar shows numbers of its own, such as a board. */
  countUnseen?: boolean;
  /** The View switch. */
  view?: ReactNode;
  /** The page's main button. */
  action?: ReactNode;
  /** A Menu. */
  more?: ReactNode;
  /** Adds "Select", for lists where several records can be acted on at once. The host then passes a `selection`. */
  onSelect?: () => void;
  selection?: ToolbarSelection | null;
  /** `box` stands in a frame, `flat` on a line. */
  variant?: 'flat' | 'box';
  className?: string;
}

const isShown = (e: Element | null | undefined): e is HTMLElement => e instanceof HTMLElement && e.getClientRects().length > 0;

/**
 * Register toolbar: search, filters, sort and count of a list. The values are the host's. In a narrow place the filters fold behind one button.
 * Style it with `toolbar.css`, `button.css`, `field.css`, `focus.css` and the CSS of what it holds.
 */
export function RegisterToolbar({ label, search, filters = [], sort, active, onClear, shown, total, atLeast = false, countUnseen = false, view, action, more, onSelect, selection, variant = 'flat', className }: RegisterToolbarProps): ReactElement {
  const controls = filters.length + (sort ? 1 : 0);
  if (controls > MOST_CONTROLS) throw new Error(`RegisterToolbar: at most ${MOST_CONTROLS} filters, the order counted as one, not ${controls}`);
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const select = useRef<HTMLButtonElement>(null);
  const selecting = Boolean(selection);
  const folds = filters.length > 0 || Boolean(sort);

  // The bar and the tools take each other's place, and what stood beside "Clear" moves there: a second press at that spot is meant for neither.
  const press = useRef<MouseEvent>(null);
  const clears = Boolean(onClear);
  useLayoutEffect(() => {
    if (press.current) refuseSecondPress(press.current);
  }, [selecting, clears]);

  /** Focus is in the toolbar. React reports no blur for an element it removes or hides, so this still says so when it is gone. */
  const held = useRef(false);
  const chosen = useRef(selecting);
  useLayoutEffect(() => {
    const done = chosen.current && !selecting;
    chosen.current = selecting;
    const now = document.activeElement;
    const lost = !now || now === document.body || (root.current?.contains(now) && !isShown(now));
    if (!held.current || !lost) return;
    const next = selecting ? bar.current : [done ? select.current : null, toggle.current, ...Array.from(root.current?.querySelectorAll<HTMLElement>('input, select, button') ?? [])].find(isShown);
    next?.focus({ preventScroll: true });
  });

  const n = countOf(shown);
  const all = countOf(total);
  const least = atLeast && n !== undefined && (total === undefined || all !== undefined);
  const counted = (before: string, after: string) => (shown === undefined ? '' : n === undefined ? NO_TEXT : total === undefined ? `${before}${n}${after}` : `${n} of ${before}${all ?? NO_TEXT}${after}`);
  const count = counted('', least ? '+' : '');
  const picked = `${countOf(selection?.count) ?? 0} selected`;
  const clear = onClear ? <Button variant="quiet" onClick={onClear}>Clear</Button> : null;
  return (
    <div
      ref={root}
      role="group"
      aria-label={textOr(label, 'Filters')}
      className={className ? `dodd-toolbar ${className}` : 'dodd-toolbar'}
      data-variant={variant}
      onClickCapture={(e) => { press.current = e.nativeEvent; }}
      onFocus={() => { held.current = true; }}
      onBlur={(e: FocusEvent<HTMLElement>) => { held.current = e.currentTarget.contains(e.relatedTarget); }}
    >
      {/* Hidden, not removed: what was typed in it and is not the host's yet stays. */}
      <div data-part="tools" hidden={selecting}>
        {search ? <div data-part="search">{search}</div> : null}
        {folds ? (
          <>
            <Button ref={toggle} className="dodd-toolbar-toggle" icon="filter" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
              {countOf(active) ? `Filters · ${active}` : 'Filters'}
            </Button>
            <div id={id} data-part="filters" data-open={open ? '' : undefined}>
              {filters.map((filter) => (
                <div key={filter.id} data-part="filter" data-chips={filter.chips ? '' : undefined}>
                  <div data-part="control">{filter.control}</div>
                  {filter.chips ? <div data-part="chips"><Field label={filter.label} group>{filter.chips}</Field></div> : null}
                </div>
              ))}
              {sort ? <div data-part="filter"><div data-part="control">{sort}</div></div> : null}
              {clear}
            </div>
          </>
        ) : clear}
        {onSelect ? <Button ref={select} variant="quiet" onClick={onSelect}>Select</Button> : null}
        <div data-part="end">
          {count && !countUnseen ? <span data-part="count" aria-hidden="true">{count}</span> : null}
          {view}
          {action}
          {more}
        </div>
      </div>
      {/* Focus moves here, so its name leaves the number to the live text: it is read once. */}
      {selection ? (
        <div ref={bar} role="group" aria-label="Selection" tabIndex={-1} className="dodd-focus" data-part="selection">
          <span data-part="picked" aria-hidden="true">{picked}</span>
          {selection.children}
          <Button variant="quiet" onClick={selection.onCancel}>Cancel</Button>
        </div>
      ) : null}
      {/* One place that says both numbers, always there, so that a change is announced. */}
      <span data-part="live" role="status">{selecting ? picked : count ? (n === undefined ? 'Count unavailable' : `${counted(least ? 'at least ' : '', '')} shown`) : ''}</span>
    </div>
  );
}
