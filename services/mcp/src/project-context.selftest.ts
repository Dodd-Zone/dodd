// MCP/HTTP parity against a throwaway workspace. No model calls or live jobs.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { createDoddServer } from "./server.ts";
import { projectContextResponse } from "../../../apps/control-plane/lib/project-context-api.ts";
import { loadProjectInspector, groupSources, leadOf } from "../../../apps/control-plane/lib/project-context-inspector.ts";
import { knowledgeUpdateResponse } from "../../../apps/control-plane/lib/knowledge-updates-api.ts";

let total = 0;
let passed = 0;
function check(name: string, condition: boolean): void {
  total++;
  if (condition) passed++;
  console.log(`${condition ? "OK  " : "FAIL"} ${name}`);
}
function unpack(result: any): any {
  return JSON.parse(result.content.find((entry: any) => entry.type === "text").text);
}
const workspace = mkdtempSync(join(tmpdir(), "dodd-project-transport-"));
const contentDir = join(workspace, "content");
const stateDir = join(workspace, ".dodd");
function put(relative: string, text: string): void {
  const target = join(workspace, relative);
  mkdirSync(join(target, ".."), { recursive: true });
  writeFileSync(target, text, "utf8");
}
put("content/tasks/settings.yaml", "projects:\n  - key: BUDGET\n    name: Budget workbook\n  - key: APP\n    name: Demo application\n  - key: REMIND\n    name: Reminders\n");
put("content/projects/personal/budget/README.md", "# Workbook guide\nQuarterly totals need reconciliation.\n");
put("content/projects/workbook/project.yaml", "version: 1\nkey: BUDGET\nname: Quarterly workbook\nkind: spreadsheet\naliases: [quarterly books]\n");
put("content/projects/personal/app/README.md", "# Private application guide\nQuarterly application-only detail NEVER_LEAK_APP.\n");
put("content/vault/learnings/shared/README.md", "# Shared method\nQuarterly records should cite a source.\n");
const registry = [
  "version: 1", "projects:", "  BUDGET:", "    purpose: Maintain a workbook", "    aliases: [money]", "    kind: spreadsheet",
  "  REMIND:", "    purpose: Remember errands", "    kind: reminders", "sources:",
  "  - id: budget-guide", "    path: projects/personal/budget/README.md", "    owner: BUDGET",
  "  - id: app-private", "    path: projects/personal/app/README.md", "    owner: APP",
  "  - id: shared-method", "    path: vault/learnings/shared/README.md", "    owner: shared", "    sharedWith: [BUDGET, APP]",
  "relationships:", "  - from: BUDGET", "    to: APP", "    type: related_to", "",
].join("\n");
put("project-context.yaml", registry);

