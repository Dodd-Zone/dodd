// The lessons path trims keep their results while reading each text once:
// node packages/lessons/src/trim-text.selftest.mjs
import { cwdMatches } from "./store.mjs";
import { parseHome } from "./session-home.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 300)})` : ""}`);
}

check("a home with trailing slashes or backslashes and a content/ prefix is read", JSON.stringify(parseHome("content/missions/alpha///")) === JSON.stringify({ kind: "mission", home: "missions/alpha", sessions: "missions/alpha/sessions" }) && parseHome("missions\\alpha\\")?.home === "missions/alpha");
check("a home with a slash inside the name is not a mission home", parseHome("missions/a/b/") === null && parseHome("/") === null && parseHome("") === null);
const lesson = (globs) => ({ triggers: { cwd: globs } });
check("a cwd glob matches a folder, with or without trailing slashes, in any case", cwdMatches(lesson(["C:/Work/App/"]), "c:\\work\\app\\sub") && cwdMatches(lesson(["/work/x///"]), "/work/x") && !cwdMatches(lesson(["/work/x/"]), "/work/xy"));

// A long run of slashes costs the same per character as a short one (ratio of best-of-three runs).
const best = (fn) => {
  let ms = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    fn();
    ms = Math.min(ms, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  return ms;
};
const run = (n) => best(() => { parseHome(`missions/a${"/".repeat(n)}x`); cwdMatches(lesson([`/a${"/".repeat(n)}`]), "/a"); });
const t1 = run(1 << 15);
const t2 = run(1 << 17);
check(`a run of slashes in a home or a glob scales linearly (${t1.toFixed(1)} ms, ${t2.toFixed(1)} ms)`, t2 < 40 || t2 / Math.max(t1, 0.05) < 8);

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
