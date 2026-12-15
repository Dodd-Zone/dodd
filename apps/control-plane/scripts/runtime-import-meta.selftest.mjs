// Selftest for runtime-import-meta.mjs: the relative paths it records at build time
// (Windows and POSIX), the code it emits, and the banner helper run in a fake server
// tree before and after the tree is moved. No build; relocated-build-smoke.mjs builds.
//   node apps/control-plane/scripts/runtime-import-meta.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { BANNER, EDGE_PLACEHOLDER, relativeModulePath, runtimeUrlExpression } from "../runtime-import-meta.mjs";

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
  check("win32: package module, query dropped", relativeModulePath(`${core}\\packages\\core-lib\\src\\frontmatter.mjs?rsc`, dash, core, w) === "../../packages/core-lib/src/frontmatter.mjs");
  check("win32: outside the core is left to webpack", relativeModulePath("D:\\store\\pkg\\index.js", dash, core, w) === null);
  check("win32: a sibling folder with the core's name as prefix is outside", relativeModulePath("C:\\build\\dodd-core-old\\x.mjs", dash, core, w) === null);
  const p = path.posix;
  const pc = "/srv/build/dodd-core";
  const pd = `${pc}/apps/control-plane`;
  check("posix: service module", relativeModulePath(`${pc}/services/jobs/src/service.ts`, pd, pc, p) === "../../services/jobs/src/service.ts");
  check("posix: node_modules inside the core is relocated too", relativeModulePath(`${pc}/node_modules/x/y.mjs`, pd, pc, p) === "../../node_modules/x/y.mjs");
  check("posix: outside the core", relativeModulePath("/opt/other/z.mjs", pd, pc, p) === null);
}

// Emitted code.
{
  const node = runtimeUrlExpression("../../packages/view-kit/src/index.mjs");
  check("node: calls the banner helper with the relative path", node === 'globalThis.__doddImportMetaUrl("../../packages/view-kit/src/index.mjs")', node);
  const edge = JSON.parse(runtimeUrlExpression("../../packages/view-kit/src/index.mjs", true));
  check("edge: inert placeholder, no parent segments", edge === `${EDGE_PLACEHOLDER}packages/view-kit/src/index.mjs`, edge);
}

// The banner in a fake built tree: <tmp>/<name>/apps/control-plane/{next.config.mjs,.next/server/chunks/1.js}.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-import-meta-")));
try {
  const makeTree = (name) => {
    const dash = path.join(tmp, name, "apps", "control-plane");
    fs.mkdirSync(path.join(dash, ".next", "server", "chunks"), { recursive: true });
    fs.writeFileSync(path.join(dash, "next.config.mjs"), "export default {};\n");
    return dash;
  };
  /** Runs BANNER as the top of a CommonJS file in `dir`, then returns what a module's import.meta.url would be. */
  const runBanner = (dir, rel) => {
    const ctx = vm.createContext({ __dirname: dir, require: createRequire(path.join(dir, "x.js")) });
    vm.runInContext(BANNER, ctx);
    vm.runInContext(BANNER, ctx); // every chunk file carries it; the second one must keep the first helper
    return vm.runInContext(runtimeUrlExpression(rel), ctx);
  };
  const built = makeTree("build");
  const moved = makeTree("run");
  const rel = "../../packages/core-lib/src/frontmatter.mjs";
  const expectBuilt = pathToFileURL(path.join(built, rel)).href;
  check("in the build folder: the URL webpack would have inlined", runBanner(path.join(built, ".next", "server", "chunks"), rel) === expectBuilt);
  fs.rmSync(path.join(tmp, "build"), { recursive: true, force: true });
  const got = runBanner(path.join(moved, ".next-launch-4000", "server", "app", "api", "health"), rel);
  check("after a move: resolves from the running tree, any dist folder", got === pathToFileURL(path.join(moved, rel)).href, got);
  check("after a move: never the build folder", !got.startsWith(pathToFileURL(path.join(tmp, "build")).href));

  const noNext = path.join(tmp, "bare", "server");
  fs.mkdirSync(noNext, { recursive: true });
  let threw = "";
  try {
    runBanner(noNext, "lib/config.ts");
  } catch (e) {
    threw = String(e.message);
  }
  check("no next.config.mjs above: a clear error, not a wrong path", threw.startsWith("dodd: no next.config.mjs above"), threw);

  // Next evaluates some *-manifest.js files in a vm without CommonJS: the banner must do nothing there.
  const bare = vm.createContext({});
  let error = null;
  try {
    vm.runInContext(BANNER, bare);
  } catch (e) {
    error = e;
  }
  check("without require/__dirname: inert, defines nothing", !error && vm.runInContext("typeof globalThis.__doddImportMetaUrl", bare) === "undefined");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\nruntime-import-meta: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
