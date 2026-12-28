// ensure-native must not write through pnpm's hard links: a repair in one
// checkout may not change the binary the store and other checkouts share.
//   node ops/scripts/ensure-native.selftest.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { detachSharedFiles } from "./lib/native-binary.mjs";
import { sha256File } from "./lib/release-artifact.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-native-"));
let passed = 0;
const check = (name, run) => {
  run();
  passed++;
  console.log(`ok ${passed}: ${name}`);
};

function fixture(tag) {
  const store = path.join(root, tag, "store", "better_sqlite3.node");
  const release = path.join(root, tag, "checkout", "build", "Release");
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.mkdirSync(release, { recursive: true });
  fs.writeFileSync(store, "abi-A");
  const local = path.join(release, "better_sqlite3.node");
  fs.linkSync(store, local);
  return { store, release, local };
}

try {
  check("the fixture really shares one file (writing through the link changes the store)", () => {
    const { store, local } = fixture("control");
    assert.equal(fs.statSync(local).nlink, 2);
    fs.writeFileSync(local, "abi-B");
    assert.equal(fs.readFileSync(store, "utf8"), "abi-B");
  });

  check("a repair after detaching leaves the store copy unchanged", () => {
    const { store, release, local } = fixture("repair");
    const d = detachSharedFiles(release);
    assert.equal(d.moved.length, 1);
    assert.deepEqual(d.failed, []);
    assert.equal(fs.existsSync(local), false);
    fs.writeFileSync(local, "abi-B"); // what prebuild-install's extraction does
    d.done();
    assert.equal(fs.readFileSync(store, "utf8"), "abi-A");
    assert.equal(fs.readFileSync(local, "utf8"), "abi-B");
    assert.equal(fs.statSync(local).nlink, 1);
    assert.equal(fs.statSync(store).nlink, 1);
    assert.deepEqual(fs.readdirSync(release), ["better_sqlite3.node"]);
  });

  check("a failed repair puts the shared link back", () => {
    const { store, release, local } = fixture("failed");
    const d = detachSharedFiles(release);
    d.restore();
    assert.equal(fs.readFileSync(local, "utf8"), "abi-A");
    assert.equal(fs.statSync(store).nlink, 2);
    assert.deepEqual(fs.readdirSync(release), ["better_sqlite3.node"]);
  });

  check("a file with one link is left in place", () => {
    const release = path.join(root, "single", "build", "Release");
    fs.mkdirSync(release, { recursive: true });
    fs.writeFileSync(path.join(release, "better_sqlite3.node"), "own");
    const d = detachSharedFiles(release);
    assert.equal(d.moved.length, 0);
    assert.equal(fs.readFileSync(path.join(release, "better_sqlite3.node"), "utf8"), "own");
  });

  check("leftover aside copies from an earlier run are swept", () => {
    const { release } = fixture("sweep");
    const stale = path.join(release, "better_sqlite3.node.shared-1-1");
    fs.writeFileSync(stale, "old");
    detachSharedFiles(release).restore();
    assert.equal(fs.existsSync(stale), false);
  });

  check("run by hand in an installed release, a second repair is recorded in the receipt too", () => {
    const core = path.join(root, "installed");
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(core, rel)), { recursive: true }); fs.writeFileSync(path.join(core, rel), text); };
    const native = "node_modules/better-sqlite3/build/Release/better_sqlite3.node";
    const source = fileURLToPath(new URL("../..", import.meta.url));
    for (const rel of ["ops/scripts/ensure-native.mjs", "ops/scripts/lib/native-binary.mjs", "ops/scripts/lib/native-repair.mjs", "ops/scripts/lib/release-artifact.mjs", ...["child-process", "child-needs", "module-roots"].map((f) => `packages/core-lib/src/${f}.mjs`)]) put(rel, fs.readFileSync(path.join(source, rel)));
    put("packages/run-state/package.json", "{}");
    put("node_modules/better-sqlite3/package.json", '{"main":"index.js"}');
    put("node_modules/better-sqlite3/index.js", 'if (require("fs").readFileSync(__dirname + "/build/Release/better_sqlite3.node", "utf8") !== "new") throw new Error("ABI"); module.exports = class { close() {} };');
    put("node_modules/prebuild-install/bin.js", 'require("fs").writeFileSync("build/Release/better_sqlite3.node", "new");');
    put(native, "first repair");
    put(".dodd-release-receipt.json", JSON.stringify({ repaired: { [native]: sha256File(path.join(core, native)) } }));
    assert.equal(spawnSync(process.execPath, [path.join(core, "ops/scripts/ensure-native.mjs")]).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(core, ".dodd-release-receipt.json"), "utf8")).repaired[native], sha256File(path.join(core, native)));
  });

  check("a missing build directory is not an error", () => {
    const d = detachSharedFiles(path.join(root, "absent", "build", "Release"));
    assert.equal(d.moved.length, 0);
    d.restore();
  });

  console.log(`ensure-native selftest: ${passed} passed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
