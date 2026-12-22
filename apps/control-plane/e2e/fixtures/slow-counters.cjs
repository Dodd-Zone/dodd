// Preloaded into one dashboard under test (NODE_OPTIONS=--require, e2e/specs/25-frame-first.spec.mjs):
// makes the shell's counter sources slow or broken on demand, without a switch in the app's code.
// E2E_COUNTERS names a JSON file that is read on each call:
//   blockMs       the Review count holds the whole process that long (a synchronous source);
//   gitMs         the releases count answers that much later (an asynchronous source);
//   breakReports  the reports scan throws (a failed source).
// "<file>.log" notes each request and each synchronous block with its time, so a failing case shows
// what held the process. It sleeps, it does not spin.
const fs = require("node:fs");
const childProcess = require("node:child_process");
const http = require("node:http");
const { syncBuiltinESMExports } = require("node:module");
const { promisify } = require("node:util");

const control = process.env.E2E_COUNTERS;
if (control) {
  const { readFileSync, appendFileSync, statSync, readdirSync } = fs;
  const wanted = () => {
    try {
      return JSON.parse(readFileSync(control, "utf8"));
    } catch {
      return {};
    }
  };
  const normal = (file) => String(file).replaceAll("\\", "/");

  const note = (line) => appendFileSync(`${control}.log`, `${Date.now()} ${line}\n`);
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, request, ...rest) {
    if (event === "request") note(`request ${request.url}${request.headers["next-router-prefetch"] ? " (prefetch)" : ""}`);
    return emit.call(this, event, request, ...rest);
  };

  // The Review count's change stamp asks about this folder on every read of the number.
  let blockedUntil = 0;
  fs.statSync = function (file, ...rest) {
    const { blockMs } = wanted();
    // One block per request: the stamp asks again right after computing.
    if (blockMs && normal(file).endsWith(".dodd/knowledge-updates") && Date.now() - blockedUntil > 500) {
      note("block");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, blockMs);
      blockedUntil = Date.now();
    }
    return statSync.call(this, file, ...rest);
  };

  fs.readdirSync = function (dir, ...rest) {
    if (wanted().breakReports && normal(dir).endsWith("content/ops-runs")) throw new Error("e2e: the reports folder cannot be read");
    return readdirSync.call(this, dir, ...rest);
  };

  const execFile = childProcess.execFile;
  const wait = () => {
    const { gitMs } = wanted();
    return new Promise((resolve) => setTimeout(resolve, gitMs || 0));
  };
  const slowed = function (...args) {
    return execFile.apply(this, args);
  };
  slowed[promisify.custom] = async (file, args, options) => {
    if (file === "git" && args?.[0] === "tag") await wait();
    return execFile[promisify.custom](file, args, options);
  };
  childProcess.execFile = slowed;
  syncBuiltinESMExports();
}
