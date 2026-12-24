'use client';
import { useLayoutEffect, useMemo, useRef, type ReactElement, type Ref } from 'react';
import { useMergedRef } from '../host-events.ts';
import { toReact } from '../react.ts';
import { documentText, documentTree, type DocumentOptions } from './tree.ts';
import { watchDocument } from './watch.ts';

export interface DocumentProps extends DocumentOptions {
  /** The element that holds the text, for a page that adds its own behaviour to it. */
  ref?: Ref<HTMLElement>;
}

/**
 * Document: a long text at reading width. It takes HTML the host has cleaned, and turns nothing into markup itself. Pictures from other
 * websites wait for a press. Style it with `document.css`, `disclosure.css`, `text-link.css`, `button.css` and `focus.css`.
 */
export function Document({ html, headingLevel, ref, ...options }: DocumentProps): ReactElement {
  const own = useRef<HTMLElement>(null);
  const text = useMergedRef(own, ref);
  // React writes the HTML again whenever this object is a new one, which would undo a loaded picture.
  const inner = useMemo(() => ({ __html: documentText(html, headingLevel) }), [html, headingLevel]);
  useLayoutEffect(() => (own.current ? watchDocument(own.current) : undefined), [inner]);
  return toReact(documentTree(options), { parts: { text: { ref: text, dangerouslySetInnerHTML: inner } } });
}
