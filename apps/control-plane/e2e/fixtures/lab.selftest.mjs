// @selftest slow
// The test workspace without a browser: the list of states is whole, its files are the same on every run, and its clock stands still.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { holding, isAt, NOW, writeState } from "../lab/open.mjs";
import { COMMON, find, LAB, pagesIn } from "../lab/rows.mjs";
import { writeVersions } from "./versions.mjs";

// ---- the list -------------------------------------------------------------------------------------------
const number = (n) => String(n).padStart(2, "0");
assert.deepEqual(LAB.map((r) => r.row), [...Array.from({ length: 31 }, (_, i) => `P${number(i + 1)}`), ...Array.from({ length: 14 }, (_, i) => `S${number(i + 1)}`)], "every row of the acceptance list");
for (const { row, page, states } of LAB) {
  if (row.startsWith("P")) for (const name of COMMON) assert.ok(states[name], `${row} says something about ${name}`);
  for (const [name, { ready, spec, why }] of Object.entries(states)) {
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/, `${row} ${name}: a name is also the name of a file`);
    if (!ready) assert.match(why, /^(waits for |not on this page: |the same as )./, `${row} ${name} says what it waits for`);
    else assert.ok([spec.expect].flat().length && spec.expect && (spec.url ?? page.url), `${row} ${name} says what the page has to show`);
  }
}
assert.deepEqual(find(["P16", "loading"]).map((r) => [r.row, r.names]), [["P16", ["loading"]]]);
assert.throws(() => find(["P16", "nonsense"]), /P16 has no state called "nonsense"\. It has: default, /);
assert.throws(() => find(["P99"]), /no row called "P99"/);

// A part that only a phone has, or only a wide window, is asked for nowhere else; a state can say it for itself.
assert.deepEqual([{}, { only: "phone" }, { only: "wide" }].map((page) => [390, 760, 800, 1920].filter((width) => isAt(page, {}, width))), [[390, 760, 800, 1920], [390, 760], [800, 1920]]);
assert.ok(isAt({ only: "phone" }, { only: "wide" }, 1920));
for (const { row, page, states } of LAB) for (const [name, { spec }] of Object.entries(states)) if (spec) assert.ok([undefined, "phone", "wide"].includes(spec.only ?? page.only), `${row} ${name}: only what?`);

