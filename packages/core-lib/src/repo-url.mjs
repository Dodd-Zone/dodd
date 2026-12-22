// The repo a git remote URL names, for everything that compares or shows one: gh-accounts.mjs (and
// through it presence and releases), the lessons' proposals, the git guard hook and the release
// publisher. No imports, so a hook can load it. Linear in the text; repo-url.selftest.mjs keeps the
// former pattern as a reference.

/** Longer texts are not a repo URL (GitHub allows 39 characters for an owner, 100 for a name). */
export const REPO_URL_MAX = 2048;

/** The text without the slashes and ".git" at its end, in any order: owner/name for owner/name.git/ */
export function trimRepoEnding(text) {
  let end = text.length;
  for (;;) {
    if (text.charCodeAt(end - 1) === 47) end--;
    else if (text.endsWith(".git", end)) end -= 4;
    else return end === text.length ? text : text.slice(0, end);
  }
}

/**
 * owner/name from a git remote URL, or null. Takes https and ssh forms, and an
 * ssh host alias (git@github-work:owner/name.git), which a url.<x>.insteadOf
 * rewrite makes `git remote get-url` return.
 */
export function repoFromRemoteUrl(url) {
  const whole = String(url ?? "").trim();
  if (whole.length > REPO_URL_MAX) return null;
  const text = trimRepoEnding(whole);
  const slash = text.lastIndexOf("/");
  const name = text.slice(slash + 1);
  if (slash < 1 || !name || /\s/.test(name)) return null;
  // The owner is what stands between "github.com/" or "github.com:" and the name.
  const before = text.slice(0, slash);
  const from = before.lastIndexOf("/") + 1;
  const part = before.slice(from);
  if (part && !/\s/.test(part) && before.slice(0, from).endsWith("github.com/")) return `${part}/${name}`;
  const word = part.split(/\s/).pop();
  const host = word.indexOf("github.com:");
  const owner = host === -1 ? "" : word.slice(host + "github.com:".length);
  if (owner) return `${owner}/${name}`;
  const alias = /^(?:ssh:\/\/)?[\w.-]+@[\w.-]+[:/]([^/\s]+)$/.exec(before);
  return alias ? `${alias[1]}/${name}` : null;
}
