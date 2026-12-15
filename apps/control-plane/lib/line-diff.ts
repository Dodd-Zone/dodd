// Line-level diff for the LineDiff component (components/ui/LineDiff.tsx):
// the rows a unified diff shows, each with its line number in the old text,
// in the new text, or both. Carbon technical rendering (frames 0018, 0095,
// 0100): two gutters, a +/− marker, context lines kept.
//
// Lines split on \n or \r\n; a final newline does not make an empty last line.
// The diff is a longest-common-subsequence over whole lines, so a changed line
// shows as its removal followed by its addition. Inputs above MAX_CELLS
// (old lines × new lines) are not diffed line by line: the result is every old
// line removed and every new line added, and `exact` is false so the caller
// can say so instead of presenting it as a minimal diff (rule D1 decides
// whether a change that large can be approved at all).
//
// Pure and client-safe. Pinned by scripts/line-diff.selftest.ts.

export type DiffRowKind = "context" | "add" | "del";

export interface DiffRow {
  kind: DiffRowKind;
  /** 1-based line number in the old text; null on an added line. */
  oldNo: number | null;
  /** 1-based line number in the new text; null on a removed line. */
  newNo: number | null;
  text: string;
}

export interface LineDiff {
  rows: DiffRow[];
  added: number;
  removed: number;
  /** False when the inputs were too large to diff line by line. */
  exact: boolean;
}

export const MAX_CELLS = 4_000_000;

export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function diffLines(oldText: string, newText: string): LineDiff {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  if (a.length * b.length > MAX_CELLS) {
    const rows: DiffRow[] = [
      ...a.map((text, i) => ({ kind: "del" as const, oldNo: i + 1, newNo: null, text })),
      ...b.map((text, i) => ({ kind: "add" as const, oldNo: null, newNo: i + 1, text })),
    ];
    return { rows, added: b.length, removed: a.length, exact: false };
  }

  // Common prefix and suffix first: most edits touch a few lines of a long file.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  // LCS lengths over the middle, from the end, so the walk below goes forward.
  const n = endA - start;
  const m = endB - start;
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = a[start + i] === b[start + j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
    }
  }

  const rows: DiffRow[] = [];
  let added = 0;
  let removed = 0;
  for (let k = 0; k < start; k++) rows.push({ kind: "context", oldNo: k + 1, newNo: k + 1, text: a[k] });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      rows.push({ kind: "context", oldNo: start + i + 1, newNo: start + j + 1, text: a[start + i] });
      i++;
      j++;
    } else if (j >= m || (i < n && lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) {
      rows.push({ kind: "del", oldNo: start + i + 1, newNo: null, text: a[start + i] });
      removed++;
      i++;
    } else {
      rows.push({ kind: "add", oldNo: null, newNo: start + j + 1, text: b[start + j] });
      added++;
      j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) rows.push({ kind: "context", oldNo: endA + k + 1, newNo: endB + k + 1, text: a[endA + k] });
  return { rows, added, removed, exact: true };
}
