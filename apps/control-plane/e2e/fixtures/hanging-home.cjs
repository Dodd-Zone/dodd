// Preloaded into a dashboard under test and its child processes (NODE_OPTIONS=--require): every file call on the folder
// DODD_TEST_HANGING_HOME, or on something in it, blocks its process, as a dead network folder does. "<folder>.log" gets a line with the
// process id for each. For e2e/specs/35-providers-list.spec.mjs and scripts/providers-homes.selftest.ts.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { syncBuiltinESMExports } = require("node:module");

/** What a test left hanging must not stay for good. Far past every limit under test. */
const GIVE_UP_MS = 20_000;

const home = process.env.DODD_TEST_HANGING_HOME;
if (home) {
  const { appendFileSync } = fs;
  const block = (file) => {
    if (typeof file !== "string" || (file !== home && !file.startsWith(home + path.sep))) return;
    appendFileSync(`${home}.log`, `${process.pid}\n`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, GIVE_UP_MS);
    throw Object.assign(new Error(`ETIMEDOUT: ${file}`), { code: "ETIMEDOUT" });
  };
  const wrap = (from, name) => {
    const real = from[name];
    from[name] = Object.assign(function (file, ...rest) {
      block(file);
      return real.call(this, file, ...rest);
    }, real);
  };
  for (const name of ["access", "lstat", "open", "opendir", "readdir", "readFile", "realpath", "stat"]) {
    for (const [from, called] of [[fs, name], [fs, `${name}Sync`], [fs.promises, name]]) if (from[called]) wrap(from, called);
  }
  wrap(fs, "existsSync");
  syncBuiltinESMExports();
}
