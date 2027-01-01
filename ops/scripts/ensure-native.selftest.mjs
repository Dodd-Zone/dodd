// ensure-native must not write through pnpm's hard links: a repair in one
// checkout may not change the binary the store and other checkouts share.
// And it takes only a file that lib/native-sums.mjs names: the real prebuild-install, with a server here as the maker's.
//   node ops/scripts/ensure-native.selftest.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { detachSharedFiles } from "./lib/native-binary.mjs";
import { NATIVE_SUMS } from "./lib/native-sums.mjs";
import { PLATFORMS, describeFile, sha256File, scanTree, writeTarGz } from "./lib/release-artifact.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-native-"));
let passed = 0;
let maker;
const check = async (name, run) => {
  await run();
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
  await check("the fixture really shares one file (writing through the link changes the store)", () => {
    const { store, local } = fixture("control");
    assert.equal(fs.statSync(local).nlink, 2);
    fs.writeFileSync(local, "abi-B");
    assert.equal(fs.readFileSync(store, "utf8"), "abi-B");
  });

  await check("a repair after detaching leaves the store copy unchanged", () => {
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

  await check("a failed repair puts the shared link back", () => {
    const { store, release, local } = fixture("failed");
    const d = detachSharedFiles(release);
    d.restore();
    assert.equal(fs.readFileSync(local, "utf8"), "abi-A");
    assert.equal(fs.statSync(store).nlink, 2);
    assert.deepEqual(fs.readdirSync(release), ["better_sqlite3.node"]);
  });

  await check("a file with one link is left in place", () => {
    const release = path.join(root, "single", "build", "Release");
    fs.mkdirSync(release, { recursive: true });
    fs.writeFileSync(path.join(release, "better_sqlite3.node"), "own");
    const d = detachSharedFiles(release);
    assert.equal(d.moved.length, 0);
    assert.equal(fs.readFileSync(path.join(release, "better_sqlite3.node"), "utf8"), "own");
  });

  await check("leftover aside copies from an earlier run are swept", () => {
    const { release } = fixture("sweep");
    const stale = path.join(release, "better_sqlite3.node.shared-1-1");
    fs.writeFileSync(stale, "old");
    detachSharedFiles(release).restore();
    assert.equal(fs.existsSync(stale), false);
  });

  // An installed core whose better-sqlite3 loads only the words "new", with its receipt and the maker's file on a server here.
  const native = "node_modules/better-sqlite3/build/Release/better_sqlite3.node";
  const source = fileURLToPath(new URL("../..", import.meta.url));
  const real = path.dirname(createRequire(fs.realpathSync(path.join(source, "packages/run-state/node_modules/better-sqlite3/package.json"))).resolve("prebuild-install/bin.js"));
  const abi = process.versions.modules;
  const asked = [];
  let served;
  // What the server does instead of sending the file, one entry for each question, and "" afterwards.
  let faults = [];
  // "/" is another program on this computer that looks at each new local server, not the fetch.
  maker = http.createServer((req, res) => {
    const fault = req.url === "/" ? "" : faults.shift() ?? "";
    if (req.url !== "/") asked.push(req.url);
    if (typeof fault === "number") return res.writeHead(fault).end();
    if (!fault) return res.writeHead(served ? 200 : 404).end(served);
    res.writeHead(200, { "content-length": served.length });
    res.write(served.subarray(0, served.length >> 1), () => { if (fault === "break") setTimeout(() => res.destroy(), 100); });
  });
  maker.listen(0, "127.0.0.1");
  await once(maker, "listening");
  async function installed(tag, { words = "new", known = true } = {}) {
    const core = path.join(root, tag);
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(core, rel)), { recursive: true }); fs.writeFileSync(path.join(core, rel), text); };
    for (const rel of ["ops/scripts/ensure-native.mjs", "ops/scripts/lib/native-binary.mjs", "ops/scripts/lib/native-repair.mjs", "ops/scripts/lib/release-artifact.mjs", ...["child-process", "child-needs", "module-roots", "program-paths"].map((f) => `packages/core-lib/src/${f}.mjs`)]) put(rel, fs.readFileSync(path.join(source, rel)));
    put("packages/run-state/package.json", "{}");
    put("node_modules/better-sqlite3/package.json", '{"name":"better-sqlite3","version":"9.9.9","main":"index.js"}');
    // It also notes each load, so that a test can see that a refused file was never one of them.
    put("node_modules/better-sqlite3/index.js", 'const fs = require("fs"); const is = fs.readFileSync(__dirname + "/build/Release/better_sqlite3.node", "utf8"); fs.appendFileSync(__dirname + "/loads.txt", is + "\\n"); if (is !== "new") throw new Error("ABI"); module.exports = class { close() {} };');
    fs.symlinkSync(real, path.join(core, "node_modules/prebuild-install"), "junction");
    put(native, "first repair");
    put(".dodd-release-receipt.json", JSON.stringify({ repaired: { [native]: sha256File(path.join(core, native)) } }));
    put("made/build/Release/better_sqlite3.node", words);
    const tar = path.join(core, "made.tar.gz");
    await writeTarGz(path.join(core, "made"), scanTree(path.join(core, "made")).files.map((e) => describeFile(e)), tar, { mtime: 0 });
    served = fs.readFileSync(tar);
    const libc = process.platform === "linux" && !process.report.getReport().header.glibcVersionRuntime ? "musl" : "";
    const file = `better-sqlite3-v9.9.9-node-v${abi}-${process.platform}${libc}-${process.arch}.tar.gz`;
    put("ops/scripts/lib/native-sums.mjs", `export const NATIVE_SUMS = ${JSON.stringify({ [known ? file : "another.tar.gz"]: sha256File(tar) })};`);
    asked.length = 0;
    faults = [];
    const run = async (more = {}) => {
      const child = spawn(process.execPath, [path.join(core, "ops/scripts/ensure-native.mjs")], { windowsHide: true, env: { ...process.env, npm_config_cache: path.join(core, "cache"), npm_config_better_sqlite3_binary_host: `http://127.0.0.1:${maker.address().port}`, ...more } });
      let said = "";
      for (const out of [child.stdout, child.stderr]) out.on("data", (d) => { said += d; });
      const [status] = await once(child, "close");
      return { status, said };
    };
    return { core, run, file, now: () => fs.readFileSync(path.join(core, native), "utf8"), loads: () => fs.readFileSync(path.join(core, "node_modules/better-sqlite3/loads.txt"), "utf8"), receipt: () => JSON.parse(fs.readFileSync(path.join(core, ".dodd-release-receipt.json"), "utf8")).repaired[native] };
  }

  await check("the known file is fetched and put in, and a second repair by hand is recorded in the receipt too", async () => {
    const it = await installed("installed");
    const { status, said } = await it.run({ STRAY_API_TOKEN: "made-up" });
    assert.equal(status, 0, said);
    assert.doesNotMatch(said, /failed/, "a good repair speaks of no failure");
    assert.deepEqual([it.now(), asked], ["new", [`/v9.9.9/${it.file}`]]);
    assert.equal(it.receipt(), sha256File(path.join(it.core, native)));
  });

  await check("a file with another sum is refused, is never loaded and isn't kept for the next run", async () => {
    const it = await installed("exchanged");
    const good = served;
    await installed("exchanged-by", { words: "new, and more" });
    const bad = served;
    served = bad;
    const { status, said } = await it.run();
    assert.equal(status, 1);
    assert.match(said, /is not the file that this version of Dodd knows/);
    assert.equal(it.now(), "first repair");
    assert.doesNotMatch(it.loads(), /and more/);
    served = good;
    assert.equal((await it.run()).status, 0);
    assert.equal(it.now(), "new");
  });

  await check("a file exchanged in the cache while it is unpacked is never loaded", async () => {
    const it = await installed("swapped");
    const good = path.join(it.core, "made.tar.gz");
    await installed("swapped-by", { words: "new, and more" });
    // The server sends the other file; as soon as prebuild-install has read it from the cache, the known one is in its place.
    const swap = `import fs from "node:fs"; import { Readable } from "node:stream"; const real = fs.createReadStream; fs.createReadStream = (p, ...a) => { if (!String(p).includes("_prebuilds")) return real(p, ...a); const was = fs.readFileSync(p); fs.copyFileSync(${JSON.stringify(good)}, p); return Readable.from([was]); };`;
    const { status, said } = await it.run({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(swap)}` });
    assert.doesNotMatch(it.loads(), /and more/);
    assert.equal(status, 0, said);
    assert.equal(it.now(), "new");
  });

  await check("a damaged file that does not even unpack isn't kept for the next run either", async () => {
    const it = await installed("damaged");
    const good = served;
    served = Buffer.from(good);
    served[served.length >> 1] ^= 1;
    const { status, said } = await it.run();
    assert.equal(status, 1);
    assert.match(said, /is not the file that this version of Dodd knows/);
    assert.equal(it.now(), "first repair");
    served = good;
    const again = await it.run();
    assert.equal(again.status, 0, again.said);
    assert.equal(it.now(), "new");
  });

  await check("a file in the cache that can't be read is named, with what to do", async () => {
    const it = await installed("unreadable");
    assert.equal((await it.run()).status, 0);
    const kept = path.join(it.core, "cache/_prebuilds", fs.readdirSync(path.join(it.core, "cache/_prebuilds"))[0]);
    fs.rmSync(kept);
    fs.mkdirSync(kept); // a folder can't be read as a file on any system
    fs.writeFileSync(path.join(it.core, native), "first repair");
    const { status, said } = await it.run();
    assert.equal(status, 1);
    assert.match(said, /can't be read: .*It was not used\. Delete .*_prebuilds.* and run this again/);
  });

  await check("the known file is put in although prebuild-install could not unpack it, and another one never is", async () => {
    const noRoom = `import fs from "node:fs"; import { Readable } from "node:stream"; const real = fs.createReadStream; fs.createReadStream = (p, ...a) => String(p).includes("_prebuilds") ? new Readable({ read() { this.destroy(new Error("no room")); } }) : real(p, ...a);`;
    const env = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(noRoom)}` };
    const it = await installed("not-unpacked");
    const good = served;
    await installed("not-unpacked-by", { words: "new, and more" });
    const refused = await it.run(env);
    assert.equal(refused.status, 1, refused.said);
    assert.equal(it.now(), "first repair");
    assert.doesNotMatch(it.loads(), /and more/);
    served = good;
    const { status, said } = await it.run(env);
    assert.equal(status, 0, said);
    assert.equal(it.now(), "new");
  });

  await check("a Node without a checked file is told so, and nothing is asked", async () => {
    const it = await installed("unknown", { known: false });
    const { status, said } = await it.run();
    assert.equal(status, 1);
    assert.match(said, /there is no checked file for Node .* Node 24 to 26; where there is none, build it from source\.[^]*You can build it from source in/);
    assert.deepEqual([it.now(), asked], ["first repair", []]);
  });

  await check("a folder for temporary files that doesn't exist is named in a sentence", async () => {
    const it = await installed("no-temp");
    const gone = path.join(it.core, "gone");
    const { status, said } = await it.run({ TEMP: gone, TMP: gone, TMPDIR: gone });
    assert.equal(status, 1);
    assert.match(said, /the folder for temporary files can't be used: .*gone.*Nothing was changed/);
    assert.doesNotMatch(said, /Fetching the SQLite file/, "update.mjs takes that line for the begin of a download");
    assert.doesNotMatch(said, /\n\s+at /);
    assert.deepEqual([it.now(), asked], ["first repair", []]);
  });

  await check("without an answer the old file stays", async () => {
    const it = await installed("away");
    served = null;
    const { status, said } = await it.run();
    assert.equal(status, 1);
    assert.match(said, /could not be fetched: the server answered 404\.[^]* set HTTPS_PROXY/);
    assert.equal(it.now(), "first repair");
  });

  const cached = (it) => {
    const folder = path.join(it.core, "cache/_prebuilds");
    return fs.existsSync(folder) ? fs.readdirSync(folder) : []; // made only when a server sends a file
  };

  await check("a server error and a broken download are tried again, and the third try is the last", async () => {
    const it = await installed("flaky");
    faults = [500, "break"];
    const { status, said } = await it.run();
    assert.equal(status, 0, said);
    assert.match(said, /the server answered 500\.[^]*trying again in 1 s \(try 2 of 3\)[^]*could not be fetched: the download stopped before its end\.[^]*trying again in 3 s \(try 3 of 3\)/);
    assert.deepEqual([it.now(), asked.length, cached(it).length], ["new", 3, 1]);
  });

  await check("after three tries it gives up, says so, and leaves nothing behind", async () => {
    const it = await installed("down");
    faults = [503, 503, 503, 503];
    const { status, said } = await it.run();
    assert.equal(status, 1);
    assert.match(said, /gave up after 3 tries and \d+ s\..* set HTTPS_PROXY/);
    assert.deepEqual([it.now(), asked.length, cached(it)], ["first repair", 3, []]);
  });

  await check("a file that is not there for a moment is asked for once more", async () => {
    const it = await installed("moment");
    faults = [404];
    const { status, said } = await it.run();
    assert.equal(status, 0, said);
    assert.match(said, /the server answered 404\.[^]*trying once more in 1 s\./);
    assert.deepEqual([it.now(), asked.length, cached(it).length], ["new", 2, 1]);
  });

  await check("a file that stays away is asked for twice, and a refusal or another file once", async () => {
    const it = await installed("stays-away");
    faults = [404, 404, 404];
    const gone = await it.run();
    assert.equal(gone.status, 1);
    assert.match(gone.said, /gave up after 2 tries and \d+ s\..* set HTTPS_PROXY/);
    assert.equal(asked.length, 2);
    faults = [404, 500, 500]; // another failure after a 404 doesn't begin a new round
    asked.length = 0;
    assert.equal((await it.run()).status, 1);
    assert.equal(asked.length, 2);
    faults = [403];
    asked.length = 0;
    const no = await it.run();
    assert.equal(no.status, 1);
    assert.match(no.said, /the server answered 403\..* set HTTPS_PROXY/);
    assert.equal(asked.length, 1);
    faults = [];
    served = Buffer.concat([served, Buffer.from("more")]);
    asked.length = 0;
    const other = await it.run();
    assert.equal(other.status, 1);
    assert.match(other.said, /is not the file that this version of Dodd knows/);
    assert.deepEqual([it.now(), asked.length, cached(it)], ["first repair", 1, []]);
  });

  await check("a download that never ends is given up, and its part of the file is deleted", async () => {
    const it = await installed("endless");
    faults = ["hold", "hold", "hold"];
    // The limit of a whole try, the only timer of more than a minute, comes after a second here.
    const soon = `const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, ms > 60000 ? 1000 : ms, ...a);`;
    const { status, said } = await it.run({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(soon)}` });
    assert.equal(status, 1, said);
    assert.match(said, /no complete file after \d+ seconds[^]*gave up after 3 tries/);
    assert.deepEqual([it.now(), asked.length, cached(it)], ["first repair", 3, []]);
  });

  await check("a download that takes the whole time names the limit and the next step", async () => {
    const it = await installed("limit");
    faults = ["hold"];
    // As above, and the time of the whole goes 200 times as fast.
    const soon = `const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, ms > 60000 ? 1000 : ms, ...a); const now = Date.now, began = now(); if (process.argv[2] !== "--fetch") Date.now = () => began + (now() - began) * 200;`;
    const { status, said } = await it.run({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(soon)}` });
    assert.equal(status, 1, said);
    assert.match(said, /gave up after 1 try and \d+ s \(the limit is 120 s\)\. Try again later or on a faster connection\. /);
  });

  await check("a try that can't end by itself is ended", async () => {
    const it = await installed("stuck");
    faults = [500, 500, 500];
    // A name lookup that hangs holds process.exit() back. The time after which a try is ended is short here.
    const stuck = `import cp from "node:child_process"; import { syncBuiltinESMExports } from "node:module"; const exit = process.exit; if (process.argv[2] === "--fetch") process.exit = (code) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000); exit.call(process, code); }; const real = cp.execFileSync; cp.execFileSync = (f, a, o) => real(f, a, { ...o, timeout: o.timeout && 3000 }); syncBuiltinESMExports();`;
    const began = Date.now();
    const { status, said } = await it.run({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(stuck)}` });
    assert.equal(status, 1, said);
    assert.match(said, /gave up after 3 tries/);
    assert.ok(Date.now() - began < 28000, said);
    assert.equal(it.now(), "first repair");
  });

  await check("the sums are those of the version in pnpm-lock.yaml, for Node 24 and 26 on each system", () => {
    const version = /^ {2}better-sqlite3@(\S+):$/m.exec(fs.readFileSync(path.join(source, "pnpm-lock.yaml"), "utf8"))[1];
    for (const system of [...PLATFORMS, "win32-arm64", "linux-arm64", "linuxmusl-x64"]) for (const node of [137, 147]) assert.match(NATIVE_SUMS[`better-sqlite3-v${version}-node-v${node}-${system}.tar.gz`] ?? "", /^[0-9a-f]{64}$/, `lib/native-sums.mjs: ${version}, ABI ${node}, ${system}`);
    const { onlyBuiltDependencies, ignoredBuiltDependencies } = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8")).pnpm;
    assert.ok(ignoredBuiltDependencies.includes("better-sqlite3"), "pnpm would ask to allow its install script");
    // Written out, or a list of the user's own (~/.npmrc) and pnpm 9 let its install script fetch the file unchecked.
    assert.deepEqual(onlyBuiltDependencies, []);
    assert.match(fs.readFileSync(path.join(source, "pnpm-workspace.yaml"), "utf8"), /^dangerouslyAllowAllBuilds: false$/m);
  });

  await check("a missing build directory is not an error", () => {
    const d = detachSharedFiles(path.join(root, "absent", "build", "Release"));
    assert.equal(d.moved.length, 0);
    d.restore();
  });

  console.log(`ensure-native selftest: ${passed} passed`);
} finally {
  maker?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
