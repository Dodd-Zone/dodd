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
