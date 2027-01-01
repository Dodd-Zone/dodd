#!/usr/bin/env node
// Make sure better-sqlite3 (run-state's SQLite) has its native binary.
//
// The binary comes from the maker's release on GitHub, which can be changed at any time. So the package's
// own install script is switched off (package.json, ignoredBuiltDependencies), and this script fetches the file with
// the same prebuild-install: into an empty folder, and it goes into the package only when its SHA-256 is the one
// in lib/native-sums.mjs. Nothing loads it before.
//
//   node ops/scripts/ensure-native.mjs     (start.bat runs it after pnpm install)
//
// Exit 0 when the module loads (already, or after installing), 1 otherwise.

import { createRequire } from "node:module";
import { childEnv as envFor, execFileSync, spawnSync } from "../../packages/core-lib/src/child-process.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { detachSharedFiles } from "./lib/native-binary.mjs";
import { ensureNativeRecorded } from "./lib/native-repair.mjs";
import { NATIVE_SUMS } from "./lib/native-sums.mjs";
import { readTar } from "./lib/release-artifact.mjs";

const script = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(script), "..", "..");
const fromRunState = createRequire(path.join(root, "packages", "run-state", "package.json"));
const childEnv = { ...process.env };
const BINARY = "better_sqlite3.node";
// The download. Node's agent gives 5 seconds to make a connection, and after a redirect (the maker's release has one)
// also for silence: too short for a slow network. A failure that can pass is tried again; all tries and the pauses
// between them take at most ALL_TRIES_MS together.
const CONNECT_MS = 15_000;
const PAUSES_MS = [1_000, 3_000];
const ALL_TRIES_MS = 120_000;
const END_MS = 3_000; // what a try gets to end by itself after its time
const AGAIN = 75; // what a try ends with when another one may work
const MISSING = 76; // the same for a 404, which is asked again only once
const ADVICE = "If this computer needs a proxy, set HTTPS_PROXY; for a mirror, npm_config_better_sqlite3_binary_host. An .npmrc is not read for this file.";

function loads() {
  try {
    const Database = fromRunState("better-sqlite3");
    new Database(":memory:").close();
    return true;
  } catch {
    return false;
  }
}

if (process.argv[2] === "--probe") process.exit(loads() ? 0 : 1);
if (process.argv[2] === "--fetch") {
  try {
    await fetchChecked(process.argv[3], process.argv[4], Number(process.argv[5]));
    process.exit(0);
  } catch (e) {
    console.error(`[ensure-native] ${e.message}`);
    process.exit(e.exit ?? 1);
  }
}

/** The program file for this system and this Node into the empty folder `into`, in at most `ms`. Throws when what was fetched isn't the known one. */
async function fetchChecked(pkgDir, into, ms) {
  const fromPkg = createRequire(path.join(pkgDir, "package.json"));
  const part = (name) => createRequire(fromPkg.resolve("prebuild-install/bin.js"))(`./${name}`);
  const pkg = fromPkg("./package.json");
  const util = part("util");
  const opts = { ...part("rc")(pkg), pkg, abi: process.versions.modules, path: path.join(into, "unchecked"), nolocal: true };
  const url = util.getDownloadUrl(opts);
  const name = path.posix.basename(new URL(url).pathname);
  const sum = Object.hasOwn(NATIVE_SUMS, name) ? NATIVE_SUMS[name] : null;
  if (!sum) throw new Error(`there is no checked file for Node ${process.versions.node} on this system (${name}). Dodd knows files for Node 24 to 26; where there is none, build it from source.`);
  http.globalAgent.options.timeout = https.globalAgent.options.timeout = CONNECT_MS;
  let status; // the server's answer, which prebuild-install only logs
  const log = { ...util.noopLogger, http: (code) => { if (typeof code === "number") status = code; } };
  // Another runtime than "node", or prebuild-install loads the file as soon as it is unpacked.
  const failure = await new Promise((done) => {
    // prebuild-install waits without end for a proxy that never answers, and for a file that only trickles in.
    const late = setTimeout(() => done(new Error(`no complete file after ${Math.round(ms / 1000)} seconds`)), ms);
    part("download")(url, { ...opts, log, runtime: "not loaded here" }, (e) => { clearTimeout(late); done(e ?? null); });
  });
  // Compared also when it did not unpack: a damaged file would stay in the cache, and every later run would take it again.
  const kept = util.cachedPrebuild(url);
  // prebuild-install has unpacked it already, unchecked, and the cache can change meanwhile. So the bytes that
  // are compared here are also the ones that are unpacked, and nothing of "unchecked" is used.
  let bytes = null;
  let known = false;
  try {
    if (fs.existsSync(kept)) bytes = fs.readFileSync(kept);
    known = bytes !== null && createHash("sha256").update(bytes).digest("hex") === sum;
    if (bytes && !known) fs.rmSync(kept, { force: true });
  } catch (e) {
    throw new Error(`${name} in the npm cache ${bytes ? "is not the file that this version of Dodd knows (SHA-256), and it can't be deleted" : "can't be read"}: ${e.message}. It was not used. Delete ${kept} and run this again.`);
  }
  if (bytes && !known) {
    throw new Error(`${name} is not the file that this version of Dodd knows (SHA-256). It was not used, and it is deleted from the npm cache. Run this again; if it comes again, a proxy, a mirror or the maker's release has another file.`);
  }
  // With the known bytes at hand it doesn't matter whether prebuild-install could unpack them.
  if (failure && !bytes) {
    // A try that ran out of time has left its part of the file.
    try {
      for (const f of fs.readdirSync(path.dirname(kept))) {
        if (f.startsWith(`${path.basename(kept)}.${process.pid}-`)) fs.rmSync(path.join(path.dirname(kept), f), { force: true });
      }
    } catch { /* no cache folder, so nothing is left */ }
    // "Not allowed" stays so. A file with a name from NATIVE_SUMS exists: a release can answer 404 for a moment all the same.
    const final = status >= 300 && status < 500 && ![404, 408, 429].includes(status);
    const why = status && status !== 200 ? `the server answered ${status}` : failure.message === "aborted" ? "the download stopped before its end" : failure.message;
    throw Object.assign(new Error(`${name} could not be fetched: ${why}.${final ? ` ${ADVICE}` : ""}`), { exit: final ? 1 : status === 404 ? MISSING : AGAIN });
  }
  if (!bytes) throw new Error(`${name} could not be compared: it is not at ${kept}. It was not used.`);
  const file = readTar(gunzipSync(bytes)).find((e) => e.type === "file" && e.path === `build/Release/${BINARY}`);
  if (!file) throw new Error(`${name} has no ${BINARY}.`);
  fs.rmSync(opts.path, { recursive: true, force: true }); // makes room for the checked one
  try {
    fs.writeFileSync(path.join(into, BINARY), file.data, { mode: 0o755 });
  } catch (e) {
    throw new Error(`${BINARY} could not be unpacked into the folder for temporary files: ${e.message}. Make room in ${os.tmpdir()}, or name another folder in ${process.platform === "win32" ? "TEMP and TMP" : "TMPDIR"}.`);
  }
}

