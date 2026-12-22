'use client';
import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactElement, type Ref } from 'react';
import { Button } from '../button/Button.tsx';
import { ownPresses, useMergedRef } from '../host-events.ts';
import { Icon } from '../icons/Icon.tsx';
import type { IconName } from '../icons/svg.ts';
import { showAt } from '../tooltip/place.ts';
import { useOpen, type OpenProps } from '../use-open.ts';

export interface MenuItem {
  id: string;
  label: string;
  icon: IconName;
  /** Deletes or discards something: coral. */
  destructive?: boolean;
}

export interface MenuProps extends OpenProps {
  items: readonly MenuItem[];
  onSelect: (id: string) => void;
  /** The name of the button and the menu. */
  label?: string;
  className?: string;
  /** The menu's button, for example to focus it. */
  ref?: Ref<HTMLButtonElement>;
}

/** Menu: actions behind an icon-only button. Style it with `menu.css`, `button.css` and `tooltip.css`. */
export function Menu({ items, onSelect, label = 'More actions', className, ref, ...openProps }: MenuProps): ReactElement {
  const [open, setOpen] = useOpen(openProps);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const triggerRef = useMergedRef(trigger, ref);
  /** The item that has focus. React reports no blur for an element it removes, so this still names an item that is gone. */
  const held = useRef<{ item: Element; index: number } | null>(null);
  /** Which item gets focus when the list opens; null leaves focus alone. */
  const entry = useRef<'first' | 'last' | null>(openProps.defaultOpen ? null : 'first');
  const entries = () => Array.from(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  const close = () => {
    trigger.current?.focus();
    setOpen(false);
  };
  /** A press elsewhere. The page must not scroll back to the button under it, or the press would miss its target. */
  const closeFromOutside = () => {
    if (list.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  const outside = useRef(closeFromOutside);
  useLayoutEffect(() => { outside.current = closeFromOutside; });

  useLayoutEffect(() => {
    if (!open || !list.current || !trigger.current) return;
    const hide = showAt(list.current, trigger.current, { align: 'start' });
    if (entry.current) entries().at(entry.current === 'first' ? 0 : -1)?.focus();
    entry.current = 'first';
    const onPress = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) outside.current();
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      hide();
    };
  }, [open]);

  // The host closed the list or removed the item that had focus: focus goes to a remaining item, else to the button.
  useLayoutEffect(() => {
    if (!held.current || held.current.item.isConnected) return;
    const { index } = held.current;
    held.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const all = entries();
    (all[Math.min(index, all.length - 1)] ?? trigger.current)?.focus({ preventScroll: true });
  });

  const onKeyDown = (e: KeyboardEvent) => {
    ownPresses.onKeyDown(e);
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => all.at(index % all.length)?.focus();
    if (e.key === 'Tab') return open ? close() : undefined; // focus is on the button now, so Tab goes on from there
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const down = e.key === 'ArrowDown';
      if (open) go(down ? at + 1 : Math.max(at, 0) - 1);
      else {
        entry.current = down ? 'first' : 'last';
        setOpen(true);
      }
    } else if (!open) return;
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Escape') close();
    else return;
    // Handled here: a panel or dialog around the menu must not act on the same key.
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <span ref={root} className={className ? `dodd-menu ${className}` : 'dodd-menu'} onClick={ownPresses.onClick} onKeyDown={onKeyDown}>
      <Button ref={triggerRef} icon="dots" label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => (open ? close() : setOpen(true))} />
      {open ? (
        <div ref={list} id={id} role="menu" aria-label={label} popover="manual" data-part="list">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="dodd-focus"
              data-part="item"
              data-tone={item.destructive ? 'destructive' : undefined}
              onFocus={(e) => { held.current = { item: e.currentTarget, index: entries().indexOf(e.currentTarget) }; }}
              onBlur={() => { held.current = null; }}
              onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => {
                close(); // first, so that focus the host moves in onSelect stays where it puts it
                onSelect(item.id);
              }}
            >
              <Icon name={item.icon} />
              <span data-part="label">{item.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
