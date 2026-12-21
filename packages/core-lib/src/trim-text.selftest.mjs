// Selftest for the slash trims: node packages/core-lib/src/trim-text.selftest.mjs
// Each trim gives what the former pattern gave, on random and edge text; text between the ends is
// never changed (words are never joined); cost scales linearly while the same check fails on the
// former pattern. A cost check is a ratio of the best of three runs at two sizes, so a busy
// machine cannot fail it.

import { trimSlashes, trimTrailingSeparators, trimTrailingSlashes } from "./trim-text.mjs";
import { trimTrailingSlashes as viaPackage } from "@dodd/core-lib/trim-text";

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

const best = (fn, text) => {
  let ms = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    fn(text);
    ms = Math.min(ms, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  return ms;
};
// Linear cost grows about fourfold for a fourfold text (quadratic: sixteenfold); a run under 40 ms passes.
const linear = (fn, hostile, small, large) => {
  const t1 = best(fn, hostile(small));
  const t2 = best(fn, hostile(large));
  return { ok: t2 < 40 || t2 / Math.max(t1, 0.05) < 8, t1, t2 };
};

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
  const a = linear(now, hostile, 1 << 16, 1 << 18);
  check(`${site}: cost scales linearly (${a.t1.toFixed(1)} ms, ${a.t2.toFixed(1)} ms for four times the text)`, a.ok);
  const b = linear(former, hostile, 1 << 12, 1 << 14);
  check(`${site}: the same check fails on the former pattern (${b.t1.toFixed(1)} ms, ${b.t2.toFixed(1)} ms)`, !b.ok);
}
check("words and slashes between the ends are never changed", trimSlashes("//a//b  c///") === "a//b  c" && trimTrailingSlashes("a//b//") === "a//b" && trimTrailingSeparators("a\\\\b  c\\/") === "a\\\\b  c");
check("the package export is the same helper", viaPackage === trimTrailingSlashes);

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
