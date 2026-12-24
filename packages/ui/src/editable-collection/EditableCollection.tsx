'use client';
import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ElementType, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { Disclosure } from '../disclosure/Disclosure.tsx';
import { useMergedRef } from '../host-events.ts';
import { Icon } from '../icons/Icon.tsx';
import { refuseSecondPress } from '../second-press.ts';
import { Select } from '../select/Select.tsx';
import { textOf, textOr } from '../text.ts';
import { TextField } from '../text-field/TextField.tsx';
import { isSafeHref } from '../text-link/tree.ts';

export interface CollectionItem {
  id: string;
  name: string;
  /** Its other settings, between the name and Remove. */
  fields?: ReactNode;
  /** What uses it: "14 tasks". It then goes only when another one takes its place. */
  usedBy?: string;
  /** The page that shows exactly those, built by the host. */
  usedHref?: string;
  /** The id of the one that takes its place once the host has saved, or "" for none (`noReplacement`). `null`: it is to go, and still
   *  needs one. Until then it stays in the list. */
  replacement?: string | null;
  /** What is wrong with it, such as a name that another one has. */
  error?: string;
}

export interface EditableCollectionProps extends Omit<ComponentPropsWithRef<'div'>, 'children'> {
  /** What they are: "Statuses". */
  label: string;
  /** What one of them is: "status". */
  noun: string;
  items: readonly CollectionItem[];
  /** Those that were removed and can come back. */
  removed?: readonly { id: string; name: string }[];
  onAdd?: () => void;
  onRename?: (id: string, name: string) => void;
  /** `to` is its new place, from 0. */
  onMove?: (id: string, to: number) => void;
  onRemove?: (id: string, replacement?: string) => void;
  onRestore?: (id: string) => void;
  /** One that is used may go without a replacement; this is what that choice is called: "No priority". */
  noReplacement?: string;
  headingLevel?: 2 | 3 | 4;
  /** A form section around it already says what they are: no heading, and Add comes after the list. */
  hideLabel?: boolean;
  /** The host's router link, for `usedHref`. */
  as?: ElementType;
}

const nameOf = (item: { name: string }) => textOr(item.name, 'the new one');
/** The id of what takes the place of an item in the end: the one that was chosen may go too. */
const standIn = (item: CollectionItem, items: readonly CollectionItem[]): string | null => {
  const seen = new Set([item.id]);
  let id = item.replacement ?? undefined;
  while (id !== undefined && !seen.has(id)) {
    seen.add(id);
    const next = items.find((i) => i.id === id)?.replacement ?? undefined;
    if (next === undefined) return id;
    id = next;
  }
  return id ?? null;
};

/**
 * Editable collection: things of one kind in an order of their own, such as statuses. It keeps nothing: every change goes to the host, which
 * gives back the new `items`. Style it with `editable-collection.css`, `text-field.css`, `select.css`, `button.css`, `disclosure.css` and `focus.css`.
 */
