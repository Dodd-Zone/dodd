// Selftest for the repo a remote URL names: node packages/core-lib/src/repo-url.selftest.mjs
// Same result as the former pattern on generated URLs and near misses, one repo for every way to end
// a URL, linear cost (scaling-cost.mjs), and one function behind every caller.

import { repoFromRemoteUrl as viaAccounts } from "./gh-accounts.mjs";
import { REPO_URL_MAX, repoFromRemoteUrl, trimRepoEnding } from "./repo-url.mjs";
import { scaling } from "./scaling-cost.mjs";
import { repoFromRemote as viaProposals } from "../../lessons/src/proposals.mjs";
import { repoOfUrl } from "../../../plugins/dodd/hooks/git-guard-lib.mjs";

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

const formerIn = (s) => {
  const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(s) ?? /^(?:ssh:\/\/)?[\w.-]+@[\w.-]+[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(s);
  return m ? m[1] : null;
};
const former = (url) => formerIn(url.trim());
const withoutEnding = (s) => s.trim().replace(/(?:\/|\.git)+$/, "");
const ALPHABET = ["https://github.com/", "https://github.com/", "git@github.com:", "git@work:", "ssh://git@github.com/", "ssh://git@host:22/", "github.com:", "github.com", "GitHub.com/", "ssh://", "owner", "name", "own-er/na.me", "a_b", "x",
  "/", "/", ".git", ".git/", ".", ":", "@", "git", " ", "\n", "\u2028", "é"];
let bad = "";
let named = 0;
let endings = 0;
for (let n = 0; n < 120000 && !bad; n++) {
  const url = randomText(ALPHABET, 7);
  const now = repoFromRemoteUrl(url);
  const then = former(url);
  if (now !== formerIn(withoutEnding(url))) bad = JSON.stringify([url, now, formerIn(withoutEnding(url))]);
  // A name that kept a ".git" is the one former result that changes: it was one more ending.
  if (then !== null && !then.endsWith(".git") && now !== then) bad = JSON.stringify([url, now, then]);
  if (now !== null) named++;
  if (now !== null && then === null) endings++;
}
check("120,000 generated URLs give the former result, with every ending read as none", !bad, bad);
check("the generated URLs include named repos and endings the former pattern missed", named > 3000 && endings > 200, `${named}, ${endings}`);

const FORMS = ["https://github.com/Owner/na.me", `https://user${"@"}github.com/Owner/na.me`, "git@github.com:Owner/na.me", "git@github-work:Owner/na.me", "ssh://git@github.com/Owner/na.me"];
const ENDS = [""];
for (let from = 0, round = 0; round < 3; round++) {
  const to = ENDS.length;
  for (; from < to; from++) for (const part of ["/", ".git", ".git/"]) ENDS.push(ENDS[from] + part);
}
check(`${ENDS.length} orders of slashes and .git at the end name the same repo, in every URL form and for every caller`, FORMS.every((form) => ENDS.every((end) =>
  [repoFromRemoteUrl, viaAccounts, viaProposals].every((read) => read(form + end) === "Owner/na.me") && repoOfUrl(form + end) === "owner/na.me")));
check("the ending is cut alone: a name that contains git stays whole", trimRepoEnding("o/my.gitops") === "o/my.gitops" && trimRepoEnding("o/git") === "o/git" && trimRepoEnding("///.git") === "" && trimRepoEnding("") === "");
check("the callers share one function", viaAccounts === repoFromRemoteUrl && viaProposals === repoFromRemoteUrl);
check("no value, no repo", [null, undefined, "", "/", ".git", "not a url", "C:/tmp/origin.git", "https://github.com/", "https://github.com/owner", "https://github.com/owner/.git"].every((u) => repoFromRemoteUrl(u) === null));

const long = (n) => `https://github.com/owner/${"n".repeat(n - "https://github.com/owner/".length)}`;
check("a text up to the length limit is read, a longer one is not a repo", repoFromRemoteUrl(long(REPO_URL_MAX))?.startsWith("owner/nnn") && repoFromRemoteUrl(long(REPO_URL_MAX + 1)) === null);

for (const [name, make] of [["a repeated host", (n) => "github.com:".repeat(n / 8)], ["a long name", (n) => `git@github.com:o/${"n".repeat(n)}`], ["many endings", (n) => `https://github.com/o/n${".git/".repeat(n / 8)}`]]) {
  const a = scaling(repoFromRemoteUrl, make, 1 << 7);
  check(`${name}: cost scales linearly (${a.text})`, a.linear);
}
const b = scaling(former, (n) => "github.com:".repeat(n / 8), 1 << 10, 9);
check(`a repeated host: the same check fails on the former pattern (${b.text})`, !b.linear);

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
