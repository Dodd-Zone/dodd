/** The shown pieces of a path. `lead` ends at the last separator; `head` + `tail` is the name, `head` being what a narrow place may cut. */
export interface ShownPath {
  lead: string;
  head: string;
  tail: string;
}

/** How much of the end of a long name always stays, and the longest name that is never cut. */
const TAIL = 10;
const WHOLE_NAME = 14;

/** A Windows path: a drive, a UNC share, or backslashes without a slash. A backslash in a POSIX path is part of a name. */
const isWindows = (path: string): boolean => /^(?:[a-z]:(?:[\\/]|$)|\\\\)/i.test(path) || (path.includes('\\') && !path.includes('/'));

/**
 * The end of a path: an ellipsis, the two folders above and the name, in the path's own separators. A path of
 * three parts or fewer (a drive, a server and `~` each count as one) is shown whole.
 */
export function shortenPath(path: string): ShownPath {
  const windows = isWindows(path);
  const isSep = (i: number) => path[i] === '/' || (windows && path[i] === '\\');
  const skipSeps = (end: number) => { while (end > 0 && isSep(end - 1)) end -= 1; return end; };
  /** Where the last part before `end` begins. */
  const partStart = (end: number) => { let i = skipSeps(end); while (i > 0 && !isSep(i - 1)) i -= 1; return i; };
  const name = partStart(path.length); // a trailing separator stays with the name
  const cutAt = skipSeps(partStart(partStart(name))); // above 0 when there is a fourth part
  const lead = cutAt > 0 ? `…${path.slice(cutAt, name)}` : path.slice(0, name);
  const letters = Array.from(new Intl.Segmenter().segment(path.slice(name)), (s) => s.segment);
  const cut = letters.length > WHOLE_NAME ? letters.length - TAIL : 0;
  return { lead, head: letters.slice(0, cut).join(''), tail: letters.slice(cut).join('') };
}
