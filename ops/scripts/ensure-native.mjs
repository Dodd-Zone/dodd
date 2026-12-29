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
    await fetchChecked(process.argv[3], process.argv[4]);
    process.exit(0);
  } catch (e) {
    console.error(`[ensure-native] ${e.message}`);
    process.exit(1);
  }
}

/** The program file for this system and this Node into the empty folder `into`. Throws when what was fetched isn't the known one. */
async function fetchChecked(pkgDir, into) {
  const fromPkg = createRequire(path.join(pkgDir, "package.json"));
  const part = (name) => createRequire(fromPkg.resolve("prebuild-install/bin.js"))(`./${name}`);
  const pkg = fromPkg("./package.json");
  const util = part("util");
  const opts = { ...part("rc")(pkg), pkg, abi: process.versions.modules, path: path.join(into, "unchecked"), nolocal: true };
  const url = util.getDownloadUrl(opts);
  const name = path.posix.basename(new URL(url).pathname);
  const sum = Object.hasOwn(NATIVE_SUMS, name) ? NATIVE_SUMS[name] : null;
  if (!sum) throw new Error(`there is no checked file for Node ${process.versions.node} on this system (${name}). Dodd knows files for Node 24 to 26; where there is none, build it from source.`);
  // Another runtime than "node", or prebuild-install loads the file as soon as it is unpacked.
  const failure = await new Promise((done) => part("download")(url, { ...opts, runtime: "not loaded here" }, (e) => done(e ?? null)));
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
  if (failure && !bytes) throw new Error(`${name} could not be fetched: ${failure.message}. If this computer needs a proxy, set HTTPS_PROXY; for a mirror, npm_config_better_sqlite3_binary_host. An .npmrc is not read for this file.`);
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

  console.log("[ensure-native] better-sqlite3 cannot load on this Node runtime; fetching its prebuilt binary.");
  let into;
  try {
    into = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-native-"));
  } catch (e) {
    console.error(`[ensure-native] the folder for temporary files can't be used: ${os.tmpdir()} (${e.code}). Nothing was changed. Create it, or name another one in ${process.platform === "win32" ? "TEMP and TMP" : "TMPDIR"}.`);
    return 1;
  }
  try {
    execFileSync(process.execPath, [script, "--fetch", pkgDir, into], { cwd: pkgDir, stdio: "inherit", env: childEnv });
  } catch {
    fs.rmSync(into, { recursive: true, force: true });
    return failed();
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
