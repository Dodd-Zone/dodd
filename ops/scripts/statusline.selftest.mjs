// Selftest for the short status line of ops/scripts/statusline.mjs, run through
// the real script over stdin:
//   node ops/scripts/statusline.selftest.mjs [--print]
// --print also shows each input window and the line the script printed.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createScratch } from "./lib/scratch.mjs";
import { formatShortStatus } from "./statusline.mjs";

const STATUSLINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "statusline.mjs");
const PRINT = process.argv.includes("--print");
const claude = createScratch("statusline").dir;
const stateFile = path.join(claude, "state", "rate-limits.json");

function run(input, args = []) {
  const env = { ...process.env, CLAUDE_CONFIG_DIR: claude };
  delete env.DODD_STATUSLINE_CHAIN;
  return spawnSync(process.execPath, [STATUSLINE, ...args], { input, env, encoding: "utf8", windowsHide: true });
}

const BASE = { model: { display_name: "Opus 5.5" }, workspace: { current_dir: "/w" }, context_window: { used_percentage: 20 } };
const HEAD = "Opus 5.5 /w ctx:20%";

// Offsets sit 30 seconds above a whole minute, so the time the child process
// takes to start cannot change the printed value. Each case reads the clock
// itself: with one time for all, a slow computer used up the 30 seconds before
// the last ones ran.
const seconds = () => Math.floor(Date.now() / 1000);
const five = (used_percentage, resets_at) => ({ five_hour: { used_percentage, resets_at } });

const casesAt = (now, at = (d, h, m) => now + d * 86400 + h * 3600 + m * 60 + 30) => [
  ["both windows with time left", { ...five(42, at(0, 1, 20)), seven_day: { used_percentage: 63, resets_at: at(3, 4, 0) } }, "5h:42% (1h 20m) 7d:63% (3d 4h)"],
  ["under an hour", five(42, at(0, 0, 45)), "5h:42% (45m)"],
  ["under a minute", five(99.6, now + 45), "5h:100% (<1m)"],
  ["whole hours", five(1, at(0, 2, 0)), "5h:1% (2h)"],
  ["reset time passed: window left out", { ...five(97, now - 60), seven_day: { used_percentage: 63, resets_at: at(3, 4, 0) } }, "7d:63% (3d 4h)"],
  ["both reset times passed", { ...five(97, now - 60), seven_day: { used_percentage: 88, resets_at: 0 } }, ""],
  ["no resets_at", five(42), "5h:42%"],
  ["resets_at null", five(42, null), "5h:42%"],
  ["resets_at is a string", five(42, String(at(0, 1, 0))), "5h:42%"],
  ["resets_at in milliseconds", five(42, at(0, 1, 0) * 1000), "5h:42%"],
  ["no rate_limits", undefined, ""],
  ["rate_limits null", null, ""],
  ["only the five hour window", five(42, at(0, 1, 20)), "5h:42% (1h 20m)"],
  ["only the seven day window", { seven_day: { used_percentage: 63, resets_at: at(6, 23, 0) } }, "7d:63% (6d 23h)"],
  ["null windows", { five_hour: null, seven_day: null }, ""],
  ["null fields", { ...five(null, at(0, 1, 0)), seven_day: { used_percentage: null, resets_at: null } }, ""],
];

const count = casesAt(0).length;
for (let i = 0; i < count; i++) {
  const now = seconds();
  const [name, rate_limits, limits] = casesAt(now)[i];
  const r = run(JSON.stringify({ ...BASE, rate_limits }));
  if (PRINT) console.log(`${name}\n  in : rate_limits=${JSON.stringify(rate_limits)} (now=${now})\n  out: ${r.stdout}`);
  assert.equal(r.status, 0, `${name}: ${r.stderr}`);
  assert.equal(r.stdout, limits ? `${HEAD} ${limits}` : HEAD, name);
}

// The exact boundary: at resets_at the old window is already over.
const fixed = { rate_limits: five(50, 1000) };
assert.equal(formatShortStatus(fixed, "", 999_000), "Claude 5h:50% (<1m)");
assert.equal(formatShortStatus(fixed, "", 1_000_000), "Claude");

// The file core-lib's quota reader loads keeps its shape and raw values, also
// for a window the line leaves out.
const stale = five(97, seconds() - 60);
run(JSON.stringify({ ...BASE, session_id: "s-1", rate_limits: stale }));
const saved = JSON.parse(fs.readFileSync(stateFile, "utf8"));
assert.deepEqual(Object.keys(saved), ["updatedAt", "session_id", "model", "context_window", "rate_limits"]);
assert.deepEqual(saved.rate_limits, stale);

// --wrap passes the input through and prints only what the wrapped command prints.
const echo = path.join(claude, "echo.mjs");
fs.writeFileSync(echo, "process.stdin.pipe(process.stdout);");
const input = JSON.stringify({ ...BASE, rate_limits: stale });
const wrapped = run(input, ["--wrap", `"${process.execPath}" "${echo}"`]);
assert.equal(wrapped.status, 0, wrapped.stderr);
assert.equal(wrapped.stdout, input);

// Broken input: nothing printed, exit code 0.
for (const broken of ["", "not json", "{\"rate_limits\":", "null", "42"]) {
  const r = run(broken);
  if (PRINT) console.log(`broken input ${JSON.stringify(broken)}\n  out: ${JSON.stringify(r.stdout)} exit=${r.status}`);
  assert.equal(r.status, 0, `${JSON.stringify(broken)}: ${r.stderr}`);
  assert.ok(!/NaN|undefined|%/.test(r.stdout), `${JSON.stringify(broken)}: ${r.stdout}`);
}

console.log(`statusline selftest: all checks passed (${count} stdin cases)`);
