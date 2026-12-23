// One example per variant and state of the action components (sheet 02 Actions), with made-up data.
// The self-test, the browser tests and the examples page all draw from this list.
import { useState, type ReactElement } from 'react';
import { Button, BUTTON_VARIANTS, type ButtonVariant } from '../button/Button.tsx';
import { InlineConfirm, type InlineConfirmProps } from '../confirm/InlineConfirm.tsx';
import { CopyButton } from '../copy/CopyButton.tsx';
import { copyButtonHtml, copyButtonTree, type CopyButtonOptions } from '../copy/tree.ts';
import { Menu } from '../menu/Menu.tsx';
import { Path } from '../path/Path.tsx';
import { pathHtml, pathTree, type PathOptions } from '../path/tree.ts';
import { toReact } from '../react.ts';
import { textLinkHtml, type TextLinkOptions } from '../text-link/tree.ts';
import { TextLink } from '../text-link/TextLink.tsx';
import type { LinkButtonOptions } from '../link-button/tree.ts';
import { LinkButton } from '../link-button/LinkButton.tsx';
import { Textarea } from '../text-field/TextField.tsx';
import { Tooltip } from '../tooltip/Tooltip.tsx';

export interface Example {
  component: string;
  name: string;
  node: ReactElement;
  /** The plain form, for a component the View Kit uses too: the same markup as `node`. */
  html?: string;
  /** A class for the box around it on the examples page. */
  frame?: string;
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
  link('filter that is set', { href: '#all', label: 'Unread reports', kind: 'filter', count: 6, current: true }),
  link('filter without a count', { href: '#missions', label: 'Active missions', kind: 'filter' }),
  link('more', { href: '#quieter', label: 'and 4 quieter projects', kind: 'more' }),
  link('refused address', { href: 'javascript:alert(1)', label: 'Not a safe address' }),
  link('long text', { href: '#long', label: 'The weekly report of every project with its open, overdue and finished work', kind: 'more' }),
];

// No `html`: the plain forms would sit between the plain text links and paths, which a Path test steps across with Tab.
// The self-test compares the two forms of a link button itself.
const linkButton = (name: string, options: LinkButtonOptions): Example => ({ component: 'Link button', name, node: <LinkButton {...options} /> });

const LONG_LINK = 'Open the roadmap with every milestone, owner and open question of the ATLAS and NOVA projects';

links.push(
  linkButton('primary', { href: '#roadmap', label: 'Open the roadmap', variant: 'primary' }),
  linkButton('secondary', { href: '#open', label: 'Open' }),
  linkButton('quiet', { href: '#reports', label: 'All reports', variant: 'quiet' }),
  linkButton('size 44px everywhere', { href: '#phone', label: 'Open', size: 'phone' }),
  linkButton('icon and text', { href: '#missions', label: 'Open missions', icon: 'target' }),
  linkButton('external', { href: 'https://example.com/atlas', label: 'Repository', external: true }),
  linkButton('external, longer name', { href: 'https://example.com/nova', label: 'Open', name: 'Open the NOVA board', external: true }),
  linkButton('refused address', { href: 'javascript:alert(1)', label: 'Not a safe address' }),
  linkButton('long label', { href: '#long-label', label: LONG_LINK }),
);

// A Button and a LinkButton with the same words, variant and size: the two boxes must be the same.
const pairs: Array<[name: string, words: string, options: Pick<LinkButtonOptions, 'variant' | 'size' | 'icon'>]> = [
  ['primary', 'Open', { variant: 'primary' }],
  ['secondary', 'Open', {}],
  ['quiet', 'Open', { variant: 'quiet' }],
  ['44px', 'Open', { size: 'phone' }],
  ['icon', 'Open missions', { icon: 'target' }],
  ['long label', LONG_LINK, {}],
];
links.push(...pairs.map(([name, words, options]) => ({
  component: 'Link button',
  name: `beside a button · ${name}`,
  frame: 'ex-full',
  node: <div className="ex-line"><Button {...options}>{words}</Button><LinkButton {...options} href="#beside" label={words} /></div>,
})));

