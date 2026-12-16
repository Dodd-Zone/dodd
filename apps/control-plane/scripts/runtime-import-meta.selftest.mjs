// Selftest for runtime-import-meta.mjs: the relative paths it records at build time
// (Windows and POSIX), the code it emits, where the header goes (strict files stay
// strict), and the header's helper run in a fake server tree before and after the tree
// is moved, failing closed when the dashboard folder is not where it was built.
// No build; ops/scripts/relocated-build-smoke.mjs builds.
//   node apps/control-plane/scripts/runtime-import-meta.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { headerProblems } from "../../../ops/scripts/relocated-build-smoke.mjs";
import { BANNER_MARK, EDGE_PLACEHOLDER, bannerFor, bannerOffset, relativeModulePath, runtimeUrlExpression, upToDashboard, withBanner } from "../runtime-import-meta.mjs";

let failed = 0;
let passed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
};

// Relative paths, both path flavours.
{
  const w = path.win32;
  const core = "C:\\build\\dodd-core";
  const dash = `${core}\\apps\\control-plane`;
  check("win32: dashboard module", relativeModulePath(`${dash}\\lib\\config.ts`, dash, core, w) === "lib/config.ts");
  check("win32: package module", relativeModulePath(`${core}\\packages\\core-lib\\src\\frontmatter.mjs`, dash, core, w) === "../../packages/core-lib/src/frontmatter.mjs");
  check("win32: outside the core is left to webpack", relativeModulePath("D:\\store\\pkg\\index.js", dash, core, w) === null);
  check("win32: a sibling folder with the core's name as prefix is outside", relativeModulePath("C:\\build\\dodd-core-old\\x.mjs", dash, core, w) === null);
  check("win32: depth of a chunk file", upToDashboard(`${dash}\\.next\\server\\chunks`, dash, w) === "../../..");
  const p = path.posix;
  const pc = "/srv/build/dodd-core";
  const pd = `${pc}/apps/control-plane`;
  check("posix: service module", relativeModulePath(`${pc}/services/jobs/src/service.ts`, pd, pc, p) === "../../services/jobs/src/service.ts");
  check("posix: node_modules inside the core is relocated too", relativeModulePath(`${pc}/node_modules/x/y.mjs`, pd, pc, p) === "../../node_modules/x/y.mjs");
  check("posix: outside the core", relativeModulePath("/opt/other/z.mjs", pd, pc, p) === null);
  check("posix: depth of a route file", upToDashboard(`${pd}/.next/server/app/api/health`, pd, p) === "../../../../..");
  const throws = (fn) => {
    try {
      fn();
      return false;
    } catch (e) {
      return /not inside the dashboard folder/.test(e.message);
    }
  };
  check("win32: dist real path on another drive (a RAM-disk junction) stops the build", throws(() => upToDashboard("R:\\ram\\.next\\server\\chunks", dash, w)));
  check("win32: dist real path outside the dashboard on the same drive stops the build", throws(() => upToDashboard("C:\\cache\\.next\\server", dash, w)));
  check("posix: dist outside the dashboard stops the build", throws(() => upToDashboard("/mnt/ram/.next/server", pd, p)));
}

// Emitted code.
{
  const node = runtimeUrlExpression("../../packages/view-kit/src/index.mjs");
  check("node: calls the header's helper with the relative path", node === 'globalThis.__doddImportMetaUrl("../../packages/view-kit/src/index.mjs")', node);
  const edge = JSON.parse(runtimeUrlExpression("../../packages/view-kit/src/index.mjs", true));
  check("edge: inert placeholder, no parent segments", edge === `${EDGE_PLACEHOLDER}packages/view-kit/src/index.mjs`, edge);
}