// ---- the files ------------------------------------------------------------------------------------------
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-lab-selftest-")));
try {
  // A page is found by its file alone, and what would be lost without a word stops the run.
  const finding = (name, files) => {
    const folder = path.join(tmp, name);
    fs.mkdirSync(folder);
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, file), text);
    return pagesIn(folder, ["P01", "P02", "S01"]);
  };
  const one = 'export const P01 = { url: "/one" };';
  assert.deepEqual(await finding("found", { "b.mjs": one, "a.mjs": 'const at = "/two";\nexport const P02 = { url: at }, S01 = { url: "/s" };', ".DS_Store": "", "desktop.ini": "" }), { P01: { url: "/one" }, P02: { url: "/two" }, S01: { url: "/s" } });
  await assert.rejects(finding("twice", { "a.mjs": one, "b.mjs": one }), /a\.mjs and b\.mjs both have the row P01/);
  await assert.rejects(finding("no-row", { "a.mjs": `${one}\nexport const P99 = {};` }), /a\.mjs exports "P99", which is no row of the acceptance list/);
  await assert.rejects(finding("nothing", { "a.mjs": "const P01 = {};" }), /a\.mjs exports no row/);
  await assert.rejects(finding("other-file", { "a.mjs": one, "b.js": one }), /b\.js is no \.mjs file/);

  // Started from a git hook, where the environment leads to the repository of the hook, the made-up packs still are repositories of their own.
  const hook = { GIT_DIR: path.join(tmp, "hook", ".git"), GIT_WORK_TREE: path.join(tmp, "hook"), GIT_INDEX_FILE: path.join(tmp, "hook", "index") };
  fs.mkdirSync(hook.GIT_WORK_TREE);
  Object.assign(process.env, hook);
  try {
    const ws = path.join(tmp, "packs-of-their-own");
    writeVersions(ws);
    for (const { name } of fs.readdirSync(path.join(ws, "packs"), { withFileTypes: true }).filter((d) => d.isDirectory())) assert.ok(fs.existsSync(path.join(ws, "packs", name, ".git", "HEAD")), `${name} is a repository of its own`);
    assert.deepEqual(fs.readdirSync(hook.GIT_WORK_TREE), [], "nothing is written into the repository of the hook");
  } finally { for (const name of Object.keys(hook)) delete process.env[name]; }

  const print = (page, spec) => {
    const root = path.join(tmp, "same"); // some files hold their own place
    writeState(page, spec, root);
    const hash = createHash("sha256");
    // git's index holds the numbers that the disk gave the files.
    const files = fs.readdirSync(root, { withFileTypes: true, recursive: true }).filter((f) => f.isDirectory() || (f.isFile() && !(f.name === "index" && f.parentPath.endsWith(".git")))).map((f) => path.join(f.parentPath, f.name)).sort();
    for (const file of files) {
      const stat = fs.statSync(file), { mtimeMs, mode } = stat;
      // A folder counts with its rights: an empty one that nobody may open is all that "pack-unreadable" adds. Its time is that of the run.
      if (stat.isDirectory()) { hash.update(`${path.relative(root, file)}\0${mode}\0`); continue; }
      assert.ok(mtimeMs <= NOW, `${path.relative(root, file)} is not from after the time in the workspace`);
      hash.update(`${path.relative(root, file)}\0${Math.round(mtimeMs)}\0`).update(fs.readFileSync(file));
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return hash.digest("hex");
  };
  for (const { row, page, states } of LAB.filter((r) => r.page)) {
    const usual = print(page, states.default.spec);
    assert.equal(print(page, states.default.spec), usual, `${row}: the same files on every run`);
    for (const [name, { spec }] of Object.entries(states)) if (name !== "default" && (spec?.change || spec?.write)) assert.notEqual(print(page, spec), usual, `${row} ${name} changes something`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

// ---- the one that stands before a dashboard --------------------------------------------------------------
{
  const got = { here: [], elsewhere: [] };
  const servers = Object.fromEntries(Object.entries(got).map(([name, urls]) => [name, http.createServer((q, r) => { urls.push(q.url); r.end(name); })]));
  for (const server of Object.values(servers)) await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const portOf = (server) => server.address().port;
  const proxy = await holding(`http://127.0.0.1:${portOf(servers.here)}`, "words", false);
  try {
    const ask = (url) => new Promise((done, failed) => http.request(proxy.base, { path: url }, (r) => { r.setEncoding("utf8"); let text = ""; r.on("data", (t) => { text += t; }).on("end", () => done(text)); }).on("error", failed).end());
    // The second one, written behind the dashboard's address, makes that a user's name and names another host.
    for (const url of ["/a%20b?c=d%2Fe&f", `*@127.0.0.1:${portOf(servers.elsewhere)}/x`]) assert.equal(await ask(url), "here", url);
    assert.deepEqual(got, { here: ["/a%20b?c=d%2Fe&f", `*@127.0.0.1:${portOf(servers.elsewhere)}/x`], elsewhere: [] }, "every request goes to the dashboard, with its address as it came");
  } finally {
    proxy.stop();
    for (const server of Object.values(servers)) { server.closeAllConnections(); server.close(); }
  }
}

// ---- the computer ----------------------------------------------------------------------------------------
const computer = path.join(import.meta.dirname, "..", "lab", "computer.cjs");
const say = (code, env) => spawnSync(process.execPath, ["--require", computer, "-p", code], { encoding: "utf8", env: { ...process.env, ...env } }).stdout.trim();
const at = { DODD_LAB_NOW: new Date(NOW).toISOString() };
assert.equal(say("[Date.now(), +new Date(), new Date(5).getTime(), new Date() instanceof Date, Date.UTC(1970, 0, 2), Date().slice(11, 15)].join()", at), `${NOW},${NOW},5,true,86400000,2026`);
assert.equal(say("require('node:os').userInfo().username", at), "Avery Lane", "no name of a real user gets into a picture");
assert.notEqual(say("Date.now()", { DODD_LAB_NOW: "" }), String(NOW), "nothing happens without the variable");
console.log("lab selftest: ok");
