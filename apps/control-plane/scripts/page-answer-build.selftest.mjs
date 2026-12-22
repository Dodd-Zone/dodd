// Self-test: the React fix of patches/ (page-answer.selftest.ts says what it does) is in the built dashboard, in
// the files the browser loads, not only in node_modules.
//   - The names in a build are shortened, so the check looks for the shape of the changed line. It first proves
//     itself on the installed React, shortened by Next's own minifier: with the fix it matches, without it not.
//   - Only the App Router's files count (rootMainFiles). `framework-*.js` holds the project's own React for Next's
//     old pages router, which no page of the dashboard uses.
//   - CI builds just before this runs, so a missing build fails there. On a PC without a build, or with one from
//     before the patch, it is skipped.
// Run: node scripts/page-answer-build.selftest.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const app = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

// pingSuspendedRoot: `2 & context` (is React rendering?) chooses between starting again, f(root, 0), and noting the
// call, lanes |= pinged. Without the fix the second choice is missing: `… && f(root, 0)`.
const ID = "[\\w$]+";
const NOTE = `\\(?${ID}\\|=${ID}\\)?`;
const FIXED = new RegExp(`\\.pingedLanes\\|=[^{}]{0,400}?2&${ID}\\)?\\?(?:${ID}\\(${ID},0\\):${NOTE}|${NOTE}:${ID}\\(${ID},0\\))`);
const FUNCTION = /\.pingedLanes\|=[\w$]+\.suspendedLanes&/;

const source = fs.readFileSync(require.resolve("next/dist/compiled/react-dom/cjs/react-dom-client.production.js"), "utf8");
const line = /0 === \(executionContext & 2\)\s*\? prepareFreshStack\(root, 0\)\s*: \(workInProgressRootPingedLanes \|= pingedLanes\)/;
assert.match(source, line, "the installed React has the fix");
const swc = require("next/dist/build/swc");
await swc.loadBindings();
// The options of Next's own build (minify-webpack-plugin).
const shorten = async (code) => (await swc.minify(code, { compress: { inline: 2 }, mangle: true, module: "unknown", output: { comments: false } })).code;
const [withFix, without] = await Promise.all([shorten(source), shorten(source.replace(line, "0 === (executionContext & 2) && prepareFreshStack(root, 0)"))]);
for (const code of [withFix, without]) assert.match(code, FUNCTION, "the shortened React still has the function");
assert.ok(FIXED.test(withFix), "the check knows the fix");
assert.ok(!FIXED.test(without), "the check does not take React without the fix for one with it");
console.log("  ok  the check tells React with the fix from React without it");

const dist = path.join(app, ".next");
const built = path.join(dist, "BUILD_ID");
const patches = path.join(app, "..", "..", "patches");
const patched = Math.max(...fs.readdirSync(patches).filter((f) => f.endsWith(".patch")).map((f) => fs.statSync(path.join(patches, f)).mtimeMs));
const missing = !fs.existsSync(built) ? "there is no build" : fs.statSync(built).mtimeMs < patched ? "the build is older than the patch" : null;
if (missing && !process.env.CI) {
  console.log(`  skipped  the built files: ${missing} (pnpm --filter @dodd/control-plane build)`);
} else {
  assert.equal(missing, null, "CI builds the dashboard before its self-tests");
  const { rootMainFiles } = JSON.parse(fs.readFileSync(path.join(dist, "build-manifest.json"), "utf8"));
  const react = rootMainFiles.filter((f) => FUNCTION.test(fs.readFileSync(path.join(dist, f), "utf8")));
  assert.equal(react.length, 1, `one of the files every page loads holds React: ${rootMainFiles.join(", ")}`);
  assert.ok(FIXED.test(fs.readFileSync(path.join(dist, react[0]), "utf8")), `${react[0]} has React without the fix`);
  console.log(`  ok  the built dashboard has the fix (${react[0]})`);
}
console.log("page-answer-build selftest: ok");