export function EditableCollection(props: EditableCollectionProps): ReactElement {
  const { label, noun: kind, items, removed = [], onAdd, onRename, onMove, onRemove, onRestore, noReplacement, headingLevel = 3, hideLabel = false, as: Link = 'a', className, ref, ...rest } = props;
  const root = useRef<HTMLDivElement>(null);
  const rootRef = useMergedRef(root, ref);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [title, noun, none] = [textOr(label, 'Items'), textOr(kind, 'item'), textOf(noReplacement)];
  /** The one that waits for a replacement. */
  const [asking, setAsking] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const [said, setSaid] = useState('');

  // A press on Add, Remove or Restore changes the list once the host answers: then the focus goes to what came, or to what took its place.
  const before = useRef<{ ids: Set<string>; at: number; gone?: string } | null>(null);
  const expect = (at: number, gone?: string) => { before.current = { ids: new Set(items.map((i) => i.id)), at, gone }; };
  useLayoutEffect(() => {
    const was = before.current;
    if (!was) return;
    if (items.some((i) => i.id === was.gone && i.replacement !== undefined)) { // it stays until the host has saved: no focus to pass on
      before.current = null;
      return;
    }
    const came = items.findIndex((i) => !was.ids.has(i.id));
    if (came < 0 && items.length >= was.ids.size) return;
    before.current = null;
    const now = document.activeElement;
    if (now && now !== document.body && !root.current?.contains(now)) return; // somebody went on
    const row = list.current?.children[came < 0 ? Math.min(was.at, items.length - 1) : came];
    const target = row?.querySelector<HTMLElement>(came < 0 ? "[data-part='line'] > .dodd-button > button" : "[data-part='name'] > input") ?? root.current?.querySelector<HTMLElement>('.dodd-collection-add > button');
    target?.focus();
  }, [items]);

  const move = (from: number, to: number) => {
    if (from < 0 || to === from || to < 0 || to >= items.length) return;
    onMove?.(items[from].id, to);
    setSaid(`${nameOf(items[from])} is ${to + 1} of ${items.length}`);
  };
  const remove = (at: number, replacement?: string) => {
    if (items[at].replacement === undefined) expect(at, items[at].id);
    setAsking(null);
    onRemove?.(items[at].id, replacement);
    const other = items.find((i) => i.id === replacement);
    const instead = other ? nameOf(other) : replacement === '' ? none : '';
    setSaid(instead ? `${nameOf(items[at])} is replaced by ${instead}` : `${nameOf(items[at])} removed`);
  };

  const onKey = (e: KeyboardEvent, at: number) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && drag) setDrag(null);
    else {
      const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: items.length - 1 }[e.key];
      if (to === undefined || drag) return;
      move(at, to);
    }
    e.preventDefault();
    e.stopPropagation();
  };
  /** Where it would go: after every other row whose middle is above the pointer. */
  const onDrag = (e: PointerEvent, item: CollectionItem) => {
    if (drag?.id !== item.id) return;
    const others = Array.from(list.current?.children ?? []).filter((_, i) => items[i]?.id !== item.id);
    const to = others.filter((row) => { const r = row.getBoundingClientRect(); return r.top + r.height / 2 < e.clientY; }).length;
    if (to === drag.to) return;
    setDrag({ id: item.id, to });
    list.current?.children[to]?.scrollIntoView({ block: 'nearest' });
  };
  const from = drag ? items.findIndex((i) => i.id === drag.id) : -1;
  const handle = (item: CollectionItem, at: number) => (
    <button
      type="button"
      className="dodd-focus"
      data-part="handle"
      aria-label={`Move ${nameOf(item)}`}
      aria-describedby={`${id}-keys`}
      onKeyDown={(e) => onKey(e, at)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ id: item.id, to: at });
      }}
      onPointerMove={(e) => onDrag(e, item)}
      onPointerUp={() => {
        if (drag) move(from, drag.to);
        setDrag(null);
      }}
      onLostPointerCapture={() => setDrag(null)}
    >
      <Icon name="grip-vertical" />
    </button>
  );

  const row = (item: CollectionItem, at: number) => {
    const name = nameOf(item);
    const [usedBy, error] = [textOf(item.usedBy), textOf(item.error)];
    const replaces = items.filter((i) => i.id !== item.id && i.replacement !== undefined && standIn(i, items) === item.id).map(nameOf).join(', ');
    const use = [usedBy && `used by ${usedBy}`, replaces && `in the place of ${replaces}`].filter(Boolean).join(' and ');
    const uses = use ? use[0].toUpperCase() + use.slice(1) : 'Used by others';
    const goes = item.replacement !== undefined;
    const chosen = goes && item.replacement !== null;
    const open = goes || asking === item.id;
    const press = (e: MouseEvent) => {
      refuseSecondPress(e.nativeEvent); // the next row takes its place
      if (goes) onRestore?.(item.id);
      else if (open) setAsking(null);
      else if (!use) remove(at);
      else {
        setAsking(item.id);
        setSaid(`${name} is ${use}. Choose a replacement.`);
      }
    };
    return (
      <li
        key={item.id}
        data-part="item"
        data-moving={at === from || undefined}
        data-drop={drag && drag.to === at && at !== from ? (at < from ? 'before' : 'after') : undefined}
      >
        <div data-part="line">
          {onMove ? handle(item, at) : null}
          <span data-part="name">
            <TextField
              aria-label={`${noun[0].toUpperCase()}${noun.slice(1)} name`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-${at}` : undefined}
              value={typeof item.name === 'string' ? item.name : textOf(item.name)}
              readOnly={!onRename}
              onChange={(e) => onRename?.(item.id, e.target.value)}
            />
          </span>
          {item.fields ? <div data-part="fields">{item.fields}</div> : null}
          {error ? <span id={`${id}-${at}`} data-part="error" role="alert">{error}</span> : null}
          {onRemove ? <Button variant="quiet" aria-label={`${open ? 'Keep' : 'Remove'} ${name}`} onClick={press}>{open ? 'Keep' : 'Remove'}</Button> : null}
        </div>
        {open ? (
          <div data-part="replace">
            <span data-part="used">{isSafeHref(item.usedHref) && item.usedHref ? <Link className="dodd-focus" href={item.usedHref}>{uses}</Link> : uses}{` · ${chosen ? 'replaced by' : 'choose a replacement'}`}</span>
            <span data-part="choice">
              <Select
                aria-label={`Replacement for ${name}`}
                placeholder={`Choose a ${noun}`}
                empty={`There is no other ${noun}`}
                options={[...(none ? [{ value: '', label: none }] : []), ...items.filter((i) => i.id !== item.id && i.replacement === undefined).map((i) => ({ value: i.id, label: nameOf(i) }))]}
                value={standIn(item, items)}
                onValueChange={(next) => remove(at, next)}
              />
            </span>
          </div>
        ) : null}
      </li>
    );
  };

  const Heading = `h${headingLevel}` as const;
  const add = onAdd ? <Button icon="plus" className="dodd-collection-add" onClick={(e) => { refuseSecondPress(e.nativeEvent); expect(items.length); onAdd(); }}>{`Add ${noun}`}</Button> : null;
  return (
    <div {...rest} ref={rootRef} className={className ? `dodd-collection ${className}` : 'dodd-collection'}>
      {hideLabel ? null : <div data-part="head"><Heading id={`${id}-title`} data-part="title" dir="auto">{title}</Heading>{add}</div>}
      <ul ref={list} data-part="items" aria-label={title}>{items.map(row)}</ul>
      {items.length ? null : <p data-part="empty">{`There is no ${noun} yet`}</p>}
      {hideLabel ? add : null}
      {removed.length ? (
        <Disclosure label="Trash" detail={`${removed.length} removed`}>
          <ul data-part="removed" aria-label={`Removed ${title.toLowerCase()}`}>
            {removed.map((item) => (
              <li key={item.id}>
                <span dir="auto">{nameOf(item)}</span>
                {onRestore ? (
                  <Button
                    variant="quiet"
                    aria-label={`Restore ${nameOf(item)}`}
                    onClick={(e) => {
                      refuseSecondPress(e.nativeEvent);
                      expect(items.length);
                      onRestore(item.id);
                      setSaid(`${nameOf(item)} is back`);
                    }}
                  >
                    Restore
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      <span id={`${id}-keys`} hidden>The arrow keys move it.</span>
      <span data-part="spoken" role="status">{said}</span>
    </div>
  );
}
