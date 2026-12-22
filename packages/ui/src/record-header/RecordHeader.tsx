'use client';
import type { ReactElement, ReactNode, Ref } from 'react';
import type { Attrs, El } from '../markup.ts';
import { hold, slot, toReact } from '../react.ts';
import { recordHeaderTree, type RecordHeaderOptions } from './tree.ts';
import { useRename, type RenameProps } from './use-rename.tsx';

export interface RecordHeaderProps extends RecordHeaderOptions<ReactNode>, RenameProps {}

/** What the panel around it adds. */
export interface InPanel {
  record?: unknown;
  blank?: string;
  tools?: ReactNode;
  titleAttrs?: Attrs;
  lineAttrs?: Attrs;
  titleRef?: Ref<HTMLHeadingElement>;
}

export function PanelHeader({ onRename, renaming, renameError, status, facts, aside, details, metrics, tabs, record, blank = 'Untitled', tools, titleRef, titleAttrs, lineAttrs, ...options }: RecordHeaderProps & InPanel): ReactElement {
  const rename = useRename({ title: options.title, record, blank, onRename, renaming, renameError });
  const slots: Record<string, ReactNode> = { aside, details, tabs, tools, title: rename?.title, error: rename?.error };
  const each = (name: string, nodes: readonly ReactNode[] | undefined) => nodes?.map((node, i) => {
    slots[`${name} ${i}`] = node;
    return hold(`${name} ${i}`, node);
  });
  // An object with a `kind` is data; any other one is a control of the host. `open && <Button />` may also be false: then there is none.
  const control = typeof status === 'object' && status !== null && !('kind' in status);
  if (control) slots.status = status;
  const place = (name: string): El | undefined => (slots[name] ? slot(name) : undefined);
  const tree = recordHeaderTree(
    { ...options, status: control ? slot('status') : typeof status === 'boolean' ? undefined : (status as RecordHeaderOptions['status']), facts: each('fact', facts), metrics: each('metric', metrics), aside: hold('aside', aside), details: hold('details', details), tabs: hold('tabs', tabs) },
    { blank, tools: place('tools'), title: place('title'), error: place('error'), titleAttrs, lineAttrs },
  );
  return toReact(tree, { slots, parts: { title: { ref: titleRef } } });
}

/**
 * Record header: which record this is. The Side panel draws it by itself; it stands alone at the head of a record's page.
 * Style it with `record-header.css`, `key.css`, `status.css`, `focus.css`, the CSS of what stands in it, and `text-field.css` for a title that can be edited.
 */
export const RecordHeader = (props: RecordHeaderProps): ReactElement => <PanelHeader {...props} record={props.recordKey} />;
