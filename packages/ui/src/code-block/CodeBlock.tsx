'use client';
import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { CopyButton } from '../copy/CopyButton.tsx';
import type { CopyEvents } from '../copy/use-copy.ts';
import { watchScrollers } from '../document/watch.ts';
import { slot, toReact } from '../react.ts';
import { codeBlockTree, type CodeBlockOptions, type DrawLine } from './tree.ts';

export interface CodeBlockProps extends CodeBlockOptions, CopyEvents {
  draw?: DrawLine;
}

/** Code block: code with its name and a button that copies all of it. Long lines scroll inside it. Style it with `code-block.css`, `copy.css`, `tooltip.css` and `focus.css`. */
export function CodeBlock({ write, onResult, draw, ...options }: CodeBlockProps): ReactElement {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => (box.current ? watchScrollers([box.current]) : undefined), [options.code]);
  let button: ReactElement | undefined;
  const tree = codeBlockTree(options, (value, label) => {
    button = <CopyButton value={value} label={label} words="Copy" write={write} onResult={onResult} />;
    return slot('copy');
  }, draw);
  return toReact(tree, { parts: { code: { ref: box } }, slots: { copy: button } });
}
