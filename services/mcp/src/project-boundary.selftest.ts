// Project boundaries through every transport (gh-contract 4.7, tests P1-P3): the
// physical-path rule for a caller-supplied local path, and clone rebinding after a
// proposal. The service, MCP and the HTTP handler must give the same refusal, write
// nothing and name no machine path. A junction on Windows, a symlink elsewhere.
//
//   node --import tsx src/project-boundary.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { writeMachineRegistry } from "@dodd/core-lib/project-identity";
import { createProjectContextService, ProjectContextError } from "@dodd/project-context";
import { createDoddServer } from "./server.ts";
import { knowledgeUpdateResponse } from "../../../apps/control-plane/lib/knowledge-updates-api.ts";

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-boundary-")));
const workspace = path.join(base, "workspace");
const cloneA = path.join(base, "atlas clone");
const cloneB = path.join(base, "orbit clone");
const outside = path.join(base, "outside");
const linkToB = path.join(outside, "orbit link");
const unbound = path.join(base, "unbound folder");
const missing = path.join(base, "no such folder");
const contentDir = path.join(workspace, "content");
const stateDir = path.join(workspace, ".dodd");
const guide = path.join(contentDir, "projects/atlas/README.md");
const updates = path.join(stateDir, "knowledge-updates");

const put = (relative: string, value: unknown) => {
  const file = path.join(workspace, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
};
const bindings = { version: 1, projects: { ATLAS: { repos: { app: { base: cloneA } } }, ORBIT: { repos: { web: { base: cloneB } } } } };
const stateFiles = () => (fs.existsSync(updates) ? fs.readdirSync(updates).sort().join(",") : "");
// Nothing a caller sees may name a folder of this machine.
const privatePaths = [base, cloneA, cloneB, linkToB, "atlas clone", "orbit clone", "orbit link"];
const leaks = (value: unknown) => {
  const text = JSON.stringify(value);
  return privatePaths.filter((p) => text.includes(p) || text.includes(JSON.stringify(p).slice(1, -1)));
};
let passed = 0;
const check = async (name: string, run: () => unknown) => { await run(); passed++; console.log(`ok ${passed}: ${name}`); };

try {
  for (const dir of [cloneA, cloneB, outside, unbound]) fs.mkdirSync(dir, { recursive: true });
  // A junction (Windows) or directory symlink outside every bound root, into ORBIT's clone.
  fs.symlinkSync(cloneB, linkToB, process.platform === "win32" ? "junction" : "dir");
  assert.equal(fs.realpathSync(linkToB), fs.realpathSync(cloneB));
  put("content/projects/atlas/project.yaml", { version: 1, key: "ATLAS", name: "Atlas", repos: [{ id: "app", remote: "sample/atlas" }] });
  put("content/projects/orbit/project.yaml", { version: 1, key: "ORBIT", name: "Orbit", repos: [{ id: "web", remote: "sample/orbit" }] });
  put("content/projects/atlas/README.md", "# Atlas\nOriginal guidance.\n");
  put("project-context.yaml", { version: 1, sources: [{ id: "atlas-guide", path: "projects/atlas/README.md", owner: "ATLAS" }] });
  put(".gitignore", "/.dodd/\n");
  writeMachineRegistry(workspace, bindings, null);
  const service = createProjectContextService({ workspaceRoot: workspace });
  const server = createDoddServer({ contentDir, stateDir });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "project-boundary-selftest", version: "0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { type: string; text: string }[] };
    return { isError: result.isError === true, body: JSON.parse(result.content.find((c) => c.type === "text")!.text) as Record<string, unknown> };
  };
  const digest = () => service.read({ project: "ATLAS", sourceId: "atlas-guide" }).source.provenance!.digest;
  const proposal = (extra: Record<string, unknown>) => ({ project: "ATLAS", sourceId: "atlas-guide", expectedDigest: digest(), text: "# Atlas\nRevised guidance.\n", reason: "Fixture change.", ...extra });
  const refused = (code: string) => (error: unknown) => error instanceof ProjectContextError && error.code === code;

  try {
    await check("P1 a junction outside every root into ORBIT's clone counts as ORBIT for a read", async () => {
      assert.equal(service.resolveTarget({ localPath: linkToB }).status, "resolved");
      const read = await call("project_get", { localPath: linkToB });
      assert.equal(read.isError, false);
      assert.equal((read.body.project as { key: string }).key, "ORBIT");
      assert.deepEqual(leaks(read.body), []);
    });

    await check("P1 that junction with ATLAS named is project_conflict at the service, over MCP and over HTTP, with nothing written", async () => {
      const before = stateFiles();
      const selection = service.resolveTarget({ project: "ATLAS", localPath: linkToB });
      assert.equal(selection.status, "conflict");
      assert.deepEqual((selection as { candidates: { key: string; reasons: string[] }[] }).candidates.map(({ key, reasons }) => [key, reasons]),
        [["ATLAS", ["explicit"]], ["ORBIT", ["local_root"]]]);
      assert.throws(() => service.proposeUpdate(proposal({ localPath: linkToB })), refused("project_conflict"));
      const mcp = await call("knowledge_propose_update", proposal({ localPath: linkToB }));
      assert.equal(mcp.isError, true);
      assert.equal(mcp.body.code, "project_conflict");
      const http = knowledgeUpdateResponse({ action: "propose", ...proposal({ localPath: linkToB }) }, workspace);
      assert.equal(http.status, 409);
      assert.equal((http.body as { code: string }).code, "project_conflict");
      // A path through the junction below the clone's top folder is the same physical root.
      fs.mkdirSync(path.join(cloneB, "src"), { recursive: true });
      assert.equal(service.resolveTarget({ project: "ATLAS", localPath: path.join(linkToB, "src") }).status, "conflict");
      assert.equal(stateFiles(), before);
      assert.deepEqual(leaks([mcp.body, http.body]), []);
    });

    await check("P2 a path physically inside no root is no signal: it selects nothing and the write proceeds", async () => {
      assert.equal(service.resolveTarget({ localPath: unbound }).status, "unknown");
      assert.equal(service.resolveTarget({ project: "ATLAS", localPath: unbound }).status, "resolved");
      const mcp = await call("knowledge_propose_update", proposal({ localPath: unbound }));
      assert.equal(mcp.isError, false, JSON.stringify(mcp.body));
      assert.equal(mcp.body.project, "ATLAS");
    });

    if (process.platform === "win32") {
      await check("P1 Windows: an 8.3 short name and a \\\\?\\ prefix of ORBIT's clone conflict with ATLAS like the long form", async () => {
        const short = spawnSync("cmd", ["/d", "/s", "/c", `"for %I in ("${cloneB}") do @echo %~sI"`], { encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true }).stdout.trim();
        const forms = [`\\\\?\\${cloneB}`, ...(short && short.toLowerCase() !== cloneB.toLowerCase() ? [short] : [])];
        if (forms.length === 1) console.log("  (8.3 names are off on this volume: only the \\\\?\\ form is checked)");
        for (const form of forms) {
          assert.equal(service.resolveTarget({ project: "ATLAS", localPath: form }).status, "conflict", `${form} ${JSON.stringify(service.resolveTarget({ project: "ATLAS", localPath: form }))}`);
          assert.throws(() => service.proposeUpdate(proposal({ localPath: form })), refused("project_conflict"), form);
          const mcp = await call("knowledge_propose_update", proposal({ localPath: form }));
          assert.equal(mcp.body.code, "project_conflict", form);
        }
      });
    }

    await check("a proposal whose recorded folder is gone still opens; apply and restore refuse and say why", async () => {
      const gone = path.join(base, "worktree that landed");
      fs.mkdirSync(gone);
      const made = await call("knowledge_propose_update", proposal({ localPath: gone, text: "# Atlas\nFrom a landed worktree.\n" }));
      assert.equal(made.isError, false, JSON.stringify(made.body));
      const id = made.body.id as string, nextDigest = made.body.nextDigest as string;
      fs.rmSync(gone, { recursive: true });
      const httpGet = knowledgeUpdateResponse({ action: "get", project: "ATLAS", proposalId: id }, workspace);
      assert.equal(httpGet.status, 200, JSON.stringify(httpGet.body));
      assert.equal((await call("knowledge_update_get", { project: "ATLAS", proposalId: id })).isError, false);
      const apply = knowledgeUpdateResponse({ action: "apply", project: "ATLAS", proposalId: id, reviewedDigest: nextDigest, confirmed: true }, workspace, { ownerClick: true });
      assert.equal(apply.status, 409);
      assert.match((apply.body as { error: string }).error, /no longer exists/);
      assert.equal(knowledgeUpdateResponse({ action: "restore", project: "ATLAS", proposalId: id, expectedDigest: nextDigest, reason: "Undo." }, workspace).status, 409);
      assert.deepEqual(leaks([apply.body, httpGet.body]), []);
    });

    await check("P2 an unresolvable path is no signal for a read and project_conflict for a write", async () => {
      const read = await call("project_get", { project: "ATLAS", localPath: missing });
      assert.equal(read.isError, false);
      assert.equal((read.body.project as { key: string }).key, "ATLAS");
      const before = stateFiles();
      assert.throws(() => service.proposeUpdate(proposal({ localPath: missing })), refused("project_conflict"));
      const mcp = await call("knowledge_propose_update", proposal({ localPath: missing }));
      assert.equal(mcp.body.code, "project_conflict");
      assert.equal(knowledgeUpdateResponse({ action: "propose", ...proposal({ localPath: missing }) }, workspace).status, 409);
      assert.equal(stateFiles(), before);
    });

    await check("P3 a second project bound to the proposal's clone afterwards refuses every transport, with no write, receipt or path", async () => {
      const made = await call("knowledge_propose_update", proposal({ localPath: cloneA }));
      assert.equal(made.isError, false, JSON.stringify(made.body));
      const id = made.body.id as string, nextDigest = made.body.nextDigest as string;
      const source = fs.readFileSync(guide, "utf8");
      const stored = stateFiles().split(",").filter((f) => f.endsWith(".json") && !f.includes("receipt")).length;
      // ORBIT now also claims ATLAS's clone.
      put(".dodd/machine.yaml", { version: 1, projects: { ...bindings.projects, ORBIT: { repos: { web: { base: cloneB } }, dirs: [cloneA] } } });
      const answers: unknown[] = [];
      const expectConflict = (label: string, status: number | boolean, body: Record<string, unknown>) => {
        assert.ok(status === 409 || status === true, `${label}: ${status}`);
        assert.equal(body.code, "project_conflict", label);
        answers.push(body);
      };
      const get = await call("knowledge_update_get", { project: "ATLAS", proposalId: id });
      expectConflict("MCP get", get.isError, get.body);
      const restore = await call("knowledge_propose_restore", { project: "ATLAS", proposalId: id, expectedDigest: nextDigest, reason: "Undo." });
      expectConflict("MCP restore", restore.isError, restore.body);
      const httpGet = knowledgeUpdateResponse({ action: "get", project: "ATLAS", proposalId: id }, workspace);
      expectConflict("HTTP get", httpGet.status, httpGet.body as Record<string, unknown>);
      const httpApply = knowledgeUpdateResponse({ action: "apply", project: "ATLAS", proposalId: id, reviewedDigest: nextDigest, confirmed: true }, workspace, { ownerClick: true });
      expectConflict("HTTP apply with the owner's click", httpApply.status, httpApply.body as Record<string, unknown>);
      const httpRestore = knowledgeUpdateResponse({ action: "restore", project: "ATLAS", proposalId: id, expectedDigest: nextDigest, reason: "Undo." }, workspace);
      expectConflict("HTTP restore", httpRestore.status, httpRestore.body as Record<string, unknown>);
      assert.equal(fs.readFileSync(guide, "utf8"), source, "no source write");
      assert(!fs.existsSync(path.join(updates, `${id}.receipt.json`)), "no receipt");
      assert.equal(stateFiles().split(",").filter((f) => f.endsWith(".json") && !f.includes("receipt")).length, stored, "no restore proposal was stored");
      assert.deepEqual(leaks(answers), []);
      // Unbinding the second project makes the proposal usable again: the refusal was the binding, not damage.
      put(".dodd/machine.yaml", bindings);
      const applied = knowledgeUpdateResponse({ action: "apply", project: "ATLAS", proposalId: id, reviewedDigest: nextDigest, confirmed: true }, workspace, { ownerClick: true });
      assert.equal(applied.status, 200, JSON.stringify(applied.body));
    });

    await check("a transport cannot claim a view as a proposal's origin: MCP drops the field and HTTP refuses it", async () => {
      const forged = proposal({ text: "# Atlas\nForged origin.\n", origin: "view:ATLAS/app" });
      const mcp = await call("knowledge_propose_update", forged);
      assert.equal(mcp.isError, false, JSON.stringify(mcp.body));
      assert.equal(mcp.body.origin, undefined);
      assert.equal(JSON.parse(fs.readFileSync(path.join(updates, `${mcp.body.id as string}.json`), "utf8")).origin, undefined);
      assert.equal(knowledgeUpdateResponse({ action: "propose", ...forged }, workspace).status, 400);
    });
  } finally {
    await client.close();
  }
  console.log(`Project boundary transport checks passed (${passed}).`);
} finally {
  // Remove the link without following it, then the tree.
  try { if (process.platform === "win32") fs.rmdirSync(linkToB); else fs.unlinkSync(linkToB); } catch { /* not created */ }
  fs.rmSync(base, { recursive: true, force: true });
}
