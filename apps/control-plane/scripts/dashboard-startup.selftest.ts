import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { repoRootFrom } from "@dodd/core-lib";
// @ts-expect-error plain ESM fixture without type declarations
import { installContractPack } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";
import { startDashboardExtensions } from "../lib/dashboard-startup";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-startup-"));
const envKey = "DODD_MCP_BRIDGE_TOKEN";
const prior = process.env[envKey];
try {
  const core = repoRootFrom(import.meta.url);
  const modules = path.join(root, "modules");
  const external = path.join(modules, "fixture");
  const receipt = path.join(root, "startup.json");
  fs.mkdirSync(external, { recursive: true });
  fs.writeFileSync(path.join(root, "dodd.config.yaml"), JSON.stringify({ moduleRoots: [modules] }));
  fs.writeFileSync(path.join(external, "dodd.module.yaml"), "name: fixture\ndashboardStartup: { version: 1, entry: start.cjs }\n");
  fs.writeFileSync(path.join(external, "start.cjs"), `
    exports.startDashboard = ({coreRoot, workspace, port, env}) => {
      require("node:fs").appendFileSync(${JSON.stringify(receipt)}, JSON.stringify({coreRoot, workspace, port, hasBridge: ${JSON.stringify(envKey)} in env}));
    };
  `);
  process.env[envKey] = "fixture";
  startDashboardExtensions(core, root, 38472);
  startDashboardExtensions(core, root, 38472);
  assert.deepEqual(JSON.parse(fs.readFileSync(receipt, "utf8")), { coreRoot: core, workspace: root, port: 38472, hasBridge: false });
  console.log("Installed dashboard startup extension ran once without bridge credentials.");

  // A contract pack's dashboardStartup runs only while its manifest declares it as an active `startup` contribution.
  const fx = installContractPack("dashboard-startup-pack-");
  try {
    const packReceipt = path.join(fx.ws, "pack-startup.txt");
    fs.writeFileSync(path.join(fx.ws, "dodd.config.yaml"), JSON.stringify({ moduleRoots: [fx.moduleRoot] }));
    fs.writeFileSync(path.join(fx.moduleDir, "dist/startup.cjs"),
      `exports.startDashboard = () => require("node:fs").appendFileSync(${JSON.stringify(packReceipt)}, "ran\\n");\n`);
    const manifest = path.join(fx.packDir, "dodd.pack.yaml");
    const declared = fs.readFileSync(manifest, "utf8");
    fs.writeFileSync(manifest, declared.replace(/^ {2}- \{ id: notes-startup.*\n/m, ""));
    startDashboardExtensions(core, fx.ws, 38472);
    assert.equal(fs.existsSync(packReceipt), false, "an undeclared startup must not run");
    fs.writeFileSync(manifest, declared);
    startDashboardExtensions(core, fx.ws, 38472);
    assert.equal(fs.readFileSync(packReceipt, "utf8"), "ran\n", "a declared startup runs once");
    console.log("A contract pack's startup ran only once declared as a startup contribution.");
  } finally {
    fx.cleanup();
  }
} finally {
  if (prior === undefined) delete process.env[envKey];
  else process.env[envKey] = prior;
  fs.rmSync(root, { recursive: true, force: true });
}
