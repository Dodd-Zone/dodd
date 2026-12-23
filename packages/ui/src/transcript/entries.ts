// What stands in a session, and what is worked out from it before it is drawn. No React and no browser here.
import type { StatusKind } from '../status/glyphs.ts';
import { countOf, textOf, textOr } from '../text.ts';
import { piecesOf, type Piece } from './words.ts';

export interface ToolCall {
  /** "Read file". */
  name: string;
  /** What it was asked: a path, a command. */
  input?: string | null;
  state?: 'done' | 'failed' | 'refused';
  /** What came back, such as the words of an error. */
  result?: string | null;
}

/**
 * One thing in a session. Every text comes from outside and is shown as text. A `time` is in the words of the page: "14:05".
 * `id` names it for as long as the session is shown: an open fold, the place of the reader and the hit they are at stay with it. Without one
 * its number counts, which is enough only while nothing before it comes or goes.
 */
export type TranscriptEntry = { id?: string } & (
  /** `cut`: `text` is only its beginning. */
  | { kind: 'message'; from: 'me' | 'agent'; name?: string; time?: string | null; text: string | null | undefined; cut?: boolean }
  /** Tool calls between two messages, folded. `omitted` is how many more there were. */
  | { kind: 'tools'; label?: string; calls: readonly ToolCall[]; omitted?: number }
  /** Something that happened: "Subagent started · Explore", with the address of its session. */
  | { kind: 'event'; text: string; time?: string | null; href?: string | null; status?: StatusKind }
  /** Messages that the host left out. */
  | { kind: 'gap'; count: number }
);

export const many = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
/** "Read file · payouts.ts", or "Ran 4 tools: Read file 2, Bash 2". */
export function toolWords({ label, calls, omitted }: Extract<TranscriptEntry, { kind: 'tools' }>): string {
  if (textOf(label)) return textOf(label);
  const all = calls.length + (countOf(omitted) ?? 0);
  if (all === 1 && calls[0]) return [textOr(calls[0].name, 'Unnamed tool'), textOf(calls[0].input).split('\n')[0]].filter(Boolean).join(' · ');
  const names = new Map<string, number>();
  for (const { name } of calls) names.set(textOr(name, 'Unnamed tool'), (names.get(textOr(name, 'Unnamed tool')) ?? 0) + 1);
  return `Ran ${many(all, 'tool')}${names.size ? `: ${[...names].map(([name, count]) => (count > 1 ? `${name} ${count}` : name)).join(', ')}` : ''}`;
}
export const callTexts = ({ name, input, result }: ToolCall) => [textOr(name, 'Unnamed tool'), textOf(input), textOf(result)] as const;

/** An entry with its texts in the order they stand on the page. The hits are counted in this order. */
export interface Prepared { key: string; entry: TranscriptEntry; pieces: Piece[]; texts: string[] }
function prepare(entry: TranscriptEntry, key: string): Prepared {
  if (entry.kind === 'message') {
    const pieces = typeof entry.text === 'string' ? piecesOf(entry.text) : [];
    return { key, entry, pieces, texts: pieces.flatMap((piece) => (piece.kind === 'code' ? piece.text.split('\n') : [piece.text])) };
  }
  return { key, entry, pieces: [], texts: entry.kind === 'tools' ? [toolWords(entry), ...entry.calls.flatMap(callTexts)] : entry.kind === 'event' ? [textOf(entry.text)] : [] };
}

/** Whether two values from data say the same. A host that reads a session again has the same entries as new objects. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const [mine, other] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const names = Object.keys(mine);
  return names.length === Object.keys(other).length && names.every((name) => name in other && same(mine[name], other[name]));
}

/** Prepares the entries of a session. One that says the same as `before` keeps its object, so that only new ones are drawn again. */
export function prepareAll(entries: readonly TranscriptEntry[], before: readonly Prepared[] = []): Prepared[] {
  const known = new Map(before.map((one) => [one.key, one]));
  const taken = new Set<string>();
  return entries.map((entry, i) => {
    let key = textOf(entry.id) ? `id ${textOf(entry.id)}` : String(i);
    if (taken.has(key)) key = `${i} ${key}`; // two with one `id` are still two
    taken.add(key);
    const was = known.get(key);
    return was && same(was.entry, entry) ? was : prepare(entry, key);
  });
}
