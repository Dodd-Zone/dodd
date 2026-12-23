// Examples of the Board (sheet 06 Lists), with made-up data.
import { useState, type ReactElement } from 'react';
import { Board, type BoardCard, type BoardColumn, type BoardProps } from '../board/Board.tsx';
import { OwnerMark } from '../owner-mark/OwnerMark.tsx';
import { Status } from '../status/Status.tsx';
import { emit, type Example } from './actions.tsx';

const COLUMNS: BoardColumn[] = [
  { id: 'todo', label: 'To do' }, { id: 'doing', label: 'Doing' }, { id: 'blocked', label: 'Blocked', empty: 'Nothing is blocked' },
  { id: 'done', label: 'Done', note: 'last 14 days' },
];
const card = (id: string, column: string, title: string, more: Partial<BoardCard> = {}): BoardCard =>
  ({ id: id.toLowerCase(), column, recordKey: id, title, href: `#${id.toLowerCase()}`, foot: <OwnerMark owner="me" />, ...more });
const CARDS: BoardCard[] = [
  card('ATLAS-142', 'todo', 'Review retry backoff limits', { linkProps: { onClick: () => emit('open:atlas-142') } }),
  card('ORBIT-31', 'todo', 'Update webhook schema', { state: <Status kind="attention" label="Changed elsewhere" /> }),
  card('NOVA-89', 'doing', 'Index nightly eval logs', { fixed: 'Read-only', foot: <OwnerMark owner="agent" /> }),
  card('ATLAS-139', 'done', 'Rotate staging API tokens', { selected: true }),
];

/** A page around it: it takes the new place at once, unless it `refuses`. */
function Host({ first = CARDS, refuses = false, ...rest }: { first?: BoardCard[]; refuses?: boolean } & Partial<BoardProps>): ReactElement {
  const [cards, setCards] = useState(first);
  const move = (id: string, column: string) => {
    emit(`move:${id}:${column}`);
    if (!refuses) setCards((all) => all.map((c) => (c.id === id ? { ...c, column } : c)));
  };
  return <Board label="Tasks by status" columns={COLUMNS} cards={cards} onMove={move} headingLevel={3} {...rest} />;
}

const MANY = Array.from({ length: 430 }, (_, i) => card(`NOVA-${i + 1}`, COLUMNS[i % 4 === 2 ? 1 : i % 4]!.id, `Check partition ${i + 1} of the nightly export`));
const LONG = [
  card('LONGESTKEY-10452', 'todo', `A title that goes on for as long as anybody could type it, ${'without-a-place-to-break-'.repeat(4)}`, { foot: <span>{`Waiting on ${'the-answer-of-a-vendor-'.repeat(5)}`}</span> }),
  card('ATLAS-1', 'doing', 'Short'),
];

export const boardExamples: readonly Example[] = [
  { component: 'Board', name: 'by status', node: <Host />, frame: 'ex-full' },
  { component: 'Board', name: 'only to read', node: <Host onMove={undefined} />, frame: 'ex-full' },
  { component: 'Board', name: 'the host refuses', node: <Host refuses />, frame: 'ex-full' },
  { component: 'Board', name: 'long texts', node: <Host first={LONG} />, frame: 'ex-full' },
  { component: 'Board', name: 'phone', node: <div className="ex-phone"><Host /></div>, frame: 'ex-wide' },
  { component: 'Board', name: 'many cards', node: <div className="ex-board-many"><Host first={MANY} /></div>, frame: 'ex-full' },
];
