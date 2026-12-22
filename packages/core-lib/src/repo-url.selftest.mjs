// Selftest for the repo a remote URL names: node packages/core-lib/src/repo-url.selftest.mjs
// Same result as reference patterns on generated URLs and near misses, one repo for every way to
// write an address, linear cost (scaling-cost.mjs), and one function behind every caller.

import { repoFromRemoteUrl as viaAccounts } from "./gh-accounts.mjs";
import { REPO_URL_MAX, remoteParts, repoFromRemoteUrl, trimRepoEnding } from "./repo-url.mjs";
import { scaling } from "./scaling-cost.mjs";
import { repoFromRemote as viaProposals } from "../../lessons/src/proposals.mjs";
import { prMerges, pushRepos, repoOfUrl } from "../../../plugins/dodd/hooks/git-guard-lib.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}

let seed = 20261222;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const randomText = (alphabet, maxLen) => {
  let s = "";
  for (let k = (rand() * maxLen) | 0; k >= 0; k--) s += alphabet[(rand() * alphabet.length) | 0];
  return s;
};

// The former patterns. The reference below has the host as a whole.
const former = (url) => {
  const s = url.trim();
  const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(s) ?? /^(?:ssh:\/\/)?[\w.-]+@[\w.-]+[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(s);
  return m ? m[1] : null;
};
const withoutEnding = (s) => s.trim().replace(/(?:\/|\.git)+$/, "");
const REFERENCE = [
  // An address on one of GitHub's own hosts: over http; after another scheme or //; without one, or in the scp form.
  /^(?:https?|git\+https):\/\/(?:[^/\s?#\\]*@)?(?:www\.|ssh\.)?github\.com\.?(?::\d*)?\/+([\w.-]+)\/+([\w.-]+)$/i,
  /^(?:(?:git|ssh|git\+ssh|ssh\+git):)?\/\/(?:[^/\s]*@)?(?:www\.|ssh\.)?github\.com\.?(?::\d*)?\/+([\w.-]+)\/+([\w.-]+)$/i,
  /^(?:[^/:\s]*@)?(?:www\.|ssh\.)?github\.com\.?(?:\/+|:(?!\/\/)\/?)([\w.-]+)\/+([\w.-]+)$/i,
  // An ssh host alias with GitHub's name as a part of its own, with or without a user.
  /^(?:(?:ssh|git\+ssh|ssh\+git):\/\/(?:[^/\s]*@)?(?:[^/:\s@]*[-_])?(?:www\.|ssh\.)?github\.com(?:[-_][^/:\s@]*|\.)?(?::\d*)?\/+|(?:[^/:\s]*@)?(?:[^/:\s@]*[-_])?(?:www\.|ssh\.)?github\.com(?:[-_][^/:\s@]*|\.)?:(?!\/\/)\/?)([\w.-]+)\/+([\w.-]+)$/i,
  // Any other ssh host alias, which can be any machine name.
  /^(?:ssh:\/\/)?[\w.-]+@[\w.-]+[:/]([\w.-]+)\/([\w.-]+)$/,
];
const expected = (url) => {
  const m = REFERENCE.map((pattern) => pattern.exec(withoutEnding(url))).find(Boolean);
  return m ? `${m[1]}/${m[2]}` : null;
};
const ALPHABET = ["https://github.com/", "https://github.com/", "work-github.com:", "ssh://github.com_work/", "git@github.com:", "git@work:", "ssh://git@github.com/", "ssh://git@host:22/", "github.com:", "github.com", "GitHub.com/", "ssh://", "https://GitHub.com/", `ssh://git${"@"}ssh.github.com:443/`, "GITHUB.com:", ":22/", "owner/name", "owner", "name", "own-er/na.me", "a_b", "x",
  "/", "/", ".git", ".git/", ".", ":", "@", "git", " ", "\n", "\u2028", "é", "?", "#", "\\", `https://example.org#${"@"}GitHub.com/`];
/** The repo of a "gh ... --repo <value>" for the guard. */
const repoValue = (value) => prMerges(`gh pr merge 1 --repo '${value}'`)[0].repo;
let bad = "";
let named = 0;
let endings = 0;
let hosts = 0;
let kept = 0;
let none = 0;
let values = 0;
let cut = 0;
for (let n = 0; n < 120000 && !bad; n++) {
  // Every second text begins with a host and has up to three endings.
  const url = n % 2 ? randomText(ALPHABET.slice(0, 15), 1) + randomText(ALPHABET, 4) + randomText(["", "/", ".git", ".git/"], 3) : randomText(ALPHABET, 7);
  const now = repoFromRemoteUrl(url);
  const then = former(url);
  if (now !== expected(url)) bad = JSON.stringify([url, now, expected(url)]);
  // The former result or none. A name that kept a ".git" is the exception: it was one more ending.
  if (then !== null && now !== null && !then.endsWith(".git") && now !== then) bad = JSON.stringify([url, now, then]);
  if (now !== null) named++;
  if (now !== null && then === null) (former(withoutEnding(url)) === null ? hosts++ : endings++);
  if (then !== null) (now === then ? kept++ : none++);
  // The same address as a --repo value: gh reads it up to a "?" or "#".
  const address = expected(url.trim().split(/[?#]/)[0]);
  if (n % 4 > 1 || address === null) continue;
  if (repoValue(url) !== address.toLowerCase()) bad = JSON.stringify([url, repoValue(url), address]);
  (/[?#]/.test(url) ? cut++ : values++);
}
check("120,000 generated URLs give the reference result, with every ending read as none", !bad, bad);
check("the generated URLs include named repos of every kind, and former results of both kinds", named > 3000 && endings > 200 && hosts > 200 && kept > 1000 && none > 1000 && values > 1000 && cut > 200, `${named}, ${endings}, ${hosts}, ${kept}, ${none}, ${values}, ${cut}`);

const FORMS = ["https://github.com/Owner/na.me", `https://user${"@"}github.com/Owner/na.me`, "git@github.com:Owner/na.me", "git@github-work:Owner/na.me", "ssh://git@github.com/Owner/na.me",
  "https://GitHub.com/Owner/na.me", "https://www.github.com/Owner/na.me", "https://github.com:443/Owner/na.me", "https://github.com//Owner/na.me", "ssh://git@github.com:22/Owner/na.me", `ssh://git${"@"}ssh.github.com:443/Owner/na.me`,
  `ssh://git${"@"}ssh.GitHub.com/Owner//na.me`, "git+ssh://git@github.com:/Owner/na.me", "git+https://github.com/Owner/na.me", "github.com/Owner/na.me", "www.GitHub.com/Owner/na.me", "//github.com/Owner/na.me", "git@work:Owner/na.me", "work-github.com:Owner/na.me", "github.com-work:Owner/na.me", "ssh://work-github.com/Owner/na.me", `git+ssh://git${"@"}work_github.com:22/Owner/na.me`, `git${"@"}git.example.org:Owner/na.me`, "ssh://git@work/Owner/na.me", "git://github.com:9418/Owner/na.me", "git@GITHUB.COM:Owner/na.me", "git@github.com:/Owner/na.me", "GitHub.com:Owner/na.me", `[git${"@"}ssh.GitHub.com:443]:Owner/na.me`];
const ENDS = [""];
for (let from = 0, round = 0; round < 3; round++) {
  const to = ENDS.length;
  for (; from < to; from++) for (const part of ["/", ".git", ".git/"]) ENDS.push(ENDS[from] + part);
}
check(`${ENDS.length} endings name the same repo, in every URL form and for every caller`, FORMS.every((form) => ENDS.every((end) =>
  [repoFromRemoteUrl, viaAccounts, viaProposals].every((read) => read(form + end) === "Owner/na.me") && repoOfUrl(form + end) === "owner/na.me")));
check("a --repo value names the repo that gh reads", FORMS.every((form) => ["", "?x=1", "#readme", ".git?x=a/b", "/#a/b", "?x#y"].every((end) => repoValue(form + end) === "owner/na.me")) &&
  ["o/n", "o/n?x=1", "o/n#x"].every((v) => repoValue(v) === v) && repoValue("https://github.com/a/b?u=github.com/o/n") === "a/b");
check("the ending is cut alone: a name that contains git stays whole", trimRepoEnding("o/my.gitops") === "o/my.gitops" && trimRepoEnding("o/git") === "o/git" && trimRepoEnding("///.git") === "" && trimRepoEnding("") === "");
check("the callers share one function", viaAccounts === repoFromRemoteUrl && viaProposals === repoFromRemoteUrl);
check("another host, a local path and a longer path name no repo", ["https://gitlab.com/o/n", "https://GitHub.com.example.org/o/n", "https://notGitHub.com/o/n", `https://github.com:x${"@"}example.org/o/n`, `ssh://git${"@"}example.org:22/o/n`, "ssh://git@github.com:x/o/n",
  "https://notgithub.com/o/n", "https://www.notgithub.com/o/n", "notgithub.com:o/n", "work-notgithub.com:o/n", "https://work-github.com/o/n", "work-github.com/o/n", "work-github.com.example.org:o/n", "notgithub.com/o/n", "https://github.com.example.org/o/n", `https://github.com${"@"}example.org/o/n`, "https://example.org/github.com/o/n", "https://example.org/https://github.com/o/n", "https://example.org/github.com:o/n", "https://example.org/?u=github.com/o/n", "https://example.org#github.com/o/n",
  ...["#", "?", "\\", "/#", ":443?"].flatMap((end) => ["https://", "HTTP://", "git+https://"].map((scheme) => `${scheme}example.org${end}${"@"}GitHub.com/o/n`)), "https://GitHub.com?/o/n", "https://GitHub.com#o/n", "https://GitHub.com\\o/n",
  `git${"@"}example.org:github.com/o/n`, `git${"@"}example.org:github.com:o/n`, "C:/x/github.com/o/n", "/srv/github.com/o/n", "/srv/github.com:o/n", "../github.com/o/n", "file:///srv/github.com/o/n", "https://github.com:o/n", "owner/name",
  "file://GitHub.com/o/n", "C:\\src\\github.com\\o\\n", "./GitHub.com:o/n", "/src/GitHub.com/o/n", "https://github.com/o/n/pull/5", "https://GitHub.com/o", "https://GitHub.com/ o/n"].every((u) => repoFromRemoteUrl(u) === null));
check("remoteParts splits an address where Git does", JSON.stringify(["ssh://git@Host:22/o/n", "u@host:/o/n", "u@[host:22]:o/n", "https://u:p@host./o", "host:o", "C:/o/n", "./host:o", "ssh://host", "", null, "https://u#v@host:1/o?p", "https://host?o/n", "ssh://u#v@host/o"].map((u) => Object.values(remoteParts(u) ?? {}).join(" "))) ===
  JSON.stringify(["ssh host 22 o/n", "ssh host  /o/n", "ssh host 22 o/n", "https host  o", "ssh host  o", "ssh c  /o/n", "", "", "", "", "https u  #v@host:1/o?p", "https host  ?o/n", "ssh host  o"]));
check("no value, no repo", [null, undefined, "", "/", ".git", "not a url", "C:/tmp/origin.git", "https://github.com/", "https://github.com/owner", "https://github.com/owner/.git"].every((u) => repoFromRemoteUrl(u) === null));

const long = (n) => `https://github.com/owner/${"n".repeat(n - "https://github.com/owner/".length)}`;
check("a text up to the length limit is read, a longer one is not a repo", repoFromRemoteUrl(long(REPO_URL_MAX))?.startsWith("owner/nnn") && repoFromRemoteUrl(long(REPO_URL_MAX + 1)) === null);

const SHAPES = [(n) => "github.com:".repeat(n / 8), (n) => `git@github.com:o/${"n".repeat(n)}`, (n) => `https://github.com/o/n${".git/".repeat(n / 8)}`];
for (const [i, make] of SHAPES.entries()) {
  const a = scaling(repoFromRemoteUrl, make, 1 << 7);
  check(`text shape ${i + 1}: cost scales linearly (${a.text})`, a.linear);
}
const LONG = [(n) => `https://GitHub.com${"/".repeat(n)}o/n`, (n) => `${"x@".repeat(n / 2)}GitHub.com:o/n`, (n) => `https://${":".repeat(n)}@GitHub.com/o/n`, (n) => `git@GitHub.com:${"o/".repeat(n / 2)}n`, (n) => `${"[]".repeat(n / 2)}:o/n`, (n) => `https://GitHub.com/o/n${"/.git".repeat(n / 5)}`, (n) => `https://${"@.".repeat(n / 2)}#GitHub.com/o/n`, (n) => `github-work:${"./".repeat(n / 2)}o/n`];
for (const [i, make] of LONG.entries()) {
  const a = scaling(pushRepos, make, 1 << 10);
  check(`address shape ${i + 1}: cost scales linearly without a length limit (${a.text})`, a.linear);
}
const c = scaling(repoValue, (n) => `https://GitHub.com/o/n${"?#".repeat(n / 2)}`, 1 << 10);
check(`a --repo value: cost scales linearly without a length limit (${c.text})`, c.linear);
const b = scaling(former, SHAPES[0], 1 << 10, 9);
check(`text shape 1: the same check fails on the former pattern (${b.text})`, !b.linear);

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
