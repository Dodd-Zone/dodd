// Selftest for the pack tool descriptor contract (the `tool` contribution):
//   node packages/core-lib/src/pack-tools.selftest.mjs
// Invented packs in temporary workspaces; the real workspace is never read.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installedIdentity } from "./pack-gate.mjs";
import { parsePackManifest, stringifyPacksLock } from "./pack-host.mjs";
import { DEFAULT_TOOL_TIMEOUT_MS, MAX_TOOL_DESCRIPTOR_BYTES, MAX_TOOLS_PER_PACK, listPackTools, parseToolDescriptor, validateToolArguments } from "./pack-tools.mjs";
import { check, pass, total } from "./selftest-check.mjs";

const CORE = fileURLToPath(new URL("../../../", import.meta.url));

const SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string", maxLength: 20, description: "What to echo." },
    mode: { type: "string", enum: ["plain", "loud"] },
    count: { type: "integer", minimum: 1, maximum: 5 },
    ratio: { type: "number" },
    dry: { type: "boolean" },
    keys: { type: "array", items: { type: "string", maxLength: 8 }, maxItems: 3 },
  },
  required: ["text"],
};
const valid = (over = {}) => ({ schema: "dodd.tool/1", name: "fx_echo", description: "Echo text.", inputSchema: SCHEMA, grants: ["task.get"], handler: "tools/echo.mjs", ...over });
const codes = (r) => (r.errors ?? []).map((e) => e.code);

// ---- descriptor
{
  const r = parseToolDescriptor(JSON.stringify(valid()));
  check("descriptor: valid JSON text parses", r.ok, JSON.stringify(r.errors));
  check("descriptor: arguments are closed and the timeout defaulted", r.descriptor?.inputSchema.additionalProperties === false && r.descriptor?.timeoutMs === DEFAULT_TOOL_TIMEOUT_MS);
  check("descriptor: annotations and title are kept", parseToolDescriptor(valid({ title: "Echo", annotations: { readOnlyHint: true } })).descriptor?.annotations?.readOnlyHint === true);
  check("descriptor: an empty argument list is valid", parseToolDescriptor(valid({ inputSchema: { type: "object" } })).ok);
  check("descriptor: another schema version is refused", codes(parseToolDescriptor(valid({ schema: "dodd.tool/2" }))).includes("unsupported-schema"));
  check("descriptor: an unknown key is refused", codes(parseToolDescriptor(valid({ run: "rm" }))).includes("unknown-key"));
  check("descriptor: oversized text is refused", codes(parseToolDescriptor(" ".repeat(MAX_TOOL_DESCRIPTOR_BYTES + 1))).includes("too-large"));
  check("descriptor: invalid JSON is refused", codes(parseToolDescriptor("{")).includes("unparseable"));
  check("descriptor: invalid UTF-8 is refused", codes(parseToolDescriptor(Buffer.from([0x7b, 0xff, 0x7d]))).includes("unparseable"));
  check("descriptor: a 48-character name is valid", parseToolDescriptor(valid({ name: "a".repeat(48) })).ok);
  for (const name of ["Echo", "e", "fx-echo", "1echo", "a".repeat(49)]) check(`descriptor: name '${name.slice(0, 10)}' is refused`, !parseToolDescriptor(valid({ name })).ok);
  check("descriptor: grants are optional and default to none", JSON.stringify(parseToolDescriptor(valid({ grants: undefined })).descriptor?.grants) === "[]" && parseToolDescriptor(valid({ grants: [] })).ok);
  for (const grants of [["task.update"], ["task.get", "task.get"], "task.get"]) check(`descriptor: grants ${JSON.stringify(grants)} are refused`, !parseToolDescriptor(valid({ grants })).ok);
  for (const handler of ["../x.mjs", "/abs.mjs", "C:/x.mjs", "tools\\x.mjs", "tools/x.sh", "./tools/x.mjs", "tools//x.mjs"]) {
    check(`descriptor: handler '${handler}' is refused`, codes(parseToolDescriptor(valid({ handler }))).includes("unsafe-path"));
  }
  for (const timeoutMs of [999, 120_001, 1.5, "30000"]) check(`descriptor: timeout ${timeoutMs} is refused`, !parseToolDescriptor(valid({ timeoutMs })).ok);
  check("descriptor: a non-boolean annotation is refused", !parseToolDescriptor(valid({ annotations: { readOnlyHint: "yes" } })).ok);
  check("descriptor: an unknown annotation is refused", !parseToolDescriptor(valid({ annotations: { secret: true } })).ok);
}

