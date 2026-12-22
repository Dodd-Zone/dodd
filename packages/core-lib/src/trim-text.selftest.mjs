// Selftest for the slash trims: node packages/core-lib/src/trim-text.selftest.mjs
// Each trim gives what the former pattern gave, on random and edge text; text between the ends is
// never changed (words are never joined); cost scales linearly while the same check
// (scaling-cost.mjs, a ratio between two sizes) fails on the former pattern.

import { trimSlashes, trimTrailingSeparators, trimTrailingSlashes } from "./trim-text.mjs";
import { trimTrailingSlashes as viaPackage } from "@dodd/core-lib/trim-text";
import { scaling } from "./scaling-cost.mjs";
import { inventoryState, packStatePath } from "./state-layout.mjs";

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

const SITES = [
  { site: "trailing slashes", former: (s) => s.replace(/\/+$/, ""), now: trimTrailingSlashes, hostile: (n) => `${"/".repeat(n)}a` },
  { site: "slashes at both ends", former: (s) => s.replace(/^\/+|\/+$/g, ""), now: trimSlashes, hostile: (n) => `a${"/".repeat(n)}a` },
  { site: "trailing separators", former: (s) => s.replace(/[\\/]+$/, ""), now: trimTrailingSeparators, hostile: (n) => `${"\\/".repeat(n / 2)}a` },
];
const ALPHABET = ["/", "/", "a", "\\", " ", "\n", "b c", "é"];

for (const { site, former, now, hostile } of SITES) {
  let bad = "";
  let changed = 0;
  for (let n = 0; n < 60000 && !bad; n++) {
    const text = randomText(ALPHABET, 16);
    const a = now(text);
    if (a !== former(text)) bad = JSON.stringify([text, a, former(text)]);
    if (a !== text) changed++;
  }
  check(`${site}: 60,000 random strings give the former result`, !bad, bad);
  check(`${site}: the random strings include texts that are cut`, changed > 3000, String(changed));
  check(`${site}: edge texts give the former result`, ["", "/", "//", "a", "a/", "/a", "//a//", "a//b//", "\\", "a\\/\\", "a / b /"].every((t) => now(t) === former(t)));
  const a = scaling(now, hostile, 1 << 12);
  check(`${site}: cost scales linearly (${a.text})`, a.linear);
  const b = scaling(former, hostile, 1 << 10, 9);
  check(`${site}: the same check fails on the former pattern (${b.text})`, !b.linear);
}
check("words and slashes between the ends are never changed", trimSlashes("//a//b  c///") === "a//b  c" && trimTrailingSlashes("a//b//") === "a//b" && trimTrailingSeparators("a\\\\b  c\\/") === "a\\\\b  c");
{
  const formerPath = (dir) => `${dir.replace(/[\\/]+$/, "")}/packs/slack`;
  const hostile = SITES[2].hostile;
  const a = scaling((dir) => packStatePath(dir, "slack"), hostile, 1 << 12);
  check(`pack state folder: cost scales linearly (${a.text})`, a.linear);
  check("pack state folder: ends of every kind give the former result", ["/w/.dodd", "/w/.dodd/", "C:\\w\\.dodd\\", "C:\\w\\.dodd\\/\\", "/", ""].every((dir) => packStatePath(dir, "slack") === formerPath(dir)));
  check("state inventory: the folder name is read without its trailing separators", ["", "/", "//"].every((end) => inventoryState(`/no/such/folder/.jarvis${end}`).root === ".jarvis"));
  const inventory = scaling(inventoryState, (n) => `/no/${hostile(n)}`, 1 << 12);
  check(`state inventory: cost scales linearly (${inventory.text})`, inventory.linear);
}
check("the package export is the same helper", viaPackage === trimTrailingSlashes);

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
