'use client';
import { Fragment, type ReactElement, type ReactNode, type Ref } from 'react';
import type { Attrs, El } from '../markup.ts';
import { hold, slot, toReact } from '../react.ts';
import { recordHeaderTree, type RecordHeaderOptions } from './tree.ts';
import { useRename, type RenameProps } from './use-rename.tsx';

export interface RecordHeaderProps extends RecordHeaderOptions<ReactNode>, RenameProps {
  /** The id of the record. When it changes, an open title field and everything the host put into the header start anew. Without it the `recordKey` counts, which the missions of one project share. */
  record?: string;
}

/** What the panel around it adds. */
export interface InPanel {
  blank?: string;
  tools?: ReactNode;
  titleAttrs?: Attrs;
  lineId?: string;
  titleRef?: Ref<HTMLHeadingElement>;
}

export function PanelHeader({ record: given, onRename, renaming, renameError, onHeld, status, facts, aside, details, metrics, tabs, blank = 'Untitled', tools, titleRef, titleAttrs, lineId, ...options }: RecordHeaderProps & InPanel): ReactElement {
  const record = given ?? options.recordKey;
  // Nothing that somebody opened or typed in it for one record stands under the next: no question about its status, no property that is being changed.
  const anew = (node: ReactNode) => <Fragment key={String(record)}>{node}</Fragment>;
  const rename = useRename({ title: options.title, record, blank, onRename, renaming, renameError, onHeld });
  const slots: Record<string, ReactNode> = { aside: anew(aside), details: anew(details), tabs: anew(tabs), tools, title: rename?.title, error: rename?.error };
  const each = (name: string, nodes: readonly ReactNode[] | undefined) => nodes?.map((node, i) => {
    slots[`${name} ${i}`] = anew(node);
    return hold(`${name} ${i}`, node);
  });
  // An object with a `kind` is data; any other one is a control of the host. `open && <Button />` may also be false: then there is none.
  const control = typeof status === 'object' && status !== null && !('kind' in status);
  if (control) slots.status = anew(status);
  const place = (name: string): El | undefined => (slots[name] ? slot(name) : undefined);
  const tree = recordHeaderTree(
    { ...options, status: control ? slot('status') : typeof status === 'boolean' ? undefined : (status as RecordHeaderOptions['status']), facts: each('fact', facts), metrics: each('metric', metrics), aside: hold('aside', aside), details: hold('details', details), tabs: hold('tabs', tabs) },
    { blank, tools: place('tools'), title: place('title'), error: place('error'), titleAttrs, lineId },
  );
  return toReact(tree, { slots, parts: { title: { ref: titleRef } } });
}

/**
 * Record header: which record this is. The Side panel draws it by itself; it stands alone at the head of a record's page.
 * Style it with `record-header.css`, `key.css`, `status.css`, `focus.css`, the CSS of what stands in it, and `text-field.css` for a title that can be edited.
 */
export const RecordHeader = (props: RecordHeaderProps): ReactElement => <PanelHeader {...props} />;
