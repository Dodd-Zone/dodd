'use client';
import { useLayoutEffect, useRef, type MouseEvent, type ReactElement, type ReactNode, type Ref, type SyntheticEvent } from 'react';
import { useMergedRef } from '../host-events.ts';
import { slot, toReact } from '../react.ts';
import type { Plain } from '../row/tree.ts';
import { useOpen, type OpenProps } from '../use-open.ts';
import { disclosureTree, groupParts, type DisclosureOptions, type GroupHeaderOptions } from './tree.ts';

interface FoldProps extends OpenProps {
  /** What is folded away. It stays in the page while closed, so a search in the page finds it and opens the fold. */
  children?: ReactNode;
  /** The header, for example to focus it. */
  ref?: Ref<HTMLElement>;
}
export interface DisclosureProps extends DisclosureOptions<ReactNode>, FoldProps {}

/** Disclosure: a fold whose whole header opens and closes it. Style it with `disclosure.css` and `focus.css`. */
export function Disclosure({ children, detail, open, defaultOpen, onOpenChange, ref, ...options }: DisclosureProps): ReactElement {
  const [shown, setShown] = useOpen({ open, defaultOpen, onOpenChange });
  const root = useRef<HTMLDetailsElement>(null);
  const header = useRef<HTMLElement>(null);
  const headerRef = useMergedRef(header, ref);
  const plain = typeof detail === 'string' || typeof detail === 'number';
  const end: Plain = plain ? detail : detail === null || detail === undefined || typeof detail === 'boolean' ? undefined : slot('detail');

  // Closed while focus is inside: it would be lost to the page.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!shown && focused !== header.current && root.current?.contains(focused)) header.current?.focus({ preventScroll: true });
  }, [shown]);

  /** The browser changed the fold by itself: the host may still say no. */
  const follow = (fold: HTMLDetailsElement) => {
    if (fold.open === shown) return;
    const next = fold.open;
    fold.open = shown;
    setShown(next);
  };
  // Opened or closed before the page's script was ready.
  useLayoutEffect(() => { if (root.current) follow(root.current); }, []);

  const parts = {
    root: {
      ref: root,
      open: shown,
      // For a search in the page, or a link to something inside.
      onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => {
        if (e.target === e.currentTarget) follow(e.currentTarget);
      },
    },
    header: {
      ref: headerRef,
      onClick: (e: MouseEvent) => {
        e.preventDefault(); // React decides, so that a controlled fold never moves by itself
        setShown(!shown);
      },
    },
  };
  return toReact(disclosureTree({ ...options, detail: end }, [slot('content')], shown), { parts, slots: { content: children, detail } });
}

export interface GroupHeaderProps extends GroupHeaderOptions<ReactNode>, FoldProps {}

/** Group header: the fold that leads the rows of one group. Without `defaultOpen` it is open while work is left. Style it with `disclosure.css`, `progress.css` and `focus.css`. */
export function GroupHeader({ children, open, defaultOpen, onOpenChange, ref, ...group }: GroupHeaderProps): ReactElement {
  const { options, detail, unfinished } = groupParts(group);
  const end = typeof detail === 'object' && detail !== null ? toReact(detail) : undefined;
  return <Disclosure {...options} detail={end} open={open} defaultOpen={defaultOpen ?? unfinished} onOpenChange={onOpenChange} ref={ref}>{children}</Disclosure>;
}