const snapshot = (): string => readdirSync(workspace, { recursive: true }).map(String).sort().join("\n");
const beforeReads = snapshot();
const server = createDoddServer({ contentDir, stateDir });
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: "context-parity-selftest", version: "0" });
try {
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const operations = [
    { tool: "project_get", args: { project: "money" }, query: "project=money" },
    { tool: "knowledge_search", args: { project: "BUDGET", query: "Quarterly", maxChars: 800 }, query: "action=search&project=BUDGET&q=Quarterly&maxChars=800" },
    { tool: "knowledge_search", args: { project: "BUDGET", query: "Quarterly", maxChars: 800, wholeWord: true }, query: "action=search&project=BUDGET&q=Quarterly&maxChars=800&word=1" },
    { tool: "knowledge_read", args: { project: "BUDGET", sourceId: "budget-guide", maxChars: 800 }, query: "action=read&project=BUDGET&sourceId=budget-guide&maxChars=800" },
    { tool: "project_context", args: { project: "BUDGET", maxChars: 800 }, query: "action=context&project=BUDGET&maxChars=800" },
    { tool: "project_relationships", args: { project: "BUDGET" }, query: "action=relationships&project=BUDGET" },
  ];
  for (const operation of operations) {
    const mcp = await call(operation.tool, operation.args);
    const http = projectContextResponse(new URL(`http://localhost/api/project-context?${operation.query}`), workspace);
    check(`${operation.tool}: MCP and HTTP return the same successful result`, !mcp.isError && http.status === 200 && JSON.stringify(unpack(mcp)) === JSON.stringify(http.body));
    check(`${operation.tool}: no unrelated source body leaks`, !JSON.stringify(mcp).includes("NEVER_LEAK_APP"));
  }
  check("read-only operations create no files or state", snapshot() === beforeReads);
  const portable = await call("project_get", { project: "quarterly books" });
  check("normal MCP and HTTP reads share portable project naming", !portable.isError && unpack(portable).project.name === "Quarterly workbook" &&
    JSON.stringify(unpack(portable)) === JSON.stringify(projectContextResponse(new URL("http://localhost/api/project-context?project=quarterly%20books"), workspace).body));
  const localPath = join(contentDir, "projects/workbook");
  const knownRoot = await call("project_get", { localPath });
  const rootHttp = projectContextResponse(new URL("http://localhost/api/project-context?" + new URLSearchParams({ localPath })), workspace);
  check("MCP and HTTP resolve a unique local root", !knownRoot.isError && unpack(knownRoot).project.key === "BUDGET" &&
    rootHttp.status === 200 && JSON.stringify(unpack(knownRoot)) === JSON.stringify(rootHttp.body));
  const savedPage = unpack(await call("knowledge_read", { project: "BUDGET", sourceId: "shared-method", maxChars: 8 }));
  const continuation = { project: "BUDGET", sourceId: "shared-method", offset: savedPage.nextOffset, ifDigest: savedPage.source.provenance.digest };
  const continued = await call("knowledge_read", continuation);
  check("a continuation can pin the delivered source revision", !continued.isError && unpack(continued).source.provenance.digest === continuation.ifDigest);
  const revised = "# Shared method\nQuarterly records cite a revised process.\n";
  put("content/vault/learnings/shared/README.md", revised);
  const changed = await call("knowledge_read", continuation);
  const pageURL = new URL("http://localhost/api/project-context?" + new URLSearchParams({ action: "read", ...continuation, offset: String(continuation.offset) }));
  check("a changed revision refuses a saved page through MCP and HTTP", changed.isError === true && unpack(changed).code === "source_changed" &&
    projectContextResponse(pageURL, workspace).status === 409);
  put("project-context.yaml", registry.replace("sharedWith: [BUDGET, APP]", "sharedWith: [APP]"));
  const revoked = await call("knowledge_read", continuation);
  const revokedHttp = projectContextResponse(pageURL, workspace);
  check("a revoked grant refuses a saved offset and digest through MCP and HTTP", revoked.isError === true && unpack(revoked).code === "source_unavailable" &&
    revokedHttp.status === 400 && (revokedHttp.body as { code: string }).code === "source_unavailable");
  put("project-context.yaml", registry);
  put("content/vault/learnings/shared/README.md", "# Shared method\nQuarterly records should cite a source.\n");
  const listed = unpack(await call("project_list", {}));
  check("MCP project_list offers the canonical task project", listed.projects.some((entry: { value: string; name: string }) => entry.value === "BUDGET" && entry.name === "Quarterly workbook"));
  put("content/vault/measure/README.md", "# Envelope\n" + "\u0001".repeat(16000));
  const boundedRead = await call("content_read", {path: "content/vault/measure/README.md"});
  const slice = unpack(boundedRead);
  check("content_read bounds the serialized MCP result and preserves the continuation offset",
    !boundedRead.isError && JSON.stringify(boundedRead).length <= 32000 && slice.nextOffset === slice.text.length && slice.nextOffset > 0);
  const boundedSearch = await call("content_search", {query: "Envelope"});
  const search = unpack(boundedSearch);
  check("content_search counters measure the serialized MCP result", !boundedSearch.isError && search.hits.length === 1 &&
    search.characters === JSON.stringify(boundedSearch).length && search.characters <= 32000);
  const denied = await call("knowledge_read", { project: "BUDGET", sourceId: "app-private" });
  const missing = await call("knowledge_read", { project: "BUDGET", sourceId: "not-a-source" });
  check("guessing another project's source has a non-disclosing error", denied.isError === true && !JSON.stringify(denied).includes("NEVER_LEAK_APP") && !JSON.stringify(denied).includes("Private application guide"));
  check("denied and nonexistent sources have equivalent responses", JSON.stringify(unpack(denied)) === JSON.stringify(unpack(missing)));
  const reminders = await call("project_get", { project: "REMIND" });
  check("reminders with no repository is a valid project", !reminders.isError && JSON.stringify(reminders).includes("Remember errands"));
  const unknown = await call("project_get", { project: "UNKNOWN" });
  check("unknown project yields a tool error rather than a default", unknown.isError === true);
  for (const query of ["", "project=BUDGET&action=nope", "project=BUDGET&action=search", "project=BUDGET&action=read", "project=BUDGET&maxChars=NaN", "project=BUDGET&maxChars=16001", "project=BUDGET&action=search&q=a&limit=51", "project=BUDGET&action=search&q=a&word=yes"]) {
    check(`invalid HTTP request is rejected: ${query}`, projectContextResponse(new URL(`http://localhost/api/project-context?${query}`), workspace).status === 400);
  }
  const boundary = await call("knowledge_read", { project: "BUDGET", sourceId: "budget-guide", maxChars: 16_000 });
  check("advertised maximum evidence budget is accepted", !boundary.isError && projectContextResponse(new URL("http://localhost/api/project-context?action=read&project=BUDGET&sourceId=budget-guide&maxChars=16000"), workspace).status === 200);
  check("invalid workspace is a sanitized HTTP failure", projectContextResponse(new URL("http://localhost/api/project-context?project=BUDGET"), join(workspace, "missing-workspace")).status === 500);
  const task = unpack(await call("task_create", { title: "Buy stationery", project: "REMIND" }));
  check("title-only reminder can still be captured without a brief", Boolean(task.id));
  check("task capture does not rewrite project knowledge configuration", readFileSync(join(workspace, "project-context.yaml"), "utf8").includes("purpose: Remember errands"));
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  check("knowledge slice adds no task-launch or dispatch tool", !names.some((name) => /launch|dispatch|spawn/.test(name)));
  check("inspector does not select a project implicitly", loadProjectInspector(workspace, {}).project === undefined);
  const inspector = loadProjectInspector(workspace, { project: "money", query: "Quarterly" });
  check("inspector resolves aliases and returns only selected evidence", inspector.project?.key === "BUDGET" && inspector.evidence.length === 2 && !JSON.stringify(inspector).includes("NEVER_LEAK_APP"));
  check("inspector whole-word search drops matches inside words", loadProjectInspector(workspace, { project: "BUDGET", query: "Quarter" }).evidence.length > 0 && loadProjectInspector(workspace, { project: "BUDGET", query: "Quarter", wholeWord: true }).evidence.length === 0);
  check("inspector displays non-repository reminders with empty knowledge", loadProjectInspector(workspace, { project: "REMIND" }).sources.length === 0);
  check("inspector clears evidence after a forbidden source request", Boolean(loadProjectInspector(workspace, { project: "BUDGET", sourceId: "app-private" }).error) && loadProjectInspector(workspace, { project: "BUDGET", sourceId: "app-private" }).evidence.length === 0);
  check("inspector reads an explicitly selected source with revision", Boolean(loadProjectInspector(workspace, { project: "BUDGET", sourceId: "budget-guide" }).read?.source.provenance?.digest));
  const overview = loadProjectInspector(workspace, { project: "BUDGET" });
  check("inspector overview gives each source a title and a lead line, not a wall of text", overview.preview.length > 0 && overview.preview.every((e) => e.lead.length > 0 && e.lead.length <= 220 && !e.lead.startsWith("#")) && overview.evidence.length === 0);
  check("inspector separates shared sources from the project's own", overview.shared.every((s) => s.shared) && overview.groups.flatMap((g) => g.items).every((s) => !s.shared) && overview.setup?.registryPresent === true);
  const grouped = groupSources([
    { id: "m", path: "missions/m1/README.md", title: "Mission one", owner: "BUDGET", shared: false, status: "not_read", origin: "frontmatter", modifiedAt: "2026-01-01T00:00:00Z" },
    { id: "s1", path: "missions/m1/sessions/2026-01-02-a/summary.md", title: "A", owner: "BUDGET", shared: false, status: "not_read", origin: "frontmatter", modifiedAt: "2026-01-02T00:00:00Z" },
    { id: "s2", path: "missions/m1/sessions/2026-01-05-b/summary.md", title: "B", owner: "BUDGET", shared: false, status: "not_read", origin: "frontmatter", modifiedAt: "2026-01-05T00:00:00Z" },
    { id: "o", path: "intel/old/README.md", title: "Old intel", owner: "BUDGET", shared: false, status: "not_read", origin: "frontmatter", modifiedAt: "2025-01-01T00:00:00Z" },
  ]);
  check("inspector groups sessions under their mission, newest first", grouped.map((g) => g.title).join("|") === "Mission one|Old intel" && grouped[0].items.map((s) => s.id).join(",") === "m,s2,s1" && grouped[0].latest === "2026-01-05T00:00:00Z");
  check("inspector lead skips headings, tables, metadata lines and markup", leadOf("# Title\n\n| a | b |\n**Status:** draft\n> **Bold** start of [prose](x).\n") === "Bold start of prose.");
  // A long source: the formatted view and Show all hold all of it; raw parts page through it.
  const longWs = mkdtempSync(join(tmpdir(), "dodd-project-long-"));
  const longText = "---\nproject: LONG\n---\n# Long guide\n" + Array.from({ length: 900 }, (_, i) => `Line ${i} of the long guide.`).join("\r\n") + "\r\nTHE_END\r\n";
  for (const [rel, text] of [["content/tasks/settings.yaml", "projects:\n  - key: LONG\n    name: Long\n"], ["content/projects/long/README.md", longText],
    ["project-context.yaml", "version: 1\nsources:\n  - id: long\n    path: projects/long/README.md\n    owner: LONG\n"]] as const) {
    mkdirSync(join(longWs, rel, ".."), { recursive: true }); writeFileSync(join(longWs, rel), text, "utf8");
  }
  const formatted = loadProjectInspector(longWs, { project: "LONG", sourceId: "long" });
  check("inspector formatted view holds the whole long source", formatted.readView?.mode === "formatted" && formatted.readView.fullText === longText && formatted.readView.totalChars === longText.length && longText.length > 16000);
  const part1 = loadProjectInspector(longWs, { project: "LONG", sourceId: "long", view: "raw" });
  const part2 = loadProjectInspector(longWs, { project: "LONG", sourceId: "long", view: "raw", offset: part1.readView?.nextOffset ?? -1 });
  check("inspector raw view pages in parts with previous and next", part1.read?.text.length === 8000 && part1.readView?.prevOffset === null && part1.readView?.nextOffset === 8000
    && part2.readView?.offset === 8000 && part2.readView?.prevOffset === 0 && part2.read?.text === longText.slice(8000, 16000));
  const all = loadProjectInspector(longWs, { project: "LONG", sourceId: "long", view: "raw", all: true });
  check("inspector raw Show all holds the whole source", all.readView?.all === true && all.readView.fullText?.endsWith("THE_END\r\n") === true && all.readView.nextOffset === null);
  check("inspector overview marks a partial excerpt with its full length", (() => { const o = loadProjectInspector(longWs, { project: "LONG" }).preview[0]; return o?.truncated === true && o.totalChars === longText.length; })());
  check("inspector out-of-range raw offset is clamped, not an error", !loadProjectInspector(longWs, { project: "LONG", sourceId: "long", view: "raw", offset: 1e12 }).error);
  rmSync(longWs, { recursive: true, force: true });
  check("inspector has a useful state without registered projects", loadProjectInspector(join(workspace, "empty-workspace"), {}).projects.length === 0);
  const current = unpack(await call("knowledge_read", { project: "BUDGET", sourceId: "budget-guide" }));
  const beforeConflict = snapshot();
  const mixed = { project: "BUDGET", linkedProjects: ["APP"], sourceId: "budget-guide", expectedDigest: current.source.provenance.digest, text: "# Refused\n", reason: "Check project conflict." };
  const conflict = await call("knowledge_propose_update", mixed);
  check("MCP conflicting linked work prevents proposal persistence", conflict.isError === true && unpack(conflict).code === "project_conflict" && snapshot() === beforeConflict);
  const conflictHttp = knowledgeUpdateResponse({ action: "propose", ...mixed }, workspace);
  check("HTTP conflicting linked work prevents proposal persistence", conflictHttp.status === 409 && JSON.stringify(conflictHttp.body).includes("linked_work") && snapshot() === beforeConflict);
  const proposalResponse = await call("knowledge_propose_update", { project: "BUDGET", sourceId: "budget-guide", expectedDigest: current.source.provenance.digest, text: "# Workbook guide\nReconcile quarterly totals and document unresolved differences.\n", reason: "Make the fixture procedure clearer." });
  const proposal = unpack(proposalResponse);
  check("MCP persists a proposal without editing its source", !proposalResponse.isError && readFileSync(join(contentDir, "projects/personal/budget/README.md"), "utf8").includes("Quarterly totals need"));
  const httpReview = knowledgeUpdateResponse({ action: "get", project: "BUDGET", proposalId: proposal.id }, workspace);
  check("HTTP and MCP show the same proposed diff", httpReview.status === 200 && JSON.stringify(httpReview.body) === JSON.stringify(unpack(await call("knowledge_update_get", { project: "BUDGET", proposalId: proposal.id }))));
  const httpList = knowledgeUpdateResponse({ action: "list", project: "BUDGET" }, workspace);
  const mcpList = unpack(await call("knowledge_update_list", { project: "BUDGET" }));
  check("HTTP and MCP list the same pending proposal", httpList.status === 200 && JSON.stringify(httpList.body) === JSON.stringify(mcpList) && mcpList.updates[0]?.id === proposal.id && mcpList.updates[0]?.status === "proposed");
  check("another project's proposal list stays empty", unpack(await call("knowledge_update_list", { project: "APP" })).total === 0);
  check("HTTP apply without explicit confirmation is rejected", knowledgeUpdateResponse({ action: "apply", project: "BUDGET", proposalId: proposal.id, reviewedDigest: proposal.nextDigest, confirmed: false }, workspace, { ownerClick: true }).status === 400);
  const beforeApply = snapshot();
  const mixedApply = { project: "BUDGET", localPath: join(contentDir, "projects/workbook"), linkedProjects: ["APP"], proposalId: proposal.id, reviewedDigest: proposal.nextDigest, confirmed: true };
  const owner = { ownerClick: true };
  const goodApply = { project: "BUDGET", proposalId: proposal.id, reviewedDigest: proposal.nextDigest, confirmed: true };
  // Agents propose; only the user's click on the dashboard review page applies.
  const noTool = await call("knowledge_apply_update", goodApply).catch((error: unknown) => ({ isError: true, content: [{ type: "text", text: String(error) }] }));
  const noToolText = JSON.stringify((noTool as { content?: unknown }).content ?? "");
  check("MCP has no apply tool: an agent cannot apply a proposal", (noTool as { isError?: boolean }).isError === true && /Tool knowledge_apply_update not found/.test(noToolText) && snapshot() === beforeApply);
  check("the MCP tool list has no apply tool", !(await client.listTools()).tools.some((tool) => /apply/.test(tool.name)));
  const notClicked = knowledgeUpdateResponse({ action: "apply", ...goodApply }, workspace);
  check("HTTP apply without the dashboard page's click is refused and writes nothing", notClicked.status === 403 && (notClicked.body as { code?: string }).code === "browser-only" && snapshot() === beforeApply);
  check("contradictory signals prevent apply before a receipt or source change",
    knowledgeUpdateResponse({ action: "apply", ...mixedApply }, workspace, owner).status === 409 && snapshot() === beforeApply &&
    readFileSync(join(contentDir, "projects/personal/budget/README.md"), "utf8").includes("Quarterly totals need"));
  const applied = knowledgeUpdateResponse({ action: "apply", ...goodApply }, workspace, owner);
  check("HTTP explicitly applies the reviewed proposal on the user's click", applied.status === 200 && readFileSync(join(contentDir, "projects/personal/budget/README.md"), "utf8").includes("document unresolved differences"));
  const replay = knowledgeUpdateResponse({ action: "apply", ...goodApply }, workspace, owner);
  check("a repeated click sees the application receipt", (replay.body as { alreadyApplied?: boolean }).alreadyApplied === true);
  const listedAfter = unpack(await call("knowledge_update_list", { project: "BUDGET" }));
  check("MCP sees the update as applied", listedAfter.updates.find((u: { id: string }) => u.id === proposal.id)?.status === "applied");
  check("HTTP proposal history does not cross project ownership", knowledgeUpdateResponse({ action: "get", project: "APP", proposalId: proposal.id }, workspace).status === 400);
  const restoreResponse = await call("knowledge_propose_restore", { project: "BUDGET", proposalId: proposal.id, expectedDigest: proposal.nextDigest, reason: "Restore the original fixture guidance." });
  const restore = unpack(restoreResponse);
  const sharedNow = unpack(await call("knowledge_read", { project: "APP", sourceId: "shared-method" }));
  const sharedResponse = await call("knowledge_propose_update", { project: "APP", sourceId: "shared-method", expectedDigest: sharedNow.source.provenance.digest, text: `${sharedNow.text}
A correction from APP.
`, reason: "Fix shared guidance." });
  const sharedProposal = unpack(sharedResponse);
  check("a project a source is shared with can propose a change, naming everyone it reaches", !sharedResponse.isError && sharedProposal.shared === true && JSON.stringify(sharedProposal.projects) === JSON.stringify(["BUDGET", "APP"]));
  check("the shared proposal is reviewed in the project that made it", knowledgeUpdateResponse({ action: "get", project: "APP", proposalId: sharedProposal.id }, workspace).status === 200 && knowledgeUpdateResponse({ action: "get", project: "BUDGET", proposalId: sharedProposal.id }, workspace).status === 400);
  check("a project the source is not shared with cannot propose", (await call("knowledge_propose_update", { project: "REMIND", sourceId: "shared-method", expectedDigest: sharedNow.source.provenance.digest, text: "x", reason: "Not shared." })).isError === true);
  check("MCP proposes a restore without changing current text", !restoreResponse.isError && restore.nextDigest === proposal.baseDigest && readFileSync(join(contentDir, "projects/personal/budget/README.md"), "utf8").includes("document unresolved differences"));

  // A real process/stdio connection exercises host wiring without calling a model.
  const launcher = fileURLToPath(new URL("../bin/dodd-mcp.mjs", import.meta.url));
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  env.DODD_HOME = workspace;
  const remote = new Client({ name: "project-walkthrough-stdio", version: "0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [launcher], cwd: tmpdir(), env, stderr: "pipe" });
  try {
    await remote.connect(transport);
    for (const project of ["BUDGET", "APP", "REMIND"]) {
      const response = await remote.callTool({ name: "project_get", arguments: { project } });
      check(`real stdio resolves ${project} from an unrelated working directory`, !response.isError && unpack(response).project.key === project);
    }
    const response = await remote.callTool({ name: "project_context", arguments: { project: "BUDGET" } });
    check("real stdio context excludes unrelated project text", !response.isError && !JSON.stringify(response).includes("NEVER_LEAK_APP") && unpack(response).results.length === 2);
    const captured = unpack(await remote.callTool({ name: "task_get", arguments: { id: task.id } }));
    check("real stdio can resume a title-only reminder record", captured.title === "Buy stationery");
    const linked = await remote.callTool({ name: "project_get", arguments: { taskId: task.id } });
    check("real stdio can resolve a project from a linked task", !linked.isError && unpack(linked).project.key === "REMIND");
  } finally { await remote.close(); }
} finally {
  await client.close();
  rmSync(workspace, { recursive: true, force: true });
}
console.log(`\n${passed}/${total} context transport checks passed`);
process.exit(passed === total ? 0 : 1);
