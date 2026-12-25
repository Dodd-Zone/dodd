#!/usr/bin/env node
// Make sure better-sqlite3 (run-state's SQLite) has its native binary.
//
// pnpm runs the package's install script (prebuild-install, which downloads a
// prebuilt binary) only when install scripts are allowed. With
// `ignore-scripts=true` in an .npmrc, common on managed machines, the package
// installs without its binary and every job, the scheduler and the System page fail
// with "Could not locate the bindings file". `pnpm rebuild` does not help
// there either. This runs the same prebuild-install directly.
//
//   node ops/scripts/ensure-native.mjs     (start.bat runs it after pnpm install)
//
// Exit 0 when the module loads (already, or after installing), 1 otherwise.

import { createRequire } from "node:module";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withoutMcpBridgeCredentials } from "../../packages/core-lib/src/mcp-bridge-env.mjs";
import { detachSharedFiles } from "./lib/native-binary.mjs";
import { ensureNativeRecorded } from "./lib/native-repair.mjs";

const script = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(script), "..", "..");
const fromRunState = createRequire(path.join(root, "packages", "run-state", "package.json"));
const childEnv = withoutMcpBridgeCredentials(process.env);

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

function probe() {
  // Trying to load an addon from a different Node ABI can hold the DLL open
  // on Windows. Let that process exit before replacing the binary.
  return spawnSync(process.execPath, [script, "--probe"], {
    env: childEnv,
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
  // pnpm hard-links the binary into every checkout; detach this one first so the
  // download writes a new file instead of replacing the store copy for all of them.
  const detached = detachSharedFiles(path.join(pkgDir, "build", "Release"));
  if (detached.moved.length) {
    console.log(`[ensure-native] detached ${detached.moved.length} file(s) shared with other checkouts.`);
  }
  for (const f of detached.failed) {
    console.error(`[ensure-native] could not detach ${f.file} (${f.error}); the repair may fail or affect other checkouts.`);
  }
  try {
    const bin = createRequire(path.join(pkgDir, "package.json")).resolve("prebuild-install/bin.js");
    execFileSync(process.execPath, [bin], { cwd: pkgDir, stdio: "inherit", env: childEnv });
  } catch (e) {
    console.error(`[ensure-native] prebuild-install failed: ${e.message}`);
  }

  if (probe()) {
    detached.done();
    console.log("[ensure-native] better-sqlite3 is ready.");
    return 0;
  }
  detached.restore();
  console.error(
    "[ensure-native] better-sqlite3 still does not load. Build it from source in\n" +
      `  ${pkgDir}\n` +
      "with `npx node-gyp rebuild --release` (needs the C++ build tools), or allow install scripts and run pnpm install again.",
  );
  return 1;
}
