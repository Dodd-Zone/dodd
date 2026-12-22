// Which lines of a text were removed, added or kept. No React and no browser here.

export type LineKind = 'same' | 'removed' | 'added';

export interface DiffLine {
  kind: LineKind;
  /** Its number in the text before, from 1. `null` on an added line. */
  before: number | null;
  /** Its number in the text after. `null` on a removed line. */
  after: number | null;
  text: string;
}

export interface LineDiff {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** False where the texts differ in too many lines to find out which one became which: those are all removed, then all added. */
  exact: boolean;
  /** What the lines alone don't show: on how many kept lines the line end changed, and how ("CRLF to LF"). */
  ends: { count: number; changes: string[] };
}

/** More removed and added lines than this are not matched line by line: the work grows with the square of it. */
export const MOST_CHANGES = 3_000;

/** A line ends at \n or \r\n. The end of the last line starts no further one. */
export function linesOf(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** How each line ends. The last one may have no line end. */
const endsOf = (text: string): string[] => (text.match(/\r?\n/g) ?? []).map((end) => (end === '\n' ? 'LF' : 'CRLF'));

/** The pairs of equal lines in a shortest way from `a` to `b` (Myers), or `null` when it is longer than MOST_CHANGES. */
function matches(a: Int32Array, b: Int32Array): [number, number][] | null {
  if (!a.length || !b.length) return []; // all added or all removed: nothing to find out
  const most = Math.min(a.length + b.length, MOST_CHANGES);
  const zero = most + 1;
  const far = new Int32Array(2 * most + 3); // how far into `a` each diagonal has come
  const history: Int32Array[] = []; // `far` before each step, from diagonal -(d + 1) to d + 1
  const goesDown = (v: Int32Array, at: number, k: number, d: number) => k === -d || (k !== d && v[at - 1] < v[at + 1]);
  for (let d = 0; d <= most; d += 1) {
    history.push(far.slice(zero - d - 1, zero + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = goesDown(far, zero + k, k, d) ? far[zero + k + 1] : far[zero + k - 1] + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x += 1;
      far[zero + k] = x;
      if (x >= a.length && x - k >= b.length) return walkBack(d);
    }
  }
  return null;

  function walkBack(steps: number): [number, number][] {
    const pairs: [number, number][] = [];
    let [x, y] = [a.length, b.length];
    for (let d = steps; d >= 0; d -= 1) {
      const v = history[d];
      const at = x - y + d + 1;
      const down = goesDown(v, at, x - y, d);
      const [px, py] = d === 0 ? [0, 0] : down ? [v[at + 1], v[at + 1] - (x - y) - 1] : [v[at - 1], v[at - 1] - (x - y) + 1];
      while (x > px && y > py) pairs.push([--x, --y]);
      [x, y] = [px, py];
    }
    return pairs.reverse();
  }
}

/**
 * There is often more than one shortest way: a blank line added after a paragraph could as well be the one before it. This takes the way
 * with the fewest separate changes, by moving the kept lines between two changes past the second one where the same lines stand there too.
 */
function joinChanges(pairs: [number, number][], a: Int32Array, b: Int32Array): [number, number][] {
  let [nextX, nextY] = [a.length, b.length];
  for (let end = pairs.length; end > 0;) {
    let from = end - 1;
    while (from > 0 && pairs[from - 1][0] === pairs[from][0] - 1 && pairs[from - 1][1] === pairs[from][1] - 1) from -= 1;
    const run = pairs.slice(from, end);
    const [byX, byY] = [nextX - 1 - run.at(-1)![0], nextY - 1 - run.at(-1)![1]];
    if ((byX === 0 && run.every(([, y]) => b[y] === b[y + byY])) || (byY === 0 && run.every(([x]) => a[x] === a[x + byX]))) for (const pair of run) { pair[0] += byX; pair[1] += byY; }
    [nextX, nextY] = run[0];
    end = from;
  }
  return pairs;
}

/** Compares two texts line by line. Within one change the removed lines come first. `firstLine` is the number of the first line, for a part of a file. */
export function diffLines(before: string, after: string, firstLine = 1): LineDiff {
  const [a, b] = [linesOf(before), linesOf(after)];
  // Most edits touch a few lines of a long file.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;

  const ids = new Map<string, number>();
  const numbered = (lines: string[]) => Int32Array.from(lines.slice(start, lines.length - end), (line) => ids.get(line) ?? (ids.set(line, ids.size), ids.size - 1));
  const [olds, news] = [numbered(a), numbered(b)];
  const found = matches(olds, news);
  const middle = found && joinChanges(found, olds, news);

  const lines: DiffLine[] = [];
  let [x, y, removed, added] = [0, 0, 0, 0];
  const [oldEnds, newEnds] = [endsOf(before), endsOf(after)];
  const ends = { count: 0, changes: new Set<string>() };
  const upTo = (nextX: number, nextY: number) => {
    for (; x < nextX; x += 1, removed += 1) lines.push({ kind: 'removed', before: firstLine + x, after: null, text: a[x] });
    for (; y < nextY; y += 1, added += 1) lines.push({ kind: 'added', before: null, after: firstLine + y, text: b[y] });
  };
  const same = () => {
    lines.push({ kind: 'same', before: firstLine + x, after: firstLine + y, text: b[y] });
    const [was, is] = [oldEnds[x], newEnds[y]];
    // A last line without an end that is no longer the last one has got one from the line after it, which shows.
    if (was !== is && ((was && is) || (x === a.length - 1 && y === b.length - 1))) { ends.count += 1; ends.changes.add(`${was ?? 'none'} to ${is ?? 'none'}`); }
    x += 1;
    y += 1;
  };
  while (x < start) same();
  for (const [nextX, nextY] of middle ?? []) { upTo(start + nextX, start + nextY); same(); }
  upTo(a.length - end, b.length - end);
  while (x < a.length) same();
  return { lines, added, removed, exact: middle !== null, ends: { count: ends.count, changes: [...ends.changes] } };
}

export type Pair = readonly [before: DiffLine | null, after: DiffLine | null];

/** The lines side by side: a kept one on both sides, removed ones beside the added ones that follow, the shorter side left empty. */
export function sideBySide(lines: readonly DiffLine[]): Pair[] {
  const pairs: Pair[] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i].kind === 'same') { pairs.push([lines[i], lines[i]]); i += 1; continue; }
    const from = i;
    while (lines[i]?.kind === 'removed') i += 1;
    const middle = i;
    while (lines[i]?.kind === 'added') i += 1;
    for (let k = 0; k < Math.max(middle - from, i - middle); k += 1) pairs.push([k < middle - from ? lines[from + k] : null, k < i - middle ? lines[middle + k] : null]);
  }
  return pairs;
}