// ---- input schema subset
{
  const bad = {
    "a root that is not an object": { type: "array", items: { type: "string" } },
    "open arguments": { ...SCHEMA, additionalProperties: true },
    "a nested object": { type: "object", properties: { o: { type: "object", properties: {} } } },
    "a $ref": { type: "object", properties: { o: { $ref: "#/x" } } },
    "a pattern": { type: "object", properties: { o: { type: "string", pattern: "(a+)+$" } } },
    "a combinator": { type: "object", properties: { o: { anyOf: [{ type: "string" }] } } },
    "a required name not declared": { ...SCHEMA, required: ["nope"] },
    "a repeated required name": { ...SCHEMA, required: ["text", "text"] },
    "duplicate enum values": { type: "object", properties: { o: { type: "string", enum: ["a", "a"] } } },
    "minLength above maxLength": { type: "object", properties: { o: { type: "string", minLength: 5, maxLength: 2 } } },
    "minimum above maximum": { type: "object", properties: { o: { type: "number", minimum: 5, maximum: 2 } } },
    "an infinite bound": { type: "object", properties: { o: { type: "number", maximum: "9" } } },
    "an array without items": { type: "object", properties: { o: { type: "array" } } },
    "an array of arrays": { type: "object", properties: { o: { type: "array", items: { type: "array", items: { type: "string" } } } } },
    "a described array item": { type: "object", properties: { o: { type: "array", items: { type: "string", description: "x" } } } },
    "a bad property name": { type: "object", properties: { "a-b": { type: "string" } } },
    "too many properties": { type: "object", properties: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`p${i}`, { type: "boolean" }])) },
    "a schema that is not a mapping": "object",
  };
  for (const [what, inputSchema] of Object.entries(bad)) {
    check(`schema: ${what} is refused`, codes(parseToolDescriptor(valid({ inputSchema }))).includes("invalid-schema"), JSON.stringify(parseToolDescriptor(valid({ inputSchema })).errors));
  }
}

// ---- arguments
{
  const s = parseToolDescriptor(valid()).descriptor.inputSchema;
  const ok = (args) => validateToolArguments(s, args).ok;
  check("args: valid arguments pass", ok({ text: "hi", mode: "loud", count: 2, ratio: 0.5, dry: false, keys: ["a"] }));
  check("args: a missing required argument fails", !ok({}));
  check("args: undefined arguments mean no arguments", !ok(undefined) && validateToolArguments({ type: "object", additionalProperties: false }, undefined).ok);
  check("args: an unknown argument fails", !ok({ text: "hi", extra: 1 }));
  check("args: non-object arguments fail", !ok(["hi"]) && !ok("hi"));
  check("args: a wrong type fails", !ok({ text: 5 }));
  check("args: a string over maxLength fails", !ok({ text: "x".repeat(21) }));
  check("args: a value outside the enum fails", !ok({ text: "hi", mode: "quiet" }));
  check("args: a fraction for an integer fails", !ok({ text: "hi", count: 1.5 }));
  check("args: an integer out of range fails", !ok({ text: "hi", count: 9 }));
  check("args: a non-finite number fails", !ok({ text: "hi", ratio: Number.NaN }));
  check("args: a string for a boolean fails", !ok({ text: "hi", dry: "false" }));
  check("args: too many items fail", !ok({ text: "hi", keys: ["a", "b", "c", "d"] }));
  check("args: a bad item fails", !ok({ text: "hi", keys: ["toolongitem"] }));
}

// ---- discovery through the real gate
const MARKER = "PACK_CODE_RAN";
const HANDLER = `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(MARKER)}, "ran");\n`;

