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
 * { scheme, host, port, path } of a remote address, split where Git splits it, or null for a local
 * path. The scp forms (host:path, [host:port]:path) have the scheme "ssh". Scheme and host are in
 * lower case, the user is left out, and the path has no first slash. Takes a text of any length.
 */
export function remoteParts(address) {
  const text = String(address ?? "").trim();
  const slash = text.indexOf("/");
  const colon = text.indexOf(":", slash === -1 ? 0 : text.lastIndexOf("]", slash) + 1);
  if (colon < 1 || (slash !== -1 && slash < colon)) return null;
  const isUrl = text.startsWith("://", colon);
  const from = isUrl ? colon + 3 : 0;
  const to = isUrl ? text.indexOf("/", from) : colon;
  if (to === -1) return null;
  const place = text.slice(from, to).toLowerCase();
  const [host, port = ""] = place.slice(place.lastIndexOf("@") + 1).replace(/[[\]]/g, "").split(":");
  return { scheme: isUrl ? text.slice(0, colon).toLowerCase() : "ssh", host: host.replace(/\.$/, ""), port, path: text.slice(to + 1) };
}

const GITHUB_SCHEMES = new Set(["https", "http", "ssh", "git+ssh", "ssh+git", "git"]);
/** The hosts GitHub serves repos from; ssh.github.com is its ssh on port 443. */
const GITHUB_HOSTS = new Set(["github.com", "www.github.com", "ssh.github.com"]);

/** owner/name from an address on one of GitHub's own hosts, with any user, port and letter case, or null. */
function repoOnGitHub(text) {
  const at = remoteParts(text);
  if (!at || /\s/.test(text) || !GITHUB_SCHEMES.has(at.scheme) || !GITHUB_HOSTS.has(at.host) || !/^\d*$/.test(at.port)) return null;
  const repo = at.path.split("/").filter(Boolean).join("/");
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : null;
}

/**
 * owner/name from a git remote URL, or null. Takes https and ssh forms, and an
 * ssh host alias (git@github-work:owner/name.git), which a url.<x>.insteadOf
 * rewrite makes `git remote get-url` return. It never guesses: a caller may open
 * an issue or make a release in the repo it names.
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
  return alias ? `${alias[1]}/${name}` : repoOnGitHub(text);
}