function probe() {
  // Trying to load an addon from a different Node ABI can hold the DLL open
  // on Windows. Let that process exit before replacing the binary.
  // "It doesn't load yet" is an answer and no failed program: with an environment made here nothing is said about it.
  return spawnSync(process.execPath, [script, "--probe"], {
    env: envFor({ program: "dodd" }).env,
    stdio: "ignore",
    windowsHide: true,
  }).status === 0;
}

if (probe()) process.exit(0);

// In an installed release the new binary goes into the install receipt, also when this is run by hand:
// doctor takes a replaced binary only with its recorded digest.
process.exit(ensureNativeRecorded(root, repair).status);

function repair() {
  let pkgDir;
  try {
    pkgDir = path.dirname(fromRunState.resolve("better-sqlite3/package.json"));
  } catch {
    console.error("[ensure-native] better-sqlite3 is not installed; run pnpm install first.");
    return 1;
  }

  let into;
  try {
    into = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-native-"));
  } catch (e) {
    console.error(`[ensure-native] the folder for temporary files can't be used: ${os.tmpdir()} (${e.code}). Nothing was changed. Create it, or name another one in ${process.platform === "win32" ? "TEMP and TMP" : "TMPDIR"}.`);
    return 1;
  }
  console.log("[ensure-native] Fetching the SQLite file for this Node version (two minutes at most).");
  const started = Date.now();
  let last = false; // the next try is the last one: this one got a 404
  for (let tries = 1; ; tries++) {
    try {
      const left = ALL_TRIES_MS - (Date.now() - started);
      // A try ends by itself, but not while a name lookup hangs: then it is ended here.
      // What prebuild-install uses calls old Node functions; the warnings about it help nobody here.
      execFileSync(process.execPath, ["--no-deprecation", script, "--fetch", pkgDir, into, String(left)], { cwd: pkgDir, stdio: "inherit", env: childEnv, timeout: left + END_MS, killSignal: "SIGKILL" });
      break;
    } catch (e) {
      const pause = PAUSES_MS[tries - 1];
      const used = Date.now() - started;
      const passing = e.status === AGAIN || e.status === MISSING || e.code === "ETIMEDOUT";
      if (passing && !last && pause && used + pause < ALL_TRIES_MS) {
        last = e.status === MISSING;
        console.log(`[ensure-native] trying ${last ? "once more" : "again"} in ${pause / 1000} s${last ? "" : ` (try ${tries + 1} of ${PAUSES_MS.length + 1})`}.`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
        continue;
      }
      if (passing) console.error(`[ensure-native] gave up after ${tries === 1 ? "1 try" : `${tries} tries`} and ${Math.round(used / 1000)} s${used + (pause ?? 0) >= ALL_TRIES_MS ? ` (the limit is ${ALL_TRIES_MS / 1000} s)` : ""}. Try again later or on a faster connection. ${ADVICE}`);
      fs.rmSync(into, { recursive: true, force: true });
      return failed();
    }
  }
  // pnpm hard-links the binary into every checkout; detach this one first so the
  // copy is a new file instead of replacing the store copy for all of them.
  const release = path.join(pkgDir, "build", "Release");
  const detached = detachSharedFiles(release);
  if (detached.moved.length) {
    console.log(`[ensure-native] detached ${detached.moved.length} file(s) shared with other checkouts.`);
  }
  for (const f of detached.failed) {
    console.error(`[ensure-native] could not detach ${f.file} (${f.error}); the repair may fail or affect other checkouts.`);
  }
  try {
    fs.mkdirSync(release, { recursive: true });
    fs.copyFileSync(path.join(into, BINARY), path.join(release, BINARY));
  } catch (e) {
    console.error(`[ensure-native] ${BINARY} could not be put into ${release}: ${e.message}`);
  }
  fs.rmSync(into, { recursive: true, force: true });

  if (probe()) {
    detached.done();
    console.log("[ensure-native] better-sqlite3 is ready.");
    return 0;
  }
  detached.restore();
  return failed();

  function failed() {
    console.error(
      "[ensure-native] better-sqlite3 still does not load. You can build it from source in\n" +
        `  ${pkgDir}\n` +
        "with `npx node-gyp rebuild --release` (needs the C++ build tools).",
    );
    return 1;
  }
}
