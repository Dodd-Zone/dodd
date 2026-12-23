// Small hosts for the browser tests: what a page around the components does to them. The examples page shows them
// at #cases, apart from the examples, so its picture holds the components only. `doddHost` lets a test act as the host.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { InlineConfirm, type InlineConfirmProps } from '../confirm/InlineConfirm.tsx';
import { CopyButton } from '../copy/CopyButton.tsx';
import { Menu } from '../menu/Menu.tsx';
import { Path } from '../path/Path.tsx';
import { TextLink } from '../text-link/TextLink.tsx';
import { Tooltip } from '../tooltip/Tooltip.tsx';
import { asCleanHtml, documentHtml } from '../document/tree.ts';
import { pictureHtml } from '../document/pictures.ts';
import { Document } from '../document/Document.tsx';
import { emit, ITEMS } from './actions.tsx';
import { LogReadAgain, LongComparison } from './compare.tsx';
import { LOOKALIKES } from './reading.tsx';
import { AROUND_CODE, LongSession, SessionReadAgain, SessionWithGap } from './transcript.tsx';

type HostActions = Record<string, (value?: never) => void>;

/** Offers an action to the test for as long as its host is on the page. */
function useHostAction<T>(name: string, act: (value: T) => void): void {
  useEffect(() => {
    const page = globalThis as { doddHost?: HostActions };
    (page.doddHost ??= {})[name] = act as HostActions[string];
  });
}

function Row({ children }: { children: ReactNode }): ReactElement {
  return <div className="ex-row"><span>Record</span>{children}</div>;
}

/** One question kept mounted while the record under it changes. `controlled`: the host holds the open state. `deaf`: and never closes it when asked to. */
function Records({ name, controlled = false, deaf = false }: { name: string; controlled?: boolean; deaf?: boolean }): ReactElement {
  const [record, setRecord] = useState('A');
  const [open, setOpen] = useState(false);
  useHostAction(name, (next: { record: string; open?: boolean }) => {
    setRecord(next.record);
    if (next.open !== undefined) setOpen(next.open);
  });
  const change = (next: boolean) => { emit(`${record} ${next ? 'opens' : 'closes'}`); if (!deaf) setOpen(next); };
  return (
    <Row>
      <InlineConfirm
        question="Delete it?" confirmLabel="Delete" tone="destructive" record={record} {...(controlled ? { open } : {})}
        onOpenChange={change} onConfirm={() => emit(`delete ${record}`)} trigger={<Button variant="destructive">Remove</Button>}
      />
    </Row>
  );
}

/** One confirm for several rows: a new question for each record, and the host keeps which record it asks about. */
function KeyedRecords(): ReactElement {
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const [record, setRecord] = useState('A');
  useHostAction('recordKeyed', (next: string) => { setRecord(next); setAskedFor(next); });
  const change = (next: boolean) => {
    emit(`${record} ${next ? 'opens' : 'closes'}`);
    setAskedFor((now) => (next ? record : now === record ? null : now));
  };
  return (
    <Row>
      <InlineConfirm
        key={record} question="Delete it?" confirmLabel="Delete" tone="destructive" record={record} open={askedFor === record}
        onOpenChange={change} onConfirm={() => emit(`delete ${record}`)} trigger={<Button variant="destructive">Remove</Button>}
      />
    </Row>
  );
}

function HostMenu(): ReactElement {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(ITEMS.map((i) => i.id as string));
  useHostAction('menuOpen', setOpen);
  useHostAction('menuItems', setItems);
  return <Menu items={ITEMS.filter((i) => items.includes(i.id))} open={open} onOpenChange={setOpen} onSelect={emit} />;
}

/** A row that opens its record on a click or a key, with the components inside it. */
function ClickableRow(): ReactElement {
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') emit('row key'); };
  return (
    <div className="ex-row" onClick={() => emit('row click')} onKeyDown={onKeyDown}>
      <Menu items={ITEMS} onSelect={emit} />
      <CopyButton value="ATLAS-142" label="Copy ID" />
      <Path path="~/work/atlas/projects/a.md" />
      <InlineConfirm question="Run now?" confirmLabel="Run" trigger={<Button>Run now</Button>} onConfirm={() => emit('run')} />
      <Path path="notes/b.md" copy={false} />
    </div>
  );
}

/** Swaps its element without the tooltip around it hearing of it. */
function Swaps(): ReactElement | null {
  const [tag, setTag] = useState<'button' | 'a' | 'none'>('button');
  useHostAction('swapControl', setTag);
  if (tag === 'none') return null;
  return tag === 'a' ? <a href="#panel" className="ex-plain">Panel link</a> : <button type="button" className="ex-plain dodd-focus">Panel</button>;
}

