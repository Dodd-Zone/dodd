// Paths as text, of Windows and of the others. Nothing here looks at a disk.

const separatorOf = (path: string) => (path.includes('\\') ? '\\' : '/');
/** The path without a separator at its end, except for "/" and "C:\", which are nothing without theirs. */
const bare = (path: string) => (/^([a-z]:)?[\\/]$/i.test(path) ? path : path.replace(/(?<![\\/])[\\/]+$/, ''));

/** A typed or pasted path: without the quotes that Windows puts around a copied one, and without a separator at its end. */
export const cleanPath = (text: string): string => bare(text.trim().replace(/^"(.*)"$/, '$1').trim());

/** A text with a separator goes somewhere; one without only looks for a name. */
export const isPath = (text: string): boolean => /[\\/]/.test(text);

/** The start of a path in a folder: "docs/". */
export const inside = (folder: string): string => (/[\\/]$/.test(folder) ? folder : folder + separatorOf(folder));

/** A whole path that was typed or pasted behind `start`, the folder that stood in the field, takes its place: "/ws//srv/app" is "/srv/app".
 *  `was` is the text before this change: a deletion can leave a separator right behind `start`, and that is no new path. */
export function instead(text: string, start: string, was: string = start): string {
  const behind = (of: string) => (start && of.startsWith(start) ? of.slice(start.length) : '');
  const whole = (of: string) => /^\s*"?([\\/]|~[\\/]|[a-z]:[\\/])/i.test(of);
  const [rest, before] = [behind(text), behind(was)];
  return whole(rest) && !whole(before) && !before.endsWith(rest) ? rest : text;
}

/** The folder of a path and the name in it: "docs/brand/lo" is "docs/brand" and "lo". A text without a separator is only a name. */
export function splitPath(text: string): [folder: string, name: string] {
  const path = text.trimStart().replace(/^"/, '');
  const end = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
  return [bare(path.slice(0, end)), path.slice(end).trim().replace(/"$/, '')];
}

/** The last part of a path; the whole of a root. */
export const nameOfPath = (path: string): string => splitPath(bare(path))[1] || path;

/** Whether two texts are the same path. Capitals count only outside Windows. */
export function samePath(a: string, b: string): boolean {
  const [x, y] = [a, b].map((p) => bare(p).replaceAll('\\', '/'));
  return x === y || (/^([a-z]:|\/\/)/i.test(x) && x.toLowerCase() === y.toLowerCase());
}