/** Kept lines around a change that always show, and the fewest that are worth folding away. */
const [AROUND, FOLD_FROM] = [3, 8];
/** Lines are drawn in blocks of this many, so that the browser can leave out the ones out of sight. */
const BLOCK = 200;

/** A stretch of rows: shown, or folded because nothing changed in it. */
export interface Stretch { from: number; to: number; folded: boolean }

/** Cuts the rows into blocks, and folds long runs without a change except those in `opened` (by their first row). */
export function stretches(changed: readonly boolean[], opened: ReadonlySet<number>): Stretch[] {
  const parts: Stretch[] = [];
  const show = (from: number, to: number) => { for (let at = from; at < to; at += BLOCK) parts.push({ from: at, to: Math.min(at + BLOCK, to), folded: false }); };
  let shown = 0;
  for (let i = 0; i < changed.length;) {
    if (changed[i]) { i += 1; continue; }
    const from = i;
    while (i < changed.length && !changed[i]) i += 1;
    const [first, last] = [from === 0 ? 0 : from + AROUND, i === changed.length ? i : i - AROUND];
    if (last - first < FOLD_FROM) continue;
    show(shown, first);
    if (opened.has(first)) show(first, last);
    else parts.push({ from: first, to: last, folded: true });
    shown = last;
  }
  show(shown, changed.length);
  return parts;
}