function ChangesContent(): ReactElement {
  const [icon, setIcon] = useState(true);
  useHostAction('iconOnly', setIcon);
  return icon ? <Button icon="refresh" label="Refresh" /> : <Button icon="refresh">Refresh</Button>;
}

/** An icon button that stays open: it opens no popup, so nothing takes the place of its tooltip. */
function StaysOpen(): ReactElement {
  const [open, setOpen] = useState(true);
  return <Button icon="chevron-left" label="Collapse sidebar" aria-expanded={open} onClick={() => setOpen(!open)} />;
}

/** The host's own handler and ref on a trigger, and refs into the other components. */
function Refs(): ReactElement {
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const path = useRef<HTMLElement>(null);
  const copy = useRef<HTMLButtonElement>(null);
  const refs = { trigger, menu, path, copy };
  useHostAction('focus', (name: keyof typeof refs) => refs[name].current?.focus());
  return (
    <Row>
      <InlineConfirm className="mine" question="Run now?" confirmLabel="Run" onConfirm={() => emit('run')} trigger={<Button ref={trigger} onClick={() => emit('own press')}>Run now</Button>} />
      <Menu ref={menu} items={ITEMS} onSelect={emit} />
      <Path ref={path} path="notes/a.md" />
      <CopyButton ref={copy} value="a" label="Copy ID" />
    </Row>
  );
}

const ask = (tone: NonNullable<InlineConfirmProps['tone']>, name: string, question: string, confirmLabel: string) => (
  <Row>
    <InlineConfirm
      tone={tone} question={question} confirmLabel={confirmLabel} onConfirm={() => emit(`confirm ${tone}`)}
      trigger={<Button variant={tone === 'destructive' ? 'destructive' : 'secondary'}>{name}</Button>}
    />
  </Row>
);

export const cases: Readonly<Record<string, ReactElement>> = {
  'ask-plain': ask('plain', 'Update dashboard now', 'Update now? It takes about 30 seconds.', 'Update'),
  'ask-cost': ask('cost', 'Restart dashboard', 'Restart now? Running jobs start again and spend tokens.', 'Restart'),
  'ask-destructive': ask('destructive', 'Delete', 'Move to trash? You can restore it in Task settings.', 'Confirm'),
  record: <Records name="record" />,
  'record-controlled': <Records name="recordControlled" controlled />,
  'record-kept-open': <Records name="recordKeptOpen" controlled deaf />,
  'record-keyed': <KeyedRecords />,
  menu: <HostMenu />,
  row: <ClickableRow />,
  swap: <Tooltip text="Opens the panel" className="mine"><Swaps /></Tooltip>,
  content: <ChangesContent />,
  'stays-open': <StaysOpen />,
  panel: <div className="ex-panel" onKeyDown={(e) => { if (e.key === 'Escape') emit('panel closes'); }}><Button icon="x" label="Close" /></div>,
  refs: <Refs />,
  'path-hebrew': <Path path="/srv/atlas/ראשון/שני/report.md" />,
  'path-hebrew-long': <Path path="/a/b/c/דוח שבועי ארוך מאוד על כל הפרויקטים.md" />,
  'path-disguised': <Path path={'/srv/atlas/projects/in/report\u202emd.exe'} />,
  'path-line-break': <Path path={'/srv/atlas/projects/in/two\nlines.md'} />,
  'path-blank': <Path path=" " />,
  'compare-long': <LongComparison />,
  'transcript-long': <LongSession />,
  'transcript-gap': <SessionWithGap />,
  'transcript-around-code': AROUND_CODE,
  'transcript-read-again': <SessionReadAgain />,
  'log-read-again': <LogReadAgain />,
  lookalikes: <div>{LOOKALIKES.map((html) => <Document key={html} html={asCleanHtml(html)} />)}</div>,
  'lookalikes-plain': <div dangerouslySetInnerHTML={{ __html: LOOKALIKES.map((html) => documentHtml({ html: asCleanHtml(html) })).join('') }} />,
  'lookalikes-after-picture': <div>{LOOKALIKES.map((html) => <Document key={html} html={asCleanHtml(pictureHtml({ address: 'https://charts.example.com/first.png', state: 'failed' }) + html)} />)}</div>,
  'link-blank': <TextLink href="https://example.com/atlas" label=" " kind="external" />,
};