const tooltips: Example[] = [
  { component: 'Tooltip', name: 'on a control', node: <Tooltip text="Close panel"><button type="button" className="ex-plain dodd-focus">Close panel</button></Tooltip> },
  {
    component: 'Tooltip',
    name: 'at the window edge',
    node: <div className="ex-end"><Button icon="dots" label="More actions for the project Atlas" /></div>,
  },
];

const FILE = '~/work/atlas-studio/content/projects/atlas/project.yaml';
const refuse = () => Promise.reject(new Error('no clipboard'));

const copies: Example[] = [
  { name: 'idle', options: { value: FILE, label: 'Copy path' } },
  { name: 'copied', options: { value: FILE, label: 'Copy path', state: 'copied' as const } },
  { name: 'failed', options: { value: FILE, label: 'Copy path', state: 'failed' as const } },
].map(({ name, options }: { name: string; options: CopyButtonOptions }) => ({
  component: 'Copy button',
  name,
  // A state that only a press leads to is drawn from the same tree.
  node: options.state ? toReact(copyButtonTree(options)) : <CopyButton {...options} onResult={emit} />,
  html: copyButtonHtml(options),
}));
copies.push(
  { component: 'Copy button', name: 'beside its value', node: <span className="ex-field"><code>pnpm --filter atlas build</code><CopyButton value="pnpm --filter atlas build" label="Copy command" /></span> },
  { component: 'Copy button', name: 'clipboard refused', node: <CopyButton value={FILE} label="Copy path" write={refuse} onResult={emit} /> },
  {
    component: 'Copy button',
    name: 'words end at the button',
    node: <div className="ex-end">{toReact(copyButtonTree({ value: FILE, label: 'Copy path', state: 'failed', align: 'end' }))}</div>,
    html: `<div class="ex-end">${copyButtonHtml({ value: FILE, label: 'Copy path', state: 'failed', align: 'end' })}</div>`,
  },
  { component: 'Copy button', name: 'in a panel', node: <div className="ex-panel" onKeyDown={(e) => { if (e.key === 'Escape') emit('panel closes'); }}><CopyButton value="ATLAS-142" label="Copy ID" onResult={emit} /></div> },
);

const path = (name: string, options: PathOptions, frame = ''): Example => ({
  component: 'Path',
  name,
  node: options.state ? toReact(pathTree(options)) : <Path {...options} onResult={emit} />,
  html: pathHtml(options),
  frame,
});

const paths: Example[] = [
  path('file', { path: FILE }),
  path('copied', { path: FILE, state: 'copied' }),
  path('copy failed', { path: FILE, state: 'failed' }),
  path('folder', { path: '~/work/atlas-studio/content/projects/atlas' }),
  path('folder with a trailing separator', { path: '/srv/atlas/content/projects/' }),
  path('short, shown whole', { path: 'atlas/project.yaml' }),
  path('Windows', { path: 'D:\\work\\atlas-studio\\projects\\atlas\\project.yaml' }),
  path('network share', { path: '\\\\studio\\shared\\atlas\\reports\\week 51.md' }),
  path('root', { path: '/' }),
  path('without copy', { path: FILE, copy: false }),
  path('missing', { path: '~/work/atlas-studio/content/projects/atlas/old-notes.md', missing: true }),
  path('long name', { path: '/srv/atlas/content/reports/2026-12-weekly-payout-report-for-every-region-final.md' }, 'ex-narrow'),
  { component: 'Path', name: 'clipboard refused', node: <Path path={FILE} write={refuse} onResult={emit} /> },
];

export const ITEMS = [
  { id: 'settings', label: 'Task settings', icon: 'settings' },
  { id: 'link', label: 'Copy link', icon: 'copy' },
  { id: 'trash', label: 'Move to trash', icon: 'trash', destructive: true },
] as const;

