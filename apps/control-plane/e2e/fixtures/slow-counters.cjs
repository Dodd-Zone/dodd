// Preloaded into one dashboard under test (NODE_OPTIONS=--require, e2e/specs/25-frame-first.spec.mjs):
// makes the shell's counter sources slow or broken on demand, and a frame slow to leave, without a
// switch in the app's code. E2E_COUNTERS names a JSON file that is read on each call:
//   hold          the Review count holds the whole process until the file no longer says so
//                 (a synchronous source), once per request;
//   holdGit       the releases count answers only when the file no longer says so (an asynchronous one);
//   breakReports  the reports scan throws (a failed source);
//   frameMs       the first piece of a compressed response, the frame, takes that much longer to leave
//                 (noted as "late"); what follows it queues behind it, as it would.
// "<file>.log" notes each request, and each hold with how it ended ("released", or "gave up" when
// nobody let go), so a failing case shows what held the process. It sleeps, it does not spin.
const fs = require("node:fs");
const childProcess = require("node:child_process");
const http = require("node:http");
const zlib = require("node:zlib");
const { AsyncLocalStorage } = require("node:async_hooks");
const { syncBuiltinESMExports } = require("node:module");
const { promisify } = require("node:util");

/** A hold nobody ends must not hang the run: after this long the source answers anyway. */
const GIVE_UP_MS = 60_000;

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
  const current = new AsyncLocalStorage();
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, request, ...rest) {
    if (event !== "request") return emit.call(this, event, request, ...rest);
    note(`request ${request.url}${request.headers["next-router-prefetch"] ? " (prefetch)" : ""}`);
    return current.run(request, () => emit.call(this, event, request, ...rest));
  };

  // Only what the spec itself asks for is held or made late, and never a link prefetch: a request from
  // anywhere else (a program that looks at new local ports) must not take the hold.
  const watched = () => {
    const headers = current.getStore()?.headers;
    return !!headers && !!headers["x-e2e-watched"] && !headers["next-router-prefetch"];
  };

  // The Review count's change stamp asks about this folder on every read of the number.
  const nap = new Int32Array(new SharedArrayBuffer(4));
  const held = new WeakSet();
  fs.statSync = function (file, ...rest) {
    const request = current.getStore();
    if (watched() && !held.has(request) && normal(file).endsWith(".dodd/knowledge-updates") && wanted().hold) {
      held.add(request);
      note("block");
      const end = Date.now() + GIVE_UP_MS;
      while (wanted().hold && Date.now() < end) Atomics.wait(nap, 0, 0, 20);
      note(wanted().hold ? "gave up" : "released");
    }
    return statSync.call(this, file, ...rest);
  };

  fs.readdirSync = function (dir, ...rest) {
    if (wanted().breakReports && normal(dir).endsWith("content/ops-runs")) throw new Error("e2e: the reports folder cannot be read");
    return readdirSync.call(this, dir, ...rest);
  };

  // zlib defines createGzip read-only: a plain assignment does nothing here, and says nothing.
  const createGzip = zlib.createGzip;
  Object.defineProperty(zlib, "createGzip", {
    configurable: true,
    enumerable: true,
    writable: true,
    value: function (...args) {
      const zip = createGzip.apply(this, args);
      const { frameMs } = wanted();
      if (frameMs && watched()) {
        const transform = zip._transform;
        zip._transform = function (...chunk) {
          zip._transform = transform;
          note("late");
          setTimeout(() => transform.apply(this, chunk), frameMs);
        };
      }
      return zip;
    },
  });

  const execFile = childProcess.execFile;
  const let_go = async () => {
    if (!wanted().holdGit) return;
    note("block git");
    while (wanted().holdGit) await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const slowed = function (...args) {
    return execFile.apply(this, args);
  };
  slowed[promisify.custom] = async (file, args, options) => {
    if (file === "git" && ["for-each-ref", "tag"].includes(args?.[0])) await let_go();
    return execFile[promisify.custom](file, args, options);
  };
  childProcess.execFile = slowed;
  syncBuiltinESMExports();
}
