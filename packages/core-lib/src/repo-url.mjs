// The repo a git remote URL names, for everything that compares or shows one: gh-accounts.mjs (and
// through it presence and releases), the lessons' proposals, the git guard hook and the release
// publisher. No imports, so a hook can load it. Linear in the text; repo-url.selftest.mjs compares it
// with reference patterns.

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
 * lower case, the user is left out, and the path has no first slash. Over http a "?", "#" or "\" ends
 * the host too and stays in the path. Takes a text of any length.
 */
export function remoteParts(address) {
  const text = String(address ?? "").trim();
  const slash = text.indexOf("/");
  const colon = text.indexOf(":", slash === -1 ? 0 : text.lastIndexOf("]", slash) + 1);
  if (colon < 1 || (slash !== -1 && slash < colon)) return null;
  const isUrl = text.startsWith("://", colon);
  const scheme = isUrl ? text.slice(0, colon).toLowerCase() : "ssh";
  const from = isUrl ? colon + 3 : 0;
  const to = isUrl ? from + text.slice(from).search(scheme.includes("http") ? /[/?#\\]/ : /\//) : colon;
  if (to < from) return null;
  const place = text.slice(from, to).toLowerCase();
  const [host, ...port] = place.slice(place.lastIndexOf("@") + 1).replace(/[[\]]/g, "").split(":");
  return { scheme, host: host.replace(/\.$/, ""), port: port.join(":"), path: text.slice(to).replace(/^[/:]/, "") };
}

const GITHUB_SCHEMES = new Set(["https", "http", "git+https", "ssh", "git+ssh", "ssh+git", "git"]);
/** The hosts GitHub serves repos from; ssh.github.com is its ssh on port 443. */
const GITHUB_HOSTS = new Set(["github.com", "www.github.com", "ssh.github.com"]);

/** One of GitHub's own hosts, compared as a whole. For ssh also an alias with that name as a part: github.com-work, work-github.com. */
const isGitHubHost = ({ scheme, host }) => GITHUB_HOSTS.has(host) || (scheme.includes("ssh") && host.split(/[-_]/).some((part) => GITHUB_HOSTS.has(part)));

/** owner/name from an address on one of GitHub's own hosts, with any user, port and letter case, or null. */
function repoOnGitHub(text) {
  const at = remoteParts(text);
  if (!at || /\s/.test(text) || !GITHUB_SCHEMES.has(at.scheme) || !isGitHubHost(at) || !/^\d*$/.test(at.port)) return null;
  const repo = at.path.split("/").filter(Boolean).join("/");
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : null;
}

/**
 * owner/name from a git remote URL, or null. Takes https and ssh forms, and an
 * ssh host alias (git@github-work:owner/name.git), which a url.<x>.insteadOf
 * rewrite makes `git remote get-url` return. Every other address needs one of GitHub's
 * own hosts, compared as a whole. It never guesses: a caller may open an issue or make
 * a release in the repo it names.
 */
export function repoFromRemoteUrl(url) {
  const whole = String(url ?? "").trim();
  if (whole.length > REPO_URL_MAX) return null;
  const text = trimRepoEnding(whole);
  // Any machine name can be an alias: only the ssh configuration knows what it stands for.
  const alias = /^(?:ssh:\/\/)?[\w.-]+@[\w.-]+[:/]([\w.-]+\/[\w.-]+)$/.exec(text);
  if (alias) return alias[1];
  // Without a scheme the host comes first and goes up to the slash, as in `gh --repo`: host/owner/name or //host/owner/name.
  return repoOnGitHub(remoteParts(text) ? text : `git://${text.replace(/^\/\//, "")}`);
}
