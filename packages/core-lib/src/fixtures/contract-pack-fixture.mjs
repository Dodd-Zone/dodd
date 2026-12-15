// The contract pack fixture (fixtures/contract-pack) installed into a temporary workspace.
// Invented pack, module and job names only.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CONTRACT_PACK_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "contract-pack");
export const CONTRACT_PACK_ID = "fx-notes-pack";

/**
 * A fresh workspace with the fixture pack copied to <ws>/packs/fx-notes-pack.
 * Returns { ws, packDir, moduleRoot, moduleDir, cleanup }.
 */
export function installContractPack(prefix = "dodd-contract-pack-") {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const packDir = path.join(ws, "packs", CONTRACT_PACK_ID);
  fs.cpSync(CONTRACT_PACK_DIR, packDir, { recursive: true });
  const moduleRoot = path.join(packDir, "modules");
  return { ws, packDir, moduleRoot, moduleDir: path.join(moduleRoot, "fx-notes"), cleanup: () => fs.rmSync(ws, { recursive: true, force: true }) };
}

/** Install a minimal second contract pack (no modules' parts) beside the fixture, e.g. the optional `fx-charts`. */
export function installSiblingPack(ws, id, version) {
  const dir = path.join(ws, "packs", id);
  fs.mkdirSync(path.join(dir, "modules", id), { recursive: true });
  fs.writeFileSync(path.join(dir, "dodd.pack.yaml"), `schema: dodd.pack/1\nid: ${id}\nversion: ${version}\npackApi: 1\nhost:\n  core: ">=0.41.0 <1.0.0"\n`);
  fs.writeFileSync(path.join(dir, "modules", id, "dodd.module.yaml"), `name: ${id}\n`);
  return { dir, moduleRoot: path.join(dir, "modules") };
}

/** Write the private override file. */
export function writeMachineFile(ws, text) {
  fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
  fs.writeFileSync(path.join(ws, ".dodd", "machine.yaml"), text);
}
