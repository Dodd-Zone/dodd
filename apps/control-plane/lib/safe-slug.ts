import path from "path";

// A slug names one folder or file directly under a known parent. The character
// class allows dots (dated slugs and `name.v2` style names need them), so `.` and
// `..` pass a regex-only check and then resolve to the parent or its parent. This
// helper keeps the character check and adds the resolve-and-compare check.
const SLUG_CHARS = /^[a-zA-Z0-9._-]+$/;

/** True when `slug` is a plain name: allowed characters, and not `.`, `..` or only dots. */
export function isSafeSlug(slug: unknown): slug is string {
  return typeof slug === "string" && SLUG_CHARS.test(slug) && !/^\.+$/.test(slug);
}

/**
 * The absolute path of `name` as a direct child of `parent`, or null when `name`
 * is not a plain name or does not resolve to exactly `parent/name` (so `..`, `.`,
 * separators and anything else that escapes or collapses is refused).
 */
export function directChild(parent: string, name: unknown): string | null {
  if (!isSafeSlug(name)) return null;
  const root = path.resolve(parent);
  const child = path.resolve(root, name);
  if (path.dirname(child) !== root || path.basename(child) !== name) return null;
  return child;
}

// Characters no inbox file name may hold on any platform: both separators, the drive and
// stream colon, and control characters (NUL included). A Windows separator is a plain
// character on POSIX, so the check is the same text check everywhere.
// eslint-disable-next-line no-control-regex
const INBOX_NAME_BAD = /[\\/:\u0000-\u001f\u007f]/;

/**
 * The file name of an inbox item id (`inbox/<name>.md`), or null when the id is anything else:
 * another folder, a nested path, a name with a separator of either platform, a drive letter or
 * stream colon, a control character, `.`/`..`, or a name that is not Markdown.
 */
export function inboxItemName(id: unknown): string | null {
  if (typeof id !== "string" || !id.startsWith("inbox/")) return null;
  const name = id.slice("inbox/".length);
  if (!name.endsWith(".md") || name === ".md" || INBOX_NAME_BAD.test(name)) return null;
  // Windows ignores trailing dots and spaces, so "x.md." or "x.md " would name "x.md".
  if (/[. ]$/.test(name)) return null;
  return name;
}

/**
 * The absolute path of inbox item `id` as a direct child of `inboxDir`, or null when the id is
 * not a plain inbox file name or does not resolve to exactly `inboxDir/<name>`. The folder is
 * the inbox only: unlike the general item resolver, never the code checkout.
 */
export function inboxItemPath(inboxDir: string, id: unknown): string | null {
  const name = inboxItemName(id);
  if (!name) return null;
  const root = path.resolve(inboxDir);
  const file = path.resolve(root, name);
  if (path.dirname(file) !== root || path.basename(file) !== name) return null;
  return file;
}