const menus: Example[] = [
  { component: 'Menu', name: 'closed', node: <Menu items={ITEMS} onSelect={emit} /> },
  { component: 'Menu', name: 'open', node: <Menu items={ITEMS} onSelect={emit} defaultOpen label="Task actions" />, frame: 'ex-tall' },
];

/** A record row with the confirm at its end. `busyOnConfirm`: the work runs until the page's `doddDone` is called. */
function ConfirmRow({ code, title, busyOnConfirm, ...confirm }: Omit<InlineConfirmProps, 'onConfirm'> & { code: string; title: string; busyOnConfirm?: boolean }): ReactElement {
  const [busy, setBusy] = useState(confirm.busy ?? false);
  const run = () => {
    emit(`confirm ${code}`);
    if (!busyOnConfirm) return;
    setBusy(true);
    (globalThis as { doddDone?: () => void }).doddDone = () => setBusy(false);
  };
  return (
    <div className="ex-row">
      <span><code>{code}</code> {title}</span>
      <InlineConfirm {...confirm} busy={busy} onConfirm={run} onOpenChange={(open) => emit(`${code} ${open ? 'opens' : 'closes'}`)} />
    </div>
  );
}

const run = { question: 'Run now? This spends Claude tokens.', confirmLabel: 'Run', busyLabel: 'Starting…', trigger: <Button>Run now</Button> };
const trash = { question: 'Move to trash? You can restore it in Task settings.', confirmLabel: 'Confirm', tone: 'destructive' as const };

/** The host opens the question from a menu, so there is no trigger of its own. */
function TrashFromMenu(): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <div className="ex-row">
      <Menu items={ITEMS} onSelect={(id) => setOpen(id === 'trash')} />
      <InlineConfirm {...trash} open={open} onOpenChange={setOpen} onConfirm={() => emit('trash')} />
    </div>
  );
}

/** The host asks by itself while somebody writes. */
function AskedWhileTyping(): ReactElement {
  const [open, setOpen] = useState(false);
  (globalThis as { doddAsk?: () => void }).doddAsk = () => setOpen(true);
  return (
    <div className="ex-row">
      <Textarea aria-label="Comment on ATLAS-142" rows={1} />
      <InlineConfirm {...trash} open={open} onOpenChange={setOpen} onConfirm={() => emit('trash')} trigger={<Button variant="destructive">Delete</Button>} />
    </div>
  );
}

const confirms: Example[] = [
  { name: 'idle', node: <ConfirmRow code="ATLAS" title="night-reconcile" {...run} tone="cost" busyOnConfirm /> },
  { name: 'cost', node: <ConfirmRow code="ORBIT" title="night-reconcile" {...run} tone="cost" defaultOpen /> },
  { name: 'busy', node: <ConfirmRow code="NOVA" title="night-reconcile" {...run} busy /> },
  { name: 'plain', node: <ConfirmRow code="LYRA" title="dodd-core v2.4.1" question="Update now? The dashboard restarts for about 30 seconds." confirmLabel="Update" defaultOpen trigger={<Button>Update now</Button>} /> },
  { name: 'destructive', node: <ConfirmRow code="ATLAS-142" title="Retry failed payouts" {...trash} defaultOpen trigger={<Button variant="destructive">Delete</Button>} /> },
  { name: 'opened from a menu', node: <TrashFromMenu /> },
  { name: 'opened while somebody types', node: <AskedWhileTyping /> },
].map((e) => ({ component: 'Inline confirm', frame: 'ex-wide', ...e }));
confirms.push({
  component: 'Inline confirm',
  name: 'in a side panel',
  node: <div className="ex-panel"><InlineConfirm {...run} question="Run now? Each run spends tokens (last run: 0.4M)" tone="cost" layout="stacked" defaultOpen onConfirm={() => emit('panel')} /></div>,
});

export const actionExamples: readonly Example[] = [...buttons, ...copies, ...links, ...confirms, ...menus, ...tooltips, ...paths];