// Where the header goes: a leading "use strict" directive must stay the file's first statement.
{
  const b = bannerFor("../..");
  /** True when the code runs strict: `this` in a plain function call is undefined. */
  const strict = (code) => vm.runInNewContext(`${code}\n(function(){return this===undefined})()`, {});
  const cases = [
    ['"use strict";var a=1;', "double quotes"],
    ["'use strict'\nvar a=1;", "single quotes, no semicolon"],
    ['/*! license */\n"use strict";var a=1;', "after a leading comment"],
    ['// generated\n  "use strict";var a=1;', "after a line comment and spaces"],
  ];
  for (const [code, label] of cases) {
    const out = withBanner(code, b);
    check(`strict file stays strict (${label})`, strict(code) && strict(out) && out.indexOf(BANNER_MARK) > out.indexOf("use strict"));
  }
  const sloppy = "var a=1;";
  check("no directive: the header goes first", bannerOffset(sloppy) === 0 && withBanner(sloppy, b).startsWith(b) && !strict(withBanner(sloppy, b)));
  check("a later \"use strict\" string is not a directive", bannerOffset('var s="x";"use strict";') === 0);
  for (const [code, label] of [
    ['"use client";"use strict";var a=1;', "\"use strict\" second in the prologue"],
    ['#!/usr/bin/env node\n"use strict";var a=1;', "after a #! line"],
    ['"use client"\n"use strict"\nvar a=1;', "prologue without semicolons"],
  ]) {
    const out = withBanner(code, b);
    check(`strict file stays strict (${label})`, strict(code.replace(/^#![^\n]*\n/, "")) && strict(out.replace(/^#![^\n]*\n/, "")) && out.indexOf(BANNER_MARK) > out.lastIndexOf("use strict"), out.slice(0, 60));
  }
  check("#! line without directives: the header goes after it", withBanner("#!/usr/bin/env node\nvar a=1;", b).startsWith(`#!/usr/bin/env node\n${b}`));
  check("a string expression is not a directive", bannerOffset('"use strict".length;var a;') === 0);
}

// The header in fake built trees.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-import-meta-")));
try {
  const makeTree = (name) => {
    const dash = path.join(tmp, name, "apps", "control-plane");
    fs.mkdirSync(dash, { recursive: true });
    fs.writeFileSync(path.join(dash, "next.config.mjs"), "export default {};\n");
    return dash;
  };
  /** Runs two headers (every chunk carries one; the first wins) as built for `fileDir` under `builtDash`, run in `runDir`. */
  const runHeader = (runDir, up, rel) => {
    fs.mkdirSync(runDir, { recursive: true });
    const ctx = vm.createContext({ __dirname: runDir, require: createRequire(path.join(runDir, "x.js")) });
    vm.runInContext(bannerFor(up), ctx);
    vm.runInContext(bannerFor("../../../../../.."), ctx);
    return vm.runInContext(runtimeUrlExpression(rel), ctx);
  };
  const catchMsg = (fn) => {
    try {
      fn();
      return "";
    } catch (e) {
      return String(e.message);
    }
  };
  const built = makeTree("build");
  const moved = makeTree("run");
  const rel = "../../packages/core-lib/src/frontmatter.mjs";
  const chunkRel = path.join(".next", "server", "chunks");
  const up = upToDashboard(path.join(built, chunkRel), built);
  check("in the build folder: the URL webpack would have inlined", runHeader(path.join(built, chunkRel), up, rel) === pathToFileURL(path.join(built, rel)).href);
  fs.rmSync(path.join(tmp, "build"), { recursive: true, force: true });
  const got = runHeader(path.join(moved, chunkRel), up, rel);
  check("after a move: resolves from the running tree", got === pathToFileURL(path.join(moved, rel)).href, got);
  check("after a move: never the build folder", !got.startsWith(pathToFileURL(path.join(tmp, "build")).href));

  // A port's dist folder under the dashboard, served through a launch mirror project
  // (.next-launch-<port>/, which has its own next.config.mjs): the depth is exact, no search.
  const mirror = path.join(moved, ".next-launch-4000");
  fs.mkdirSync(mirror, { recursive: true });
  fs.writeFileSync(path.join(mirror, "next.config.mjs"), "export {};\n");
  const portRoute = path.join(moved, ".next-port-4000", "server", "app", "api", "health");
  const viaMirror = runHeader(portRoute, upToDashboard(portRoute, moved), "lib/config.ts");
  check("a port dist folder beside a launch mirror: the dashboard folder, not the mirror", viaMirror === pathToFileURL(path.join(moved, "lib", "config.ts")).href, viaMirror);

  // Fail closed: no next.config.mjs at the exact depth, even with one further up.
  const outer = path.join(tmp, "outer");
  const stray = path.join(outer, "core", "apps", "control-plane");
  fs.mkdirSync(stray, { recursive: true });
  fs.writeFileSync(path.join(outer, "next.config.mjs"), "export {};\n");
  const strayMsg = catchMsg(() => runHeader(path.join(stray, chunkRel), up, "lib/config.ts"));
  check("dashboard config missing, another one further up: refuses", strayMsg.startsWith("dodd: no next.config.mjs in "), strayMsg);
  const dirCfg = path.join(tmp, "dircfg", "apps", "control-plane");
  fs.mkdirSync(path.join(dirCfg, "next.config.mjs"), { recursive: true });
  const dirMsg = catchMsg(() => runHeader(path.join(dirCfg, chunkRel), up, "lib/config.ts"));
  check("next.config.mjs that is a folder: refuses", dirMsg.startsWith("dodd: no next.config.mjs in "), dirMsg);

  // The smoke's check on a real build, on fixtures: it must catch a header put in front of
  // "use strict" (what a raw BannerPlugin did) or after code.
  const hdr = path.join(tmp, "headers");
  fs.mkdirSync(hdr);
  fs.writeFileSync(path.join(hdr, "good.js"), withBanner('"use strict";var a=1;', bannerFor("../..")));
  fs.writeFileSync(path.join(hdr, "plain.js"), withBanner("var a=1;", bannerFor("../..")));
  fs.writeFileSync(path.join(hdr, "nosemi.js"), withBanner("'use strict'\nvar a=1;", bannerFor("../..")));
  check("smoke header check: correct placements pass", JSON.stringify(headerProblems(hdr)) === JSON.stringify({ problems: [], withHeader: 3, strict: 2 }), JSON.stringify(headerProblems(hdr)));
  fs.writeFileSync(path.join(hdr, "before.js"), bannerFor("../..") + '"use strict";var a=1;');
  fs.writeFileSync(path.join(hdr, "late.js"), "var x=1;" + bannerFor("../.."));
  const bad = headerProblems(hdr).problems;
  check("smoke header check: a header in front of \"use strict\" fails", bad.some((p) => p.startsWith("before.js:") && p.includes("no longer strict")), bad.join("; "));
  check("smoke header check: a header after code fails", bad.some((p) => p.startsWith("late.js:")), bad.join("; "));
  fs.writeFileSync(path.join(hdr, "prologue.js"), bannerFor("../..") + '"use client";"use strict";var a=1;');
  const bad2 = headerProblems(hdr).problems;
  check("smoke header check: a header in front of \"use client\";\"use strict\" fails", bad2.some((p) => p.startsWith("prologue.js:") && p.includes("no longer strict")) && bad2.length === 3, bad2.join("; "));

  // Next evaluates some *-manifest.js files in a vm without CommonJS: the header must do nothing there.
  const bare = vm.createContext({});
  const bareMsg = catchMsg(() => vm.runInContext(bannerFor(up), bare));
  check("without require/__dirname: inert, defines nothing", !bareMsg && vm.runInContext("typeof globalThis.__doddImportMetaUrl", bare) === "undefined");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\nruntime-import-meta: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