/** A workspace with packs: [{ id, tools: [[contributionId, descriptor | null, { files, entry }]] }]. */
function workspace(packs, { overrides = null } = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd pack tools "));
  const roots = [];
  for (const p of packs) {
    const dir = path.join(ws, "packs", p.id);
    fs.mkdirSync(path.join(dir, "modules", `${p.id}-mod`), { recursive: true });
    fs.mkdirSync(path.join(dir, "tools"), { recursive: true });
    fs.writeFileSync(path.join(dir, "modules", `${p.id}-mod`, "dodd.module.yaml"), `name: ${p.id}-mod\n`);
    const lines = [];
    for (const [cid, descriptor, opt = {}] of p.tools) {
      const entry = opt.entry === undefined ? `tools/${cid}.json` : opt.entry;
      if (descriptor && entry) fs.writeFileSync(path.join(dir, entry), typeof descriptor === "string" ? descriptor : JSON.stringify(descriptor));
      fs.writeFileSync(path.join(dir, "tools", `${cid}.mjs`), HANDLER);
      const files = opt.files ?? ["tools/"];
      lines.push(`  - { id: ${cid}, type: tool${entry ? `, entry: ${entry}` : ""}${files.length ? `, files: [${files.join(", ")}]` : ""} }`);
    }
    fs.writeFileSync(path.join(dir, "dodd.pack.yaml"), ["schema: dodd.pack/1", `id: ${p.id}`, "version: 1.0.0", "packApi: 1", "host:", '  core: ">=0.41.0 <1.0.0"', "contributions:", ...lines, ""].join("\n"));
    roots.push(path.join(dir, "modules"));
  }
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n${roots.map((r) => `  - ${JSON.stringify(r)}`).join("\n")}\n`);
  if (overrides) {
    fs.mkdirSync(path.join(ws, ".dodd"), { recursive: true });
    fs.writeFileSync(path.join(ws, ".dodd", "machine.yaml"), overrides);
  }
  return { ws, dir: (id) => path.join(ws, "packs", id), cleanup: () => fs.rmSync(ws, { recursive: true, force: true }) };
}
const tool = (name, cid) => valid({ name, handler: `tools/${cid}.mjs` });
const list = (ws, reserved = []) => listPackTools({ workspaceRoot: ws, coreRoot: CORE, reserved });
const byContribution = (r, cid) => r.tools.find((t) => t.contribution === cid);

{
  check("manifest: a tool contribution with files is valid", parsePackManifest("schema: dodd.pack/1\nid: fx\nversion: 1.0.0\npackApi: 1\nhost: { core: \">=0.41.0 <1.0.0\" }\ncontributions:\n  - { id: fx-echo, type: tool, entry: tools/fx-echo.json, files: [tools/fx-echo.mjs] }\n").ok);

  const cwd = process.cwd();
  const w = workspace([
    { id: "fx-a", tools: [
      ["echo", tool("fx_echo", "echo")],
      ["bad", { ...tool("fx_bad", "bad"), inputSchema: { type: "object", properties: { o: { type: "object" } } } }],
      ["nofile", null],
      ["noentry", null, { entry: null }],
      ["core", tool("task_get", "core")],
      ["land", tool("wt_land", "land")],
      ["prefix", tool("dodd_extra", "prefix")],
      ["shared", tool("fx_shared", "shared")],
    ] },
    { id: "fx-b", tools: [["shared", tool("fx_shared", "shared")], ["other", tool("fx_other", "other")]] },
    // Nothing in this pack lists the tools/ folder.
    { id: "fx-c", tools: [["loose", tool("fx_loose", "loose"), { files: [] }], ["fileonly", tool("fx_fileonly", "fileonly"), { files: ["tools/fileonly.mjs"] }]] },
  ]);
  process.chdir(w.ws);
  try {
    const r = list(w.ws, ["task_get"]);
    const state = (cid, pack = "fx-a") => r.tools.find((t) => t.contribution === cid && t.pack === pack);
    check("list: an active granted-shape tool is active", state("echo")?.state === "active" && state("echo")?.name === "fx_echo", JSON.stringify(state("echo")));
    check("list: the handler resolves inside the pack", state("echo")?.handlerFile === path.join(w.dir("fx-a"), "tools", "echo.mjs"));
    check("list: an invalid schema is off", state("bad")?.reason?.code === "invalid-descriptor", JSON.stringify(state("bad")?.reason));
    check("list: a handler outside the identity is off", state("loose", "fx-c")?.reason?.code === "handler-uncovered");
    check("list: a handler listed as a file, not its folder, is off", state("fileonly", "fx-c")?.reason?.code === "handler-uncovered", JSON.stringify(state("fileonly", "fx-c")?.reason));
    check("list: a missing descriptor file is off", state("nofile")?.reason?.code === "entry-missing" && state("nofile")?.name === null);
    check("list: a tool without an entry is off", state("noentry")?.reason?.code === "entry-missing");
    check("list: a core tool name is reserved", state("core")?.reason?.code === "reserved-name");
    check("list: wt_land stays CLI-only", state("land")?.reason?.code === "reserved-name");
    check("list: the dodd_ prefix is reserved", state("prefix")?.reason?.code === "reserved-name");
    check("list: a name two packs claim is exposed by neither", state("shared")?.reason?.code === "name-conflict" && state("shared", "fx-b")?.reason?.code === "name-conflict");
    check("list: other tools of a colliding pack stay active", state("other", "fx-b")?.state === "active");
    check("list: listing never runs pack code", !fs.existsSync(path.join(w.ws, MARKER)));
  } finally {
    process.chdir(cwd);
    w.cleanup();
  }
}

{
  const w = workspace([{ id: "fx-a", tools: [["echo", tool("fx_echo", "echo")]] }], { overrides: "packOverrides:\n  fx-a: { enabled: false }\n" });
  const t = byContribution(list(w.ws), "echo");
  check("gate: an owner-disabled pack's tool is off", t?.state === "off" && t?.reason?.code === "disabled", JSON.stringify(t?.reason));
  w.cleanup();
}

{
  const w = workspace([{ id: "fx-a", tools: [["echo", tool("fx_echo", "echo")]] }]);
  fs.writeFileSync(path.join(w.dir("fx-a"), "dodd.pack.yaml"), "schema: dodd.pack/1\nid: [broken\n");
  const r = list(w.ws);
  check("gate: a damaged manifest exposes no tool", !r.tools.some((t) => t.state === "active"), JSON.stringify(r.tools));
  w.cleanup();
}

{
  const w = workspace([{ id: "fx-a", tools: [["echo", tool("fx_echo", "echo")]] }]);
  const manifest = parsePackManifest(fs.readFileSync(path.join(w.dir("fx-a"), "dodd.pack.yaml"), "utf8")).manifest;
  const artifact = installedIdentity(w.dir("fx-a"), manifest);
  fs.writeFileSync(path.join(w.ws, "dodd.packs.lock.json"), stringifyPacksLock({ schema: "dodd.packs.lock/1", packs: new Map([
    ["fx-a", { version: "1.0.0", source: "synthetic", artifact, modules: ["fx-a-mod"], enabled: true }],
  ]) }));
  check("lock: a locked tool with matching bytes is active", byContribution(list(w.ws), "echo")?.state === "active");
  const withId = listPackTools({ workspaceRoot: w.ws, coreRoot: CORE, identity: true }).tools.find((t) => t.contribution === "echo");
  check("identity: an active tool carries the identity the gate checked against the lock", withId?.artifact?.digest === artifact.digest);
  check("identity: only for the named tool when asked", listPackTools({ workspaceRoot: w.ws, coreRoot: CORE, identity: true, only: "fx_other" }).tools[0].artifact === undefined);
  const helper = path.join(w.dir("fx-a"), "tools", "helper.mjs");
  fs.writeFileSync(helper, "export const x = 2;\n");
  const swapped = byContribution(list(w.ws), "echo");
  check("lock: a helper added or swapped in the handler's folder holds the pack", swapped?.state === "off" && swapped?.reason?.code === "artifact-mismatch", JSON.stringify(swapped?.reason));
  fs.rmSync(helper);
  for (const [rel, text] of [["helper.log", "module.exports = 1;\n"], ["__pycache__/x.pyc", "cached"]]) {
    const file = path.join(w.dir("fx-a"), "tools", ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const held = byContribution(list(w.ws), "echo");
    check(`lock: ${rel} in a tool folder is covered too (adding it holds the pack)`, held?.state === "off" && held?.reason?.code === "artifact-mismatch", JSON.stringify(held?.reason));
    fs.rmSync(file);
  }
  fs.appendFileSync(path.join(w.dir("fx-a"), "tools", "echo.mjs"), "// changed\n");
  const changed = byContribution(list(w.ws), "echo");
  check("lock: changed handler bytes hold the pack", changed?.state === "off" && changed?.reason?.code === "artifact-mismatch", JSON.stringify(changed?.reason));
  w.cleanup();
}

{
  const w = workspace([]);
  check("absent: a workspace without packs lists no tools", list(w.ws).tools.length === 0);
  w.cleanup();
}

{
  // More tools than a pack may declare: the ones past the limit are off.
  const many = Array.from({ length: MAX_TOOLS_PER_PACK + 1 }, (_, i) => [`t${i}`, tool(`fx_t${i}`, `t${i}`)]);
  const w = workspace([{ id: "fx-many", tools: many }]);
  const r = list(w.ws);
  check("limit: the tools past MAX_TOOLS_PER_PACK are off", r.tools.filter((t) => t.state === "active").length === MAX_TOOLS_PER_PACK &&
    byContribution(r, `t${MAX_TOOLS_PER_PACK}`)?.reason?.code === "too-many-tools");
  w.cleanup();
}

{
  // A handler that is a link to a file outside the pack is refused, though its folder is listed.
  const w = workspace([{ id: "fx-a", tools: [["echo", tool("fx_echo", "echo")]] }]);
  const outside = path.join(w.ws, "outside.mjs");
  fs.writeFileSync(outside, "export {};\n");
  const handler = path.join(w.dir("fx-a"), "tools", "echo.mjs");
  fs.rmSync(handler);
  let linked = true;
  try { fs.symlinkSync(outside, handler, "file"); } catch { linked = false; }
  if (linked) check("links: a handler linked out of the pack is off", byContribution(list(w.ws), "echo")?.reason?.code === "handler-uncovered");
  else console.log("SKIP links: this account cannot create file symlinks");
  w.cleanup();
}

// The counter of the self-tests itself: only a true value passes, not a promise or a function nobody called.
{
  const own = await import("./selftest-check.mjs?own");
  const log = console.log;
  console.log = () => {};
  for (const value of [true, undefined, Promise.resolve(true), () => true]) own.check("a value", value);
  console.log = log;
  check("the counter refuses a promise and a function that was not called", own.passed === 1 && own.failed === 3, { passed: own.passed, failed: own.failed });
}

console.log(`pack-tools selftest: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
