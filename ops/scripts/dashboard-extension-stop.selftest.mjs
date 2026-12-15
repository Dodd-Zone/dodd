#!/usr/bin/env node
// Self-test: an update's dashboard extension stop runs a module's stopEntry only while the pack host lets the
// pack load and its startup is declared. Gate checks use a recorder on all platforms.
// On Windows the real PowerShell runner executes fixture scripts to check workspace scoping.
//   node ops/scripts/dashboard-extension-stop.selftest.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { yamlLib } from "./lib/migrations.mjs";
import { stopDashboardExtensions } from "./lib/dashboard-extension-stop.mjs";
import { CONTRACT_PACK_ID, installContractPack, writeMachineFile } from "../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

const YAML = yamlLib(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."));
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  else console.log(`FAIL ${name}${detail ? ` -- ${detail}` : ""}`);
}

const fx = installContractPack("dodd ext stop ");
try {
  fs.writeFileSync(path.join(fx.ws, "dodd.config.yaml"), `moduleRoots:\n  - ${fx.moduleRoot.replace(/\\/g, "/")}\n`);
  const moduleFile = path.join(fx.moduleDir, "dodd.module.yaml");
  fs.writeFileSync(moduleFile, fs.readFileSync(moduleFile, "utf8").replace("dashboardStartup: { version: 1, entry: dist/startup.cjs }", "dashboardStartup: { version: 1, entry: dist/startup.cjs, stopEntry: dist/stop.ps1 }"));
  fs.writeFileSync(path.join(fx.moduleDir, "dist", "stop.ps1"), "# fixture stop script; never executed by this test\n");
  const attempt = () => {
    const ran = [];
    const lines = [];
    stopDashboardExtensions(path.relative(process.cwd(), fx.ws), YAML, (l) => lines.push(l), {
      platform: "win32",
      run: (entry, workspace) => ran.push({ entry: path.basename(entry), workspace }),
    });
    return { ran, lines };
  };

  let r = attempt();
  check("active pack: its stop script receives the absolute workspace", r.ran.length === 1 && r.ran[0].entry === "stop.ps1" && r.ran[0].workspace === fx.ws && r.lines.some((l) => /Stopped dashboard extension fx-notes/.test(l)), JSON.stringify(r));

  if (process.platform === "win32") {
    const receipt = path.join(fx.moduleDir, "dist", "stop-result.json");
    for (const [label, script, expected] of [
      ["CmdletBinding and a Workspace parameter", "[CmdletBinding()] param([string]$Workspace)\n$received = @($Workspace)", [fx.ws]],
      ["no param block", "$received = $args", ["-Workspace", fx.ws]],
    ]) {
      fs.writeFileSync(path.join(fx.moduleDir, "dist", "stop.ps1"), `${script}
$result = @($received) + @($env:DODD_HOME, $PSVersionTable.PSVersion.ToString())
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'stop-result.json'), (ConvertTo-Json -InputObject $result -Compress))
`);
      stopDashboardExtensions(path.relative(process.cwd(), fx.ws), YAML, () => {});
      const result = fs.existsSync(receipt) ? JSON.parse(fs.readFileSync(receipt, "utf8")) : [];
      check(`PowerShell with ${label} receives the workspace argument and DODD_HOME`,
        JSON.stringify(result.slice(0, -1)) === JSON.stringify([...expected, fx.ws]), JSON.stringify(result));
      fs.rmSync(receipt, { force: true });
    }
    fs.writeFileSync(path.join(fx.moduleDir, "dist", "stop.ps1"), '[CmdletBinding()] param([string]$Other)\n');
    const lines = [];
    stopDashboardExtensions(fx.ws, YAML, (line) => lines.push(line));
    check("PowerShell binding failure is reported with its exit code",
      lines.join("\n") === "Dashboard extension fx-notes: stop script failed (exit 1)", JSON.stringify(lines));
  }

  writeMachineFile(fx.ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);
  r = attempt();
  check("disabled pack: its stop script does not run, and that is reported", r.ran.length === 0 && r.lines.some((l) => /fx-notes not stopped: its pack is held/.test(l)), JSON.stringify(r));
  fs.rmSync(path.join(fx.ws, ".dodd", "machine.yaml"));

  // A held pack because its installed identity no longer matches the lock: its code is not run.
  fs.writeFileSync(path.join(fx.ws, "dodd.packs.lock.json"), JSON.stringify({ schema: "dodd.packs.lock/1", packs: { [CONTRACT_PACK_ID]: { version: "1.0.0", source: "fixture", artifact: { algorithm: "sha256", digest: "0".repeat(64), bytes: 1 } } } }));
  r = attempt();
  check("identity mismatch: the held pack's stop script does not run", r.ran.length === 0, JSON.stringify(r));
  fs.rmSync(path.join(fx.ws, "dodd.packs.lock.json"));

  // The startup is not declared in dodd.pack.yaml: no stop either.
  const packManifest = path.join(fx.packDir, "dodd.pack.yaml");
  fs.writeFileSync(packManifest, fs.readFileSync(packManifest, "utf8").replace(/^ {2}- \{ id: notes-startup.*\n/m, ""));
  r = attempt();
  check("undeclared startup: its stop script does not run", r.ran.length === 0, JSON.stringify(r));

  // A legacy pack (no contract manifest, like every released pack today) is not mapped: its startup stays allowed.
  fs.rmSync(packManifest);
  r = attempt();
  check("legacy pack with a startup: its stop script runs", r.ran[0]?.entry === "stop.ps1" && r.lines.some((l) => /Stopped dashboard extension fx-notes/.test(l)), JSON.stringify(r));

  // Other platforms never stop anything.
  const ran = [];
  stopDashboardExtensions(fx.ws, YAML, () => {}, { platform: "linux", run: (e) => ran.push(e) });
  check("not Windows: nothing runs", ran.length === 0);
} finally {
  fx.cleanup();
}

console.log(`dashboard-extension-stop selftest: ${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
