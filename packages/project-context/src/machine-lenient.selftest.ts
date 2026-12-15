// The machine registry (.dodd/machine.yaml) reads leniently (v0.50): an unknown TOP-LEVEL key, written by a newer or
// older core or a pack, is ignored and reported (a log line, the validate counts, doctor) instead of failing the read or
// the write, and it is kept when the file is written. Known keys, and keys nested inside them, stay strictly validated.
//   node --import tsx src/machine-lenient.selftest.ts      (from packages/project-context)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { MACHINE_FILE, ProjectRegistryError, readMachineRegistry, writeMachineRegistry } from "@dodd/core-lib/project-identity";
import { createProjectContextService } from "./index.ts";

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-machine-lenient-")));
fs.mkdirSync(path.join(root, "content")); // doctor wants a workspace and a home
fs.mkdirSync(path.join(root, "home"));
const file = path.join(root, MACHINE_FILE);
const put = (text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const onDisk = () => parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
const fails = (operation: () => unknown, code: ProjectRegistryError["code"]) =>
  assert.throws(operation, (error) => error instanceof ProjectRegistryError && error.code === code);

try {
  // A file written by a newer core: one key this core does not know, beside known ones.
  put("version: 1\npackOverrides:\n  acme: { enabled: false }\nfutureSection:\n  mode: strict\n  list: [1, 2]\n");
  const logged: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => void logged.push(args.join(" "));
  let snap;
  try {
    snap = readMachineRegistry(root);
    readMachineRegistry(root); // a second read adds no second line
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(snap.unknownKeys, ["futureSection"], "the unknown top-level key is reported");
  assert.deepEqual(snap.registry.packOverrides, { acme: { enabled: false } }, "known keys are read as before");
  assert.deepEqual(snap.registry.futureSection, { mode: "strict", list: [1, 2] }, "and the unknown key is carried, unchanged");
  assert.equal(logged.length, 1, `one log line per key per process: ${logged.join(" | ")}`);
  assert.match(logged[0], /ignoring unknown top-level key 'futureSection'/);

  // A write (the pack switch's: read, change one known key, write) keeps it.
  const next = structuredClone(snap.registry);
  next.packOverrides = { acme: { enabled: false }, other: { enabled: false } };
  const saved = writeMachineRegistry(root, next, snap.revision);
  assert.deepEqual(saved.unknownKeys, ["futureSection"]);
  assert.deepEqual(onDisk().futureSection, { mode: "strict", list: [1, 2] }, "the unknown key is still in the file after the write");
  assert.deepEqual(onDisk().packOverrides, { acme: { enabled: false }, other: { enabled: false } });

  // A caller that builds its registry from scratch, without the unknown key, does not drop it either.
  const fresh = writeMachineRegistry(root, { version: 1, packOverrides: { acme: { enabled: false } } }, saved.revision);
  assert.deepEqual(onDisk().futureSection, { mode: "strict", list: [1, 2] }, "kept even when the proposal does not name it");
  assert.deepEqual(fresh.unknownKeys, ["futureSection"]);
  // And a proposal that carries a new unknown key writes it.
  const added = writeMachineRegistry(root, { version: 1, anotherNewKey: { a: 1 } }, fresh.revision);
  assert.deepEqual(added.unknownKeys, ["anotherNewKey", "futureSection"]);
  assert.deepEqual(onDisk().anotherNewKey, { a: 1 });

  // Known keys stay strict: an invalid known key fails the read and the write, and so does a bad nested key.
  put("version: 1\npackOverrides:\n  acme: { enabled: maybe }\nfutureSection: 1\n");
  fails(() => readMachineRegistry(root), "invalid");
  put("version: 1\nprojects:\n  APP: { surprise: true }\n");
  fails(() => readMachineRegistry(root), "invalid");
  put("version: 2\n");
  fails(() => readMachineRegistry(root), "invalid");
  put("version: 1\nfutureSection: 1\n");
  const snap2 = readMachineRegistry(root);
  fails(() => writeMachineRegistry(root, { version: 1, packOverrides: { acme: { enabled: "yes" } } }, snap2.revision), "invalid");
  fails(() => writeMachineRegistry(root, { version: 1, projects: { APP: { surprise: true } } }, snap2.revision), "invalid");
  fails(() => writeMachineRegistry(root, { futureSection: 1 }, snap2.revision), "invalid");
  fails(() => writeMachineRegistry(root, { version: 1, ...Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, 1])) }, snap2.revision), "invalid");
  assert.deepEqual(onDisk(), { version: 1, futureSection: 1 }, "a refused write changes nothing");

  // A key such as __proto__ is data, never the prototype.
  put("version: 1\n__proto__: { polluted: true }\n");
  readMachineRegistry(root);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  // The validate command (doctor's source) reports the unknown keys, by name only, and still passes.
  put("version: 1\nfutureSection: 1\nanotherNewKey: 2\n");
  assert.deepEqual(createProjectContextService({ workspaceRoot: root }).validate().machineUnknownKeys, ["anotherNewKey", "futureSection"]);

  // Doctor shows a warning row naming them.
  const doctor = spawnSync(process.execPath, [path.join(core, "ops", "scripts", "doctor.mjs"), "--ws", root, "--home", path.join(root, "home"), "--quick", "--json"], { encoding: "utf8", timeout: 120_000, env: { ...process.env, DODD_HOME: "", JARVIS_HOME: "" } });
  assert.ok(doctor.stdout.trim(), `doctor printed nothing (exit ${doctor.status}): ${doctor.stderr.slice(0, 400)}`);
  const rows = (JSON.parse(doctor.stdout).rows ?? []) as { check: string; result: string; detail: string }[];
  const row = rows.find((r) => r.check === "machine registry keys");
  assert.ok(row, `doctor has the row: ${doctor.stdout.slice(0, 300)} ${doctor.stderr.slice(0, 200)}`);
  assert.equal(row.result, "warn");
  assert.match(row.detail, /anotherNewKey, futureSection/);
  assert.ok(rows.some((r) => r.check === "project registries" && r.result === "ok"), "and the registries still count as valid");
  console.log("machine registry: unknown top-level keys are ignored, reported and kept; known keys stay strict");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
