// One example per variant and state of the action components (sheet 02 Actions), with made-up data.
// The self-test, the browser tests and the examples page all draw from this list.
import { useState, type ReactElement } from 'react';
import { Button, BUTTON_VARIANTS, type ButtonVariant } from '../button/Button.tsx';
import { textLinkHtml, type TextLinkOptions } from '../text-link/tree.ts';
import { TextLink } from '../text-link/TextLink.tsx';
import { Tooltip } from '../tooltip/Tooltip.tsx';

export interface Example {
  component: string;
  name: string;
  node: ReactElement;
  /** The plain form, for a component the View Kit uses too: the same markup as `node`. */
  html?: string;
}

/** What an example reports when it is used; the browser tests read the list. */
export const emit = (event: string): void => {
  (globalThis as { doddEvents?: string[] }).doddEvents?.push(event);
};

const REASON = 'Only your own tasks can be edited';
const WORDS: Record<ButtonVariant, string> = { primary: 'Save changes', secondary: 'Reassign', quiet: 'Cancel', destructive: 'Delete' };

/** Turns busy when pressed and stays so. */
function SavesOnPress(): ReactElement {
  const [busy, setBusy] = useState(false);
  return <Button variant="primary" busy={busy} busyLabel="Saving…" onClick={() => { emit('save'); setBusy(true); }}>Save</Button>;
}

const buttons: Example[] = [
  ...BUTTON_VARIANTS.flatMap((variant) => [
    { name: `${variant} · idle`, node: <Button variant={variant} onClick={() => emit(variant)}>{WORDS[variant]}</Button> },
    { name: `${variant} · busy`, node: <Button variant={variant} busy busyLabel="Saving…" onClick={() => emit(`${variant} busy`)}>{WORDS[variant]}</Button> },
    { name: `${variant} · disabled`, node: <Button variant={variant} disabledReason={REASON} onClick={() => emit(`${variant} disabled`)}>{WORDS[variant]}</Button> },
  ]),
  { name: 'size 32px, 44px on a phone', node: <Button>Capture</Button> },
  { name: 'size 44px everywhere', node: <Button size="phone">Capture</Button> },
  { name: 'icon and text', node: <Button icon="plus">New task</Button> },
  { name: 'icon only', node: <Button icon="x" label="Close" onClick={() => emit('close')} /> },
  { name: 'icon only · quiet', node: <Button variant="quiet" icon="chevron-down" label="Toggle section" /> },
  { name: 'icon only · disabled', node: <Button icon="trash" label="Move to trash" disabledReason={REASON} /> },
  { name: 'busy without a label', node: <Button icon="refresh" label="Refresh" busy /> },
  { name: 'busy when pressed', node: <SavesOnPress /> },
  { name: 'long text', node: <Button>Deliver the reviewed lesson to every session in all of the connected workspaces</Button> },
].map((e) => ({ component: 'Button', ...e }));

const link = (name: string, options: TextLinkOptions): Example => ({ component: 'Text link', name, node: <TextLink {...options} />, html: textLinkHtml(options) });

const links: Example[] = [
  link('inline', { href: '#activity', label: 'Activity' }),
  {
    component: 'Text link',
    name: 'inline, in a sentence',
    node: <p className="ex-sentence">Agent runs are logged in <TextLink href="#activity" label="Activity" onClick={() => emit('activity')} /> after each completion.</p>,
  },
  link('external', { href: 'https://example.com/atlas', label: 'Repository on GitHub', kind: 'external' }),
  link('open full page', { href: '#full-page', label: 'Open full page', kind: 'page' }),
  link('filter', { href: '#unread', label: 'Unread reports', kind: 'filter', count: 6 }),
  link('filter without a count', { href: '#missions', label: 'Active missions', kind: 'filter' }),
  link('more', { href: '#quieter', label: 'and 4 quieter projects', kind: 'more' }),
  link('refused address', { href: 'javascript:alert(1)', label: 'Not a safe address' }),
  link('long text', { href: '#long', label: 'The weekly report of every project with its open, overdue and finished work', kind: 'more' }),
];

const tooltips: Example[] = [
  { component: 'Tooltip', name: 'on a control', node: <Tooltip text="Close panel"><button type="button" className="ex-plain dodd-focus">Close panel</button></Tooltip> },
  {
    component: 'Tooltip',
    name: 'at the window edge',
    node: <div className="ex-end"><Button icon="dots" label="More actions for the project Atlas" /></div>,
  },
];

export const actionExamples: readonly Example[] = [...buttons, ...links, ...tooltips];
