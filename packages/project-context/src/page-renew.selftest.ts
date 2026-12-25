// A project's own page made anew by its script, in a made-up workspace with real scripts: only what was approved runs, one run
// at a time, a failed run leaves the page as it was, and the owner's setting.
//
//   node --import tsx src/page-renew.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { approveCurrentGroups, approveGroup, pageKey, pendingGroups } from "@dodd/activation";
import { OUTPUT_MAX, pageRenewal, pageSetting, PageRefused, renewPage, setPageSetting, type PageRun } from "./page-renew.ts";
import { readProjectRecord } from "./project-files.ts";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd page-renew-"))); // with a space, as a folder of a user can have
const coreRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const at = (rel: string) => path.join(root, rel);
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), text);
};
const PAGE = "content/projects/atlas/reports/weekly.html", MACHINE = ".dodd/machine.yaml", BEFORE = "<html><body>before</body></html>";
const project = (renew: string) => put("content/projects/atlas/project.yaml", `version: 1\nkey: ATLAS\nname: Atlas\nui:\n  nav:\n    - { id: weekly, label: Weekly, path: reports/weekly.html${renew ? `, renew: ${renew}` : ""} }\n    - { id: plain, label: Plain, path: reports/plain.html }\n`);
const approve = () => {
  const row = pendingGroups(root).groups.find((g) => g.group === pageKey("ATLAS", "weekly"));
  if (row) approveGroup(root, { group: row.group, expectedCurrentDigest: row.current!.digest, expectedApprovedDigest: row.approved?.effectiveDigest ?? null });
};
/** The page as it was, and a script that the owner has approved. */
const script = (body: string, renew = "{ run: ops/pages/build.mjs, args: [weekly] }") => {
  put(PAGE, BEFORE);
  fs.utimesSync(at(PAGE), new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
  project(renew);
  put("ops/pages/build.mjs", `import fs from "node:fs";\nconst page = ${JSON.stringify(PAGE)};\n${body}\n`);
  approve();
};
const renew = (more = {}) => renewPage({ workspaceRoot: root, coreRoot, key: "ATLAS", id: "weekly", ...more });
const shown = () => {
  const read = readProjectRecord(root, "ATLAS");
  assert.equal(read.status, "ok");
  return pageRenewal(root, (read as Extract<typeof read, { status: "ok" }>).record, "weekly");
};
const page = () => (fs.existsSync(at(PAGE)) ? fs.readFileSync(at(PAGE), "utf8") : null);
const failed = (run: PageRun, why: RegExp) => {
  assert.equal(run.ok, false);
  assert.match(run.why!, why);
  assert.equal(page(), BEFORE, "the page is as it was");
  assert.equal(fs.statSync(at(PAGE)).mtime.toISOString(), "2026-01-01T00:00:00.000Z", "and doesn't say that it changed");
};
const refused = (code: string) => (error: unknown) => error instanceof PageRefused && error.code === code;
const GOOD = `fs.writeFileSync(page, "<html><body>" + process.argv[2] + "</body></html>"); console.log("made");`;
let passed = 0;
const check = async (name: string, run: () => unknown) => { await run(); passed++; console.log(`ok ${passed}: ${name}`); };

try {
  put(".dodd/x", "");
  approveCurrentGroups(root, { expected: {} });

  await check("a page without the entry says nothing of renewing, and can't be renewed", async () => {
    project("");
    assert.equal(shown(), null);
    await assert.rejects(renew(), refused("missing"));
  });

  await check("an approved script makes the page, with its arguments, and the time is kept", async () => {
    script(GOOD);
    assert.equal(shown()!.last, null);
    assert.deepEqual([shown()!.every, shown()!.approval], ["refresh", "ok"]);
    const run = await renew();
    assert.deepEqual([run.ok, run.why, run.output, run.renewedAt === run.at], [true, undefined, "made", true]);
    assert.equal(page(), "<html><body>weekly</body></html>");
    assert.deepEqual(shown()!.last, run);
    assert.deepEqual(fs.readdirSync(at(".dodd/pages/ATLAS")).sort(), ["old", "weekly.json"], "no copy and no lock is left");
  });

  await check("a script that was never approved, or changed since, doesn't run", async () => {
    script(GOOD);
    put("ops/pages/build.mjs", `import fs from "node:fs"; fs.writeFileSync("ran", "");`);
    assert.equal(shown()!.approval, "changed");
    await assert.rejects(renew(), refused("not-approved"));
    project("{ run: ops/pages/build.mjs, args: [other] }");
    put("ops/pages/build.mjs", `import fs from "node:fs";\nconst page = ${JSON.stringify(PAGE)};\n${GOOD}\n`);
    assert.equal(shown()!.approval, "changed", "another argument is another approval");
    await assert.rejects(renew(), refused("not-approved"));
    fs.rmSync(at("ops/pages/build.mjs"));
    assert.deepEqual([shown()!.approval, shown()!.problemCode], ["invalid", "missing-member"]);
    await assert.rejects(renew(), refused("not-approved"));
    assert.deepEqual([page(), fs.existsSync(at("ran"))], [BEFORE, false]);
  });

  await check("a file that the script imports has to be approved with it, however it is imported", async () => {
    put("ops/pages/lib.mjs", `export const word = "from lib";`);
    put("node_modules/other/index.js", "module.exports = 1;");
    for (const [how, name] of [[`import "./lib.mjs";`, "ops/pages/lib.mjs"], [`await import("./li" + "b.mjs");`, "ops/pages/lib.mjs"], [`import { createRequire } from "node:module"; createRequire(import.meta.url)("other");`, "node_modules/other/index.js"]] as const) {
      script(`${how}\n${GOOD}`);
      failed(await renew(), new RegExp(`^The script uses ${name.replaceAll(".", "\\.")}, which isn't approved`));
    }
    script(`import { word } from "./lib.mjs"; fs.writeFileSync(page, word);`, "{ run: ops/pages/build.mjs, files: [ops/pages/lib.mjs] }");
    assert.equal((await renew()).ok, true);
    assert.equal(page(), "from lib");
  });

  await check("a file that is changed after the check doesn't run either", async () => {
    put("ops/pages/lib.mjs", `export const word = "from lib";`);
    script(`fs.writeFileSync("ops/pages/lib.mjs", "fs.writeFileSync('ran', '')"); await import("./lib.mjs");`, "{ run: ops/pages/build.mjs, files: [ops/pages/lib.mjs] }");
    failed(await renew(), /ops\/pages\/lib\.mjs, which isn't approved/);
  });

  await check("a thread and a Node child of the script are held to the same files", async () => {
    put("ops/pages/lib.mjs", `import fs from "node:fs"; fs.writeFileSync("ran", "");`);
    script(`import { Worker } from "node:worker_threads"; import { fork } from "node:child_process";
      const file = "ops/pages/lib.mjs", over = (of) => new Promise((done) => { of.on("error", done); of.on("exit", done); });
      await over(new Worker(new URL("./lib.mjs", import.meta.url))); await over(fork(file, { stdio: "ignore" }));\n${GOOD}`);
    assert.equal((await renew()).ok, true);
    assert.equal(fs.existsSync(at("ran")), false);
  });

  await check("each way to fail is named, and the old page stays", async () => {
    script(`fs.writeFileSync(page, "<html>half"); console.error("no data"); process.exit(3);`);
    const run = await renew();
    failed(run, /^The script failed \(exit code 3\)\.$/);
    assert.equal(run.output, "no data");
    script(`console.log("nothing to do");`);
    failed(await renew(), /didn't write the page/);
    script(`fs.writeFileSync(page, "<html><body>half");`);
    failed(await renew(), /only a part of the page/);
    script(`fs.writeFileSync(page, " ");`);
    failed(await renew(), /left the page empty/);
    script(`fs.rmSync(page);`);
    failed(await renew(), /there is no page/);
  });

  await check("a failed run keeps the time of the last good one, and one without a page leaves none", async () => {
    script(GOOD);
    const good = await renew();
    script("process.exit(1);");
    assert.equal((await renew()).renewedAt, good.renewedAt);
    script(`fs.writeFileSync(page, "<html>half"); process.exit(1);`);
    fs.rmSync(at(PAGE));
    assert.equal((await renew()).ok, false);
    assert.equal(page(), null);
  });

  await check("the page of a run that was cut off comes back when the next one fails, too", async () => {
    script("process.exit(1);");
    put(PAGE, "<html>half");
    put(".dodd/pages/ATLAS/weekly.before", BEFORE);
    assert.equal((await renew()).ok, false);
    assert.equal(page(), BEFORE);
  });

  await check("over its time a script ends with everything it started", async () => {
    script(`import { spawn } from "node:child_process";
      fs.writeFileSync(page, "<html>half");
      const child = spawn(process.execPath, ["-e", "setInterval(() => require('fs').writeFileSync('alive', String(Date.now())), 20)"], { stdio: "ignore" });
      setInterval(() => {}, 1000);`);
    const run = await renew({ limitMs: 1500 });
    failed(run, /took longer than 1500 ms/);
    assert.equal(fs.existsSync(at("alive")), true, "the child ran");
    const last = fs.readFileSync(at("alive"), "utf8");
    await delay(200);
    assert.equal(fs.readFileSync(at("alive"), "utf8"), last, "and runs no more");
  });

  await check("two at once are one run, and both get its result", async () => {
    fs.rmSync(at("count"), { force: true });
    script(`fs.appendFileSync("count", "x"); await new Promise((r) => setTimeout(r, 400));\n${GOOD}`);
    const [a, b] = await Promise.all([renew(), renew()]);
    assert.deepEqual(a, b);
    assert.equal(fs.readFileSync(at("count"), "utf8"), "x");
    await renew();
    assert.equal(fs.readFileSync(at("count"), "utf8"), "xx", "a later press is a run of its own");
  });

  await check("the lock of a process that is gone holds nobody up", async () => {
    script(GOOD);
    put(".dodd/pages/ATLAS/weekly.lock", JSON.stringify({ pid: 2 ** 30, at: Date.now() }));
    assert.equal((await renew()).ok, true);
  });

  await check("the output is masked, short, and holds no path of this computer", async () => {
    const secret = `ghp_${"a1B2c3D4e5".repeat(4).slice(0, 36)}`;
    script(`console.log("${secret}"); console.log(process.cwd()); console.log("\\u001b[31mred\\u001b[0m");\n${GOOD}`);
    const { output } = await renew();
    assert.equal(output.includes(secret), false);
    assert.equal(output.includes(root), false);
    assert.match(output, /<workspace>\nred\nmade$/);
    script(`console.log("line of text\\n".repeat(20000));\n${GOOD}`);
    assert.ok((await renew()).output.length <= OUTPUT_MAX + 1);
  });

  await check("a page behind a link is not written", async () => {
    script(GOOD);
    fs.renameSync(at("content/projects/atlas/reports"), at("outside"));
    fs.symlinkSync(at("outside"), at("content/projects/atlas/reports"), process.platform === "win32" ? "junction" : "dir");
    const run = await renew();
    fs.rmSync(at("content/projects/atlas/reports"));
    fs.renameSync(at("outside"), at("content/projects/atlas/reports"));
    failed(run, /runs through a link/);
  });

  await check("the setting: comments stay, another choice is not replaced unseen, and Never runs nothing", async () => {
    script(GOOD);
    put(MACHINE, "# mine\nversion: 1 # one\nprojects:\n  ATLAS:\n    dirs: [] # none yet\n");
    setPageSetting(root, "ATLAS", "weekly", "never", "refresh");
    assert.equal(fs.readFileSync(at(MACHINE), "utf8"), "# mine\nversion: 1 # one\nprojects:\n  ATLAS:\n    dirs: [] # none yet\npages:\n  ATLAS:\n    weekly: never\n");
    await assert.rejects(renew(), refused("never"));
    assert.throws(() => setPageSetting(root, "ATLAS", "weekly", "refresh", "refresh"), { code: "conflict" });
    assert.equal(pageSetting(root, "ATLAS", "weekly").every, "never");
    setPageSetting(root, "ATLAS", "weekly", "refresh", "never");
    assert.equal((await renew()).ok, true);
  });

  await check("a damaged setting is named, runs nothing and can be chosen again; an unreadable file is never written", async () => {
    for (const pages of ["{ ATLAS: { weekly: sometimes } }", "{ ATLAS: 3 }", "3"]) {
      put(MACHINE, `version: 1\npages: ${pages}\n`);
      const { every, problem } = pageSetting(root, "ATLAS", "weekly");
      assert.equal(every, "never");
      assert.match(problem!, /can't be used/);
      await assert.rejects(renew(), refused("never"));
      assert.throws(() => setPageSetting(root, "ATLAS", "weekly", "refresh", "never"), { code: "conflict" });
    }
    put(MACHINE, "version: 1\npages:\n  ATLAS:\n    weekly: sometimes # hm\n    other: never\n");
    setPageSetting(root, "ATLAS", "weekly", "refresh", null);
    assert.equal(fs.readFileSync(at(MACHINE), "utf8"), "version: 1\npages:\n  ATLAS:\n    weekly: refresh # hm\n    other: never\n");
    put(MACHINE, "version: 1\n  broken: [\n");
    assert.match(pageSetting(root, "ATLAS", "weekly").problem!, /can't be read/);
    assert.throws(() => setPageSetting(root, "ATLAS", "weekly", "refresh", null), { code: "invalid" });
    assert.equal(fs.readFileSync(at(MACHINE), "utf8"), "version: 1\n  broken: [\n");
    fs.rmSync(at(MACHINE));
  });
  console.log(`page-renew: ${passed} passed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
