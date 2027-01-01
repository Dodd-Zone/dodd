// Self-test for the Dodd MCP server against a throwaway workspace (never the
// real one). Part one drives every tool through the SDK client in-process; part
// two starts the real launcher as a child process from an unrelated folder, the
// way Claude Code does, and talks to it over stdio.
//
//   pnpm --filter @dodd/mcp selftest

import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startHttpMcpServer } from "./http.ts";
import { createDoddServer } from "./server.ts";
import { answerDecision, answerPreconditionOf, claimAnswer, getDecision, buildBrief, BRIEF_MAX_CHARS, BRIEF_WORKSPACE_HEADER, localDate, workspaceFingerprint } from "@dodd/tasks";
import { busyBriefInput, seedBusyWorkspace } from "../../../packages/tasks/src/brief-fixture.ts";
import { capBrief } from "./brief-cap.ts";
import { patchPresence, setPresenceNote } from "@dodd/core-lib/presence";
import { readNotices, unreadFor } from "@dodd/core-lib/notices";
import { writeSessionLog as writeSessionLogTool } from "./session-log-tools.ts";
import { findSessionLogs, missionsBySession, withStoreWrite } from "@dodd/tasks";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail})` : ""}`);
}

type Result = { isError?: boolean; content: { type: string; text?: string }[] };
function body(r: unknown): any {
  const text = (r as Result).content.find((c) => c.type === "text")?.text ?? "";
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const LAUNCHER = resolve(dirname(fileURLToPath(import.meta.url)), "..", "bin", "dodd-mcp.mjs");
const ws = mkdtempSync(join(tmpdir(), "dodd-mcp-"));
const contentDir = join(ws, "content");
const stateDir = join(ws, ".dodd");
mkdirSync(contentDir, { recursive: true });
const elsewhere = mkdtempSync(join(tmpdir(), "dodd-mcp-cwd-"));

try {
  // --- part one: every tool, in-process ---
  const server = createDoddServer({ contentDir, stateDir });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "selftest", version: "0" });
  await client.connect(ct);
  const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });

  const listed = (await client.listTools()).tools;
  const tools = listed.map((t) => t.name).sort();
  // A lesson that came up again is only counted when a log says so: both texts an agent writes a log from ask for it.
  const skill = readFileSync(new URL("../../../plugins/dodd/skills/session-summary/SKILL.md", import.meta.url), "utf8");
  for (const [where, text] of [["session_log_write", listed.find((t) => t.name === "session_log_write")?.description ?? ""], ["the session-summary skill", skill]]) {
    check(`${where} asks for recurrence-of when a shown lesson's mistake happened again`, /mistake that (a|one of the) shown lessons? already names[^\n]*happen(ed)? again[^\n]*recurrence-of/.test(text));
  }
  const catalogFile = new URL("../../../ops/parity/capabilities.json", import.meta.url);
  const catalog = JSON.parse(readFileSync(catalogFile, "utf8"));
  const declaredTools: string[] = catalog.capabilities.filter((r: { kind: string }) => r.kind === "mcp-tool")
    .map((r: { id: string }) => r.id.slice("mcp-tool:".length)).sort();
  check("catalog matches core-only SDK tools/list", JSON.stringify(tools) === JSON.stringify(declaredTools));
  check("the core has no exchange_* tools, and the parity catalog lists none", !tools.some(name => name.startsWith("exchange_")) && !declaredTools.some(name => name.startsWith("exchange_")));

  const expected = ["activity_list", "content_read", "content_search", "decision_ask", "decision_get", "decision_list", "inbox_archive", "inbox_capture", "inbox_list", "inbox_triage", "project_add", "project_list", "task_comment", "task_create", "task_get", "task_link_session", "task_list", "task_update", "dodd_brief", "project_get", "knowledge_search", "knowledge_read", "project_context", "project_relationships", "knowledge_propose_update", "knowledge_propose_related_update", "knowledge_update_get", "knowledge_update_list", "knowledge_reconcile_update", "knowledge_propose_restore", "knowledge_propose_related_restore"].sort();
  expected.push("presence_list", "presence_set", "notice_send", "session_find", "session_log_write", "roadmap_list", "roadmap_get", "roadmap_step_update", "roadmap_sync", "feedback_report", "job_start", "job_log", "mission_create", "roadmap_create", "round_ask", "round_get", "round_reply", "round_withdraw"); expected.sort();
  check("lists task, workspace and knowledge tools", JSON.stringify(tools) === JSON.stringify(expected), tools.join(","));
  const registeredTools = await client.listTools();
  const sessionFindRegistration = registeredTools.tools.find((tool) => tool.name === "session_find");
  check("session_find registration stays within the shared MCP schema budget",
    !!sessionFindRegistration && JSON.stringify(sessionFindRegistration).length <= 4_000,
    String(JSON.stringify(sessionFindRegistration ?? {}).length));

  const searchDir = join(contentDir, "vault", "reference");
  const searchNote = join(searchDir, "parallel-check.md");
  mkdirSync(searchDir, { recursive: true });
  writeFileSync(searchNote, "# Parallel search\n\nparallelColdMarker\n");
  for (const phase of ["cold", "warm", "edit"]) {
    const query = phase === "edit" ? "parallelEditMarker" : "parallelColdMarker";
    if (phase === "edit") writeFileSync(searchNote, `# Parallel search\n\n${query}\n`);
    const results = await Promise.all([call("content_search", { query }), call("content_search", { query })]);
    check(`parallel content_search calls both return the ${phase} note`, results.every(result =>
      !result.isError && body(result)?.hits?.some((hit: { path: string }) => hit.path === "content/vault/reference/parallel-check.md")),
    JSON.stringify(results.map(body)));
  }
  rmSync(searchNote);

  // A workspace that still lists the retired exchange pack gets no exchange_* tools: the pack is inert here.
  const exchangeModule = join(ws, "optional-modules", "exchange");
  const exchangeConfig = join(ws, "dodd.config.yaml");
  mkdirSync(exchangeModule, { recursive: true });
  writeFileSync(join(exchangeModule, "dodd.module.yaml"), "name: exchange\n");
  writeFileSync(exchangeConfig, "moduleRoots: [optional-modules]\n");
  const [withClient, withServer] = InMemoryTransport.createLinkedPair();
  const installedServer = createDoddServer({ contentDir, stateDir });
  const installedClient = new Client({ name: "exchange-pack-selftest", version: "0" });
  await installedServer.connect(withServer);
  await installedClient.connect(withClient);
  const installedTools = (await installedClient.listTools()).tools.map(tool => tool.name).sort();
  check("a workspace that still lists the exchange pack exposes no exchange_* tool, and the same tools as without it", !installedTools.some(name => name.startsWith("exchange_")) && JSON.stringify(installedTools) === JSON.stringify(tools), installedTools.join(","));
  await installedClient.close();
  rmSync(exchangeConfig);
  rmSync(join(ws, "optional-modules"), { recursive: true, force: true });

  const created = body(await call("task_create", { title: "Renew the staging certificate", priority: "p1", due: "2000-01-01", labels: ["ops"] }));
  check("task_create writes a task", created.id === "T-0001" && readdirSync(join(contentDir, "tasks"))[0].startsWith("T-0001-"), JSON.stringify(created));
  const badCreate = await call("task_create", { title: "x", due: "tomorrow" });
  check("task_create with a bad date is a tool error, nothing written", (badCreate as Result).isError === true && readdirSync(join(contentDir, "tasks")).length === 1, JSON.stringify(badCreate));
  const feb30 = await call("task_create", { title: "x", due: "2027-02-30" });
  check("task_create with 30 February is a tool error naming it, nothing written", (feb30 as Result).isError === true && /not a real date/.test(JSON.stringify(feb30)) && readdirSync(join(contentDir, "tasks")).length === 1, JSON.stringify(feb30));

  const misnamed = await call("task_create", { title: "x", description: "Important text" });
  check("task_create refuses a field it doesn't know instead of dropping its text", (misnamed as Result).isError === true && /description/.test(JSON.stringify(misnamed)) && readdirSync(join(contentDir, "tasks")).length === 1, JSON.stringify(misnamed));

  const ai = body(await call("task_create", { title: "Draft the release notes", owner: "ai", body: "## Brief\nSummarise the merged PRs.\n" }));
  const list = body(await call("task_list"));
  check("task_list puts the overdue task first", list.total === 2 && list.tasks[0].id === "T-0001", JSON.stringify(list));
  check("task_list filters ready-for-agent", body(await call("task_list", { ready_for_agent: true })).tasks.map((t: any) => t.id).join() === ai.id);

  const got = body(await call("task_get", { id: "t-0002" }));
  check("task_get is case-insensitive and returns the body", got.id === "T-0002" && got.body.includes("## Brief"));
  const checkedRead = await call("task_get", { id: got.id, if_updated: got.updated });
  check("task_get accepts the matching revision", body(checkedRead).updated === got.updated);
  const staleRead = await call("task_get", { id: got.id, if_updated: "2000-01-01T00:00:00.000Z" });
  check("task_get refuses a stale revision without returning the task", staleRead.isError === true &&
    body(staleRead).code === "stale" && body(staleRead).body === undefined);
  check("task_get on a missing id is a tool error", (await call("task_get", { id: "T-9999" }) as Result).isError === true);

  const upd = body(await call("task_update", { id: "T-0002", status: "doing", append: "Started: found 12 PRs.", if_updated: got.updated }));
  check("task_update changes fields and appends to the body", upd.status === "doing" && upd.body.includes("## Brief") && upd.body.trimEnd().endsWith("Started: found 12 PRs."), JSON.stringify(upd));
  const stale = await call("task_update", { id: "T-0002", status: "done", if_updated: got.updated });
  check("a stale if_updated is a tool error naming the current version", (stale as Result).isError === true && body(stale).updated_now === upd.updated, JSON.stringify(body(stale)));
  // The version in the answer of a write is good for the next one, whatever the notes begin or end with.
  const rowDir = join(ws, "in-a-row");
  mkdirSync(join(rowDir, "content"), { recursive: true });
  const [rowClientEnd, rowServerEnd] = InMemoryTransport.createLinkedPair();
  await createDoddServer({ contentDir: join(rowDir, "content"), stateDir: join(rowDir, ".dodd") }).connect(rowServerEnd);
  const rowClient = new Client({ name: "in-a-row", version: "0" });
  await rowClient.connect(rowClientEnd);
  const row = (name: string, args: Record<string, unknown>) => rowClient.callTool({ name, arguments: args });
  let last = body(await row("task_create", { title: "In a row", body: "One" }));
  const inARow: Result[] = [];
  for (const fields of [{ body: "Two" }, { body: "\n\nThree\n\n", links: [] }, { append: "Four" }, { title: " Four in a row ", labels: ["a "] }, { body: "" }, { status: "doing" }]) {
    const next = await row("task_update", { id: last.id, ...fields, if_updated: last.updated }) as Result;
    inARow.push(next);
    last = body(next);
  }
  check("each write's own version is taken by the next write", inARow.every((r) => !r.isError), JSON.stringify(inARow.map((r) => r.isError ? body(r) : "ok")));
  await rowClient.close();
  rmSync(rowDir, { recursive: true, force: true });
  const typo = await call("task_update", { id: "T-0002", status: "doing", comment: "Important words" }) as Result;
  check("task_update refuses a field it doesn't know and names it", typo.isError === true && JSON.stringify(typo).includes("comment"), JSON.stringify(typo));
  check("task_update with nothing to change is a tool error", (await call("task_update", { id: "T-0002" }) as Result).isError === true);
  const cleared = body(await call("task_update", { id: "T-0001", due: null }));
  check("null clears a field", cleared.due === undefined && cleared.id === "T-0001");

  const sid = "0f0e0d0c-0b0a-0908-0706-050403020100";
  const linked = body(await call("task_link_session", { id: "T-0002", session_id: sid }));
  const afterLink = body(await call("task_get", { id: "T-0002" }));
  check("task_link_session records the session", linked.id === "T-0002" && afterLink.resume[0] === `claude --resume ${sid}`);
  check("task_link_session returns the current updated timestamp", typeof linked.updated === "string" && linked.updated === afterLink.updated);
  const updatedAfterLink = await call("task_update", { id: linked.id, if_updated: linked.updated, append: "Verified the linked session." });
  check("task_update accepts the version returned by task_link_session", !updatedAfterLink.isError && body(updatedAfterLink).body.includes("Verified the linked session."));
  // The first read of the file fails, as while another program holds it: the paragraph is still added to the real notes.
  const heldFile = join(contentDir, "tasks", readdirSync(join(contentDir, "tasks")).find((f) => f.startsWith("T-0002-"))!);
  const realRead = fs.readFileSync;
  let heldReads = 0;
  fs.readFileSync = ((...args: Parameters<typeof realRead>) => {
    if (args[0] === heldFile && !heldReads++) throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
    return realRead(...args);
  }) as typeof realRead;
  syncBuiltinESMExports();
  let held: unknown;
  try { held = await call("task_update", { id: "T-0002", append: "After a failed read." }); } finally { fs.readFileSync = realRead; syncBuiltinESMExports(); }
  check("an append after a failed read keeps the notes that are in the file", heldReads > 1 && ["## Brief", "Verified the linked session.", "After a failed read."].every((x) => readFileSync(heldFile, "utf8").includes(x)), JSON.stringify(body(held)));
  // A broken file has lost its due date, so a filtered list names it beside the tasks.
  const heldText = readFileSync(heldFile, "utf8");
  writeFileSync(heldFile, "");
  const lateList = body(await call("task_list", { scope: "overdue" }));
  check("task_list names a broken task file whatever the filter", lateList.broken_files?.length === 1 && lateList.broken_files[0].startsWith("T-0002: content/tasks/T-0002-"), JSON.stringify(lateList));
  writeFileSync(heldFile, heldText);
  check("...and nothing once it is repaired", body(await call("task_list", {})).broken_files === undefined);

  // Every way an agent writes a task, against a broken file, an empty one and one the owner repaired after the agent
  // read it: refused with a reason and the file unchanged, or added to what is there. (The dashboard's grid is in
  // apps/control-plane/scripts/task-writes.selftest.ts.)
  {
    const conflict = heldText.replace(/^status: .*$/m, "<<<<<<< HEAD\nstatus: doing\n=======\nstatus: done\n>>>>>>> other");
    const repaired = `${heldText.trimEnd()}\n\nWritten by the owner during the repair.\n`;
    const unstamped = repaired.replace(/^updated: .*\r?\n/m, "");
    const states: [string, string, string, boolean][] = [
      ["broken", conflict, conflict, true], ["broken after the read", heldText, conflict, true], ["empty", "", "", true], ["emptied after the read", heldText, "", true],
      ["a blank line first", `\n${heldText}`, `\n${heldText}`, true], ["a blank line added after the read", heldText, `\n${heldText}`, true],
      ["repaired after the read", conflict, repaired, false], ["repaired without `updated`", conflict, unstamped, false], ["filled in again after it was empty", "", unstamped, false],
      ["a line added by hand after the read", heldText, `${heldText.trimEnd()}\n\nAdded by hand.\n`, false], ["a property added by hand after the read", heldText, heldText.replace(/^---\n/, "---\nestimate: 2h\n"), false],
    ];
    const edit = (fields: Record<string, unknown>) => (rev: string) => call("task_update", { id: "T-0002", if_updated: rev, ...fields });
    const ways: Record<string, ["patch" | "add" | "own", (rev: string) => Promise<unknown>]> = {
      notes: ["patch", edit({ body: "Replaced." })], title: ["patch", edit({ title: "Replaced" })], status: ["patch", edit({ status: "done" })], due: ["patch", edit({ due: "2027-03-01" })],
      "append with a revision": ["patch", edit({ append: "More." })],
      append: ["add", () => call("task_update", { id: "T-0002", append: "More." })],
      "session link": ["add", () => call("task_link_session", { id: "T-0002", session_id: "aaaaaaaa-0b0a-4908-8706-050403020100", harness: "codex" })],
      comment: ["own", () => call("task_comment", { id: "T-0002", text: "On a broken file." })],
    };
    const wrong: string[] = [];
    let cells = 0;
    for (const [state, opened, now, broken] of states) {
      for (const [way, [kind, write]] of Object.entries(ways)) {
        writeFileSync(heldFile, opened);
        const seen = body(await call("task_get", { id: "T-0002" }));
        writeFileSync(heldFile, now);
        const result = (await write(seen.updated)) as Result;
        const after = readFileSync(heldFile, "utf8");
        const said = JSON.stringify(body(result));
        const refused = result.isError === true && (broken ? said.includes("repair it by hand") : said.includes("updated_now"));
        const lines = after.split("\n");
        const added = !result.isError && after !== now && now.split("\n").every((l) => /^(updated|worker|  session|  harness):/.test(l) || lines.includes(l));
        const fine = kind === "own" ? !result.isError && after === now : kind === "patch" || broken ? refused && after === now : added;
        if (!fine) wrong.push(`${way}, ${state}: ${said.slice(0, 160)}`);
        cells++;
      }
    }
    check(`no write through MCP replaces a broken, empty or just repaired task file (${cells} cells)`, wrong.length === 0, wrong.join("\n"));
    writeFileSync(heldFile, heldText);
    // Refused once, read again, and it goes through.
    const old = body(await call("task_get", { id: "T-0002" })).updated;
    writeFileSync(heldFile, `${heldText.trimEnd()}\n\nAdded by hand.\n`);
    const refusal = await call("task_update", { id: "T-0002", body: "Replaced.", if_updated: old }) as Result;
    const now = body(await call("task_get", { id: "T-0002", if_updated: body(refusal).updated_now }));
    check("after a refusal, task_get gives the version to go on from", JSON.stringify(refusal).includes("task_get") && now.body.includes("Added by hand.") && !(await call("task_update", { id: "T-0002", body: `${now.body}\nMore.`, if_updated: now.updated }) as Result).isError);
    writeFileSync(heldFile, heldText);
    const zero = await call("task_update", { id: "T-0002", body: "a\0b" }) as Result;
    check("notes with a zero byte are refused", zero.isError === true && JSON.stringify(body(zero)).includes("zero byte") && readFileSync(heldFile, "utf8") === heldText, JSON.stringify(body(zero)));
    rmSync(join(contentDir, "tasks", "comments"), { recursive: true, force: true });
  }
  check("a non-id session is refused", (await call("task_link_session", { id: "T-0002", session_id: "../x" }) as Result).isError === true);

  const cm = body(await call("task_comment", { id: "t-0002", text: "Picked this up.", session_id: sid }));
  const withComments = body(await call("task_get", { id: "T-0002" }));
  check("task_comment writes as the agent, with its session", cm.author.kind === "agent" && cm.author.name === "claude" && cm.session === sid, JSON.stringify(cm));
  check("task_get returns the comments", withComments.comments.length === 1 && withComments.comments[0].text === "Picked this up.");
  check("an empty comment is a tool error", (await call("task_comment", { id: "T-0002", text: " " }) as Result).isError === true);

  const note = body(await call("inbox_capture", { text: "Offsite: book a room and send the agenda", source: "selftest" }));
  const note2 = body(await call("inbox_capture", { text: "Already done: rotate the key" }));
  check("inbox_capture writes notes", body(await call("inbox_list")).total === 2 && note.id.startsWith("inbox/"));
  const unreadable = join(contentDir, "inbox", "2026-01-01-call.md");
  writeFileSync(unreadable, "---\ntitle: Call: the bank\n---\n\nText\n");
  const withUnread = body(await call("inbox_list"));
  check("inbox_list names a note it can't read", withUnread.total === 2 && withUnread.not_read?.length === 1 && withUnread.not_read[0].id === "inbox/2026-01-01-call.md" && !!withUnread.not_read[0].reason, JSON.stringify(withUnread));
  rmSync(unreadable);
  const wrongName = await call("inbox_triage", { note_id: note.id, tasks: [{ title: "Book a room", description: "Important text" }] });
  check("inbox_triage refuses a task field it doesn't know, and the note stays", (wrongName as Result).isError === true && /description/.test(JSON.stringify(wrongName)) && body(await call("inbox_list")).total === 2 && body(await call("task_list")).total === 2, JSON.stringify(wrongName));
  const badTriage = await call("inbox_triage", { note_id: note.id, tasks: [{ title: "Book a room" }, { title: "Agenda", priority: "urgent" }] });
  check("inbox_triage with one bad task writes nothing", (badTriage as Result).isError === true && body(await call("inbox_list")).total === 2 && body(await call("task_list")).total === 2, JSON.stringify(body(badTriage)));
  const tri = body(await call("inbox_triage", { note_id: note.id, tasks: [{ title: "Book a room", project: "offsite" }, { title: "Send the agenda", project: "offsite", owner: "ai", body: "## Brief\nOne page.\n" }] }));
  check("inbox_triage creates the tasks and archives the note", tri.tasks.length === 2 && /^inbox\/triaged\//.test(tri.archived_as) && body(await call("inbox_list")).total === 1, JSON.stringify(tri));
  check("triaged tasks name the archived note as source", body(await call("task_get", { id: tri.tasks[0].id })).source === tri.archived_as);
  const arch = body(await call("inbox_archive", { note_id: note2.id, reason: "done already" }));
  check("inbox_archive empties the inbox", /^inbox\/triaged\//.test(arch.archived_as) && body(await call("inbox_list")).total === 0);
  check("archiving a gone note is a tool error", (await call("inbox_archive", { note_id: note2.id, reason: "x" }) as Result).isError === true);

  mkdirSync(join(contentDir, "projects", "work", "billing"), { recursive: true });
  const pl = body(await call("project_list"));
  check("project_list offers used names, labels and the statuses", pl.projects.some((p: any) => p.value === "offsite" && p.group === "used") && pl.labels[0] === "ops" && pl.statuses.some((s: any) => s.id === "done" && s.category === "closed") && pl.priorities[0].id === "p1", JSON.stringify(pl));
  {
    // A legacy project may carry a working directory for dashboard pickers; the tool output never does.
    const settingsFile = join(contentDir, "tasks", "settings.yaml");
    const prior = existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : null;
    mkdirSync(join(contentDir, "tasks"), { recursive: true });
    writeFileSync(settingsFile, ["projects:", "  - key: DIRP", "    name: Directory project", "    dir: /synthetic/private/location", ""].join("\n"));
    const withDir = body(await call("project_list"));
    check("project_list lists a legacy project without its working directory", withDir.projects.some((p: any) => p.value === "DIRP") && !JSON.stringify(withDir).includes("synthetic"), JSON.stringify(withDir.projects));
    // A registered project that absorbed the free-text label "offsite" as an alias: task_list by its key lists those tasks.
    const listAll = body(await call("task_list", { limit: 500 })).tasks as { id: string; project?: string }[];
    const offsite = listAll.filter((t) => t.project === "offsite").map((t) => t.id).sort();
    writeFileSync(settingsFile, ["projects:", "  - key: OFF", "    name: Off site", "    aliases: [offsite]", ""].join("\n"));
    const byKey = (body(await call("task_list", { project: "OFF", limit: 500 })).tasks as { id: string }[]).map((t) => t.id).sort();
    check("task_list: a project's key lists the tasks still filed under its alias", offsite.length > 0 && JSON.stringify(byKey) === JSON.stringify(offsite), JSON.stringify({ offsite, byKey }));
    const unfiled = body(await call("task_list", { unfiled: true, limit: 500 })).tasks as { id: string; project?: string }[];
    check("task_list: unfiled lists exactly the tasks with no project; project 'none' is a project name", unfiled.length === listAll.filter((t) => !t.project).length && unfiled.every((t) => !t.project) && body(await call("task_list", { project: "none" })).total === 0);
    if (prior === null) rmSync(settingsFile); else writeFileSync(settingsFile, prior);
  }
  const qa = body(await call("decision_ask", { question: "Ship on Friday?", options: ["yes", "wait"], asked_by: { kind: "session", ref: "0f0e0d0c-0b0a" } }));
  check("decision_ask stores an open question", /^Q-/.test(qa.id) && body(await call("decision_list")).total === 1);
  const named = { references: ["docs/ports.md", "D:\\not there\\x.md"], sessions: ["0f0e0d0c-0b0a"] };
  const withEvidence = body(await call("decision_ask", { question: "Rests on something?", options: ["yes", "no"], asked_by: { kind: "session", ref: "0f0e0d0c-0b0a" }, ...named }));
  const kept = body(await call("decision_get", { id: withEvidence.id }));
  check("decision_ask keeps references and sessions as text, whether they exist or not", JSON.stringify([kept.references, kept.sessions]) === JSON.stringify([named.references, named.sessions]), JSON.stringify(kept));
  check("decision_ask takes at most 10 of each, and a question without them has no such field", (await call("decision_ask", { question: "Too many?", options: ["yes", "no"], asked_by: { kind: "job", ref: "x" }, references: Array(11).fill("a.md") }) as Result).isError === true && !("references" in qa) && !("sessions" in qa));
  answerDecision(stateDir, withEvidence.id, "no");
  check("decision_ask with one option is a tool error", (await call("decision_ask", { question: "Ok?", options: ["yes"], asked_by: { kind: "job", ref: "x" } }) as Result).isError === true);
  check("an unanswered question has no answer yet", body(await call("decision_get", { id: qa.id })).answer === undefined);
  answerDecision(stateDir, qa.id, "wait");
  const got2 = body(await call("decision_get", { id: qa.id }));
  check("decision_get returns the answer", got2.answer?.choice === "wait" && body(await call("decision_list")).total === 0);
  check("reading an answer marks it delivered", !!body(await call("decision_get", { id: qa.id })).delivered_at);
  const numbered = claimAnswer(stateDir, qa.id, { expected: answerPreconditionOf(getDecision(stateDir, qa.id)!), requestId: "mcp-r1-request", choice: "yes" });
  const numberedRead = body(await call("decision_get", { id: qa.id }));
  check("actual MCP read retains r1 and its claim identity", numberedRead.answer.rev === 1 && numberedRead.answer.claim_digest === numbered.answer!.claim_digest);
  check("actual MCP acknowledges the numbered snapshot", !!getDecision(stateDir, qa.id)?.delivered_at);
  {
    // A task's question is bound when asked: to the task its ref names, or to none.
    const bound = body(await call("decision_ask", { question: "Bound to a task?", options: ["yes", "no"], asked_by: { kind: "task", ref: created.id } }));
    const unbound = body(await call("decision_ask", { question: "Bound to nothing?", options: ["yes", "no"], asked_by: { kind: "task", ref: "ZZZ-404" } }));
    check("decision_ask binds a task question to the task it names, or to none", bound.task_id === created.id && unbound.task_id === null, JSON.stringify({ bound: bound.task_id, unbound: unbound.task_id }));
    for (const q of [bound, unbound]) answerDecision(stateDir, q.id, "no");
    // A numbered task answer saved by a process that stopped before delivering
    // reaches the task on the next decision_list, and decision_get reports it.
    const pending = body(await call("decision_ask", { question: "Delivered by a reader?", options: ["yes", "no"], asked_by: { kind: "task", ref: created.id } }));
    claimAnswer(stateDir, pending.id, { expected: "unanswered", requestId: "mcp-task-r1", choice: "yes" });
    check("a saved task answer is pending before any reader", !getDecision(stateDir, pending.id)?.delivered_at);
    await call("decision_list");
    const comments = body(await call("task_get", { id: created.id })).comments as { decision?: { id: string; rev: number } }[];
    // A no-task answer is reported by decision_list, and by task_get only for the task its ref names.
    const nowhere = body(await call("decision_ask", { question: "Reaches no task?", options: ["yes", "no"], asked_by: { kind: "task", ref: "ZZZ-405" } }));
    claimAnswer(stateDir, nowhere.id, { expected: "unanswered", requestId: "mcp-no-task-r1", choice: "yes" });
    const listed = body(await call("decision_list")) as { delivery_problems?: { id: string; status: string }[] };
    const shown = body(await call("task_get", { id: created.id })) as { delivery_problems?: { id: string }[] };
    check("a no-task answer is reported by decision_list but not on an unrelated task_get", !!listed.delivery_problems?.some((r) => r.id === nowhere.id && r.status === "no-task") && !shown.delivery_problems?.some((r) => r.id === nowhere.id), JSON.stringify({ listed: listed.delivery_problems, shown: shown.delivery_problems }));
    const jobQ = body(await call("decision_ask", { question: "Only my run may settle this?", options: ["yes", "no"], asked_by: { kind: "job", ref: "fixture-job" } }));
    answerDecision(stateDir, jobQ.id, "yes");
    await call("decision_get", { id: jobQ.id });
    check("decision_get leaves a job's answer for the run whose prompt contains it", !getDecision(stateDir, jobQ.id)?.delivered_at);
    check("decision_list delivers it once, as a task comment", comments.filter((c) => c.decision?.id === pending.id && c.decision?.rev === 1).length === 1 && !!body(await call("decision_get", { id: pending.id })).delivered_at);
  }
  {
    // A blocked roadmap step reports ready through roadmap_get / roadmap_list once its blocking task closes.
    const gate = (body(await call("task_list", { limit: 1 })).tasks as { id: string }[])[0];
    const gateBefore = body(await call("task_get", { id: gate.id }));
    const rmDir = join(contentDir, "roadmaps", "2026-ready-check");
    mkdirSync(join(rmDir, "streams"), { recursive: true });
    writeFileSync(join(rmDir, "README.md"), "---\ntype: roadmap\ntitle: Ready check\n---\n\n# Ready check\n");
    const streamFile = join(rmDir, "streams", "main.yaml");
    const streamText = ["stream: main", "title: Main", "phases:", '  - id: "1"', "    title: Gate", "    items:", '      - step: "1.1"', "        title: Go live", "        status: blocked", `        blocked_by: [${gate.id}]`, ""].join("\n");
    writeFileSync(streamFile, streamText);
    const step = async () => body(await call("roadmap_get", { slug: "2026-ready-check" })).streams[0].phases[0].items[0];
    await call("task_update", { id: gate.id, status: "waiting", waiting_on: "legal", if_updated: gateBefore.updated });
    const before = await step();
    check("roadmap_get: a step with an open blocker stays blocked", before.effectiveStatus === "blocked" && before.ready === undefined && before.blockers?.[0]?.resolved === false, JSON.stringify(before));
    await call("task_update", { id: gate.id, status: "done" });
    const after = await step();
    const listed = (body(await call("roadmap_list")).roadmaps as any[]).find((r) => r.slug === "2026-ready-check");
    check("roadmap_get: the step is ready once its blocking task closes, derived from the task", after.ready === true && after.effectiveStatus === "todo" && after.blockers?.[0]?.resolved === true && listed?.readyCount === 1, JSON.stringify(after));
    check("the stream file was not rewritten", readFileSync(streamFile, "utf8") === streamText);
    check("roadmap_list: a roadmap whose only blocked step is released stays active", listed?.status === "active", JSON.stringify(listed));
    process.env.DODD_DASHBOARD_URL = "http://127.0.0.1:9"; // nothing listens: the files-only brief
    const rmBrief = (((await call("dodd_brief")) as Result).content[0].text ?? "") as string;
    delete process.env.DODD_DASHBOARD_URL;
    check("dodd_brief from the files has the roadmap line with its ready step", /Roadmaps: 1 active, 1 step ready/.test(rmBrief), rmBrief);
    const set = (args: Record<string, unknown>) => call("roadmap_step_update", { slug: "2026-ready-check", stream: "main", step_id: "1.1", ...args });
    const refused = (await set({ status: "done", note: "Merged #12" })) as Result;
    check("roadmap_step_update: done without proof is refused and writes nothing", refused.isError === true && /needs proof/.test(refused.content[0].text ?? "") && readFileSync(streamFile, "utf8") === streamText, JSON.stringify(refused));
    await set({ status: "done", note: "Proof: opened it" });
    const proven = await step();
    check("roadmap_step_update: done with proof is written", proven.status === "done" && proven.unproven === undefined, JSON.stringify(proven));
    await set({ status: "dropped", note: "Dropped by the owner" });
    const droppedRm = body(await call("roadmap_get", { slug: "2026-ready-check", only_open: true }));
    check("roadmap_get: a dropped step is not open, done or in the total", droppedRm.streams[0].phases.length === 0 && droppedRm.counts.dropped === 1 && droppedRm.counts.total === 0 && droppedRm.counts.done === 0, JSON.stringify(droppedRm.counts));
    rmSync(rmDir, { recursive: true, force: true });
    await call("task_update", { id: gate.id, status: gateBefore.status, ...(gateBefore.waiting_on ? { waiting_on: gateBefore.waiting_on } : {}) }); // put the shared fixture back
  }
  const act = body(await call("activity_list", { area: "task" }));
  check("activity_list returns the task changes made through the tools", act.total > 0 && act.events.every((e: any) => e.kind.startsWith("task.")) && act.events.some((e: any) => e.kind === "task.created"), JSON.stringify(act).slice(0, 200));
  process.env.DODD_DASHBOARD_URL = "http://127.0.0.1:9"; // nothing listens: the files-only brief
  const brief = (((await call("dodd_brief")) as Result).content[0].text ?? "") as string;
  check("dodd_brief falls back to the files and says what is unknown", brief.startsWith("# Dodd brief") && brief.includes("Health unknown") && brief.length <= BRIEF_MAX_CHARS, brief.slice(0, 200));
  {
    // A count in the brief is the records task_list returns for the same scope.
    const stated = (label: string) => Number(new RegExp("(^|; )" + label + ": ([0-9]+)", "m").exec(brief)?.[2] ?? 0);
    const scoped = async (scope: string) => body(await call("task_list", { scope, limit: 500 })).total as number;
    check("task_list scope returns the records behind the brief's counts", (await scoped("overdue")) === stated("Overdue") && (await scoped("due-today")) === stated("Due today") && (await scoped("in-progress")) === stated("In progress") && (await scoped("waiting")) === stated("Waiting") && (await scoped("blocked")) === stated("Blocked") && (await scoped("open")) === Number(/## Today [(]([0-9]+) open/.exec(brief)?.[1]), brief.slice(0, 400));
    // A session's next action (presence_set) reaches the brief an agent reads first, even without the dashboard.
    const nextSid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    setPresenceNote(stateDir, nextSid, { next: "Re-run the MCP selftest, then hand off", task: "T-0001" });
    process.env.DODD_DASHBOARD_URL = "http://127.0.0.1:9";
    const briefWithNext = (((await call("dodd_brief")) as Result).content[0].text ?? "") as string;
    rmSync(join(stateDir, "presence", nextSid + ".json"), { force: true });
    check("dodd_brief names a session's next action and its task", briefWithNext.includes("## Next actions (1)") && briefWithNext.includes("T-0001 Re-run the MCP selftest, then hand off (session aaaaaaaa,") && briefWithNext.length <= BRIEF_MAX_CHARS, briefWithNext.slice(0, 500));
    check("task_list scope names the scope it applied", body(await call("task_list", { scope: "overdue" })).scope === "overdue" && (await call("task_list", { scope: "nonsense" }) as Result).isError === true);
  }
  {
    // A question that can't be read is said by both tools. Only a missing one is nothing.
    process.env.DODD_DASHBOARD_URL = "http://127.0.0.1:9";
    const briefNow = async () => (((await call("dodd_brief")) as Result).content[0].text ?? "") as string;
    const listNow = async () => body(await call("decision_list")) as { total: number; not_read?: { id: string }[] };
    const questions = join(stateDir, "decisions");
    const waiting = body(await call("decision_ask", { question: "Still waiting?", options: ["yes", "no"], asked_by: { kind: "session", ref: "0f0e0d0c-0b0a" } }));
    const before = await listNow();
    renameSync(questions, `${questions}-away`);
    const missing = await listNow();
    check("a missing questions folder is an empty queue", missing.total === 0 && !missing.not_read && !/could not be read|could be read/.test(await briefNow()), JSON.stringify(missing));
    renameSync(`${questions}-away`, questions);

    const damaged = join(questions, "Q-damaged1.json");
    writeFileSync(damaged, "{");
    const short = await listNow();
    check("decision_list names a damaged question, which is in no total", short.total === before.total && JSON.stringify(short.not_read?.map((q) => q.id)) === '["Q-damaged1"]', JSON.stringify(short.not_read));
    const shortBrief = await briefNow();
    check("dodd_brief from the files says not every question could be read", shortBrief.includes(`Questions waiting for an answer: at least ${before.total} (not all could be read)`), shortBrief);
    rmSync(damaged);

    const round = body(await call("round_ask", { title: "How version 2 starts", settles: "What comes first.", asked_by: { kind: "session", ref: "0f0e0d0c-0b0a" }, questions: [{ question: "Ship it?", kind: "text" }, { question: "And its name?", kind: "text" }] }));
    const roundBrief = await briefNow();
    check("dodd_brief from the files names an open round of questions", roundBrief.includes(`Rounds of questions: 1\n- ${round.id} How version 2 starts (0 of 2 answered)`), roundBrief);
    const asked = body(await call("activity_list", { area: "decision" }));
    check("activity_list has a round among the questions", asked.events.some((e: any) => e.kind === "round.asked" && e.ref === round.id) && asked.events.every((e: any) => /^(decision|round)\./.test(e.kind)), JSON.stringify(asked).slice(0, 300));
    const roundFile = join(questions, `${round.id}.json`);
    writeFileSync(roundFile, "{");
    check("dodd_brief says when a round can't be read", (await briefNow()).includes("Rounds of questions: unknown (they could not be read)."));
    rmSync(roundFile);

    /** `fn` while the path may not be opened. Where that can't be arranged (root, Windows), nothing is checked. */
    const shut = async (path: string, fn: () => Promise<void>) => {
      const mode = fs.statSync(path).mode;
      fs.chmodSync(path, 0);
      try {
        let open = true;
        try { if (fs.statSync(path).isDirectory()) readdirSync(path); else readFileSync(path); } catch { open = false; }
        if (open) console.log(`--   ${path} can't be shut here`);
        else await fn();
      } finally {
        fs.chmodSync(path, mode);
      }
    };
    await shut(join(questions, `${waiting.id}.json`), async () => {
      const list = await listNow();
      check("decision_list names a question that may not be opened", list.total === before.total - 1 && !!list.not_read?.some((q) => q.id === waiting.id), JSON.stringify(list));
      check("dodd_brief then says the same", /Questions waiting for an answer: (at least \d|unknown)/.test(await briefNow()));
    });
    await shut(questions, async () => {
      check("decision_list fails on a folder that may not be opened", ((await call("decision_list")) as Result).isError === true);
      check("dodd_brief then says the questions are unknown", (await briefNow()).includes("Questions waiting for an answer: unknown"));
    });
    await call("decision_get", { id: waiting.id });
    answerDecision(stateDir, waiting.id, "yes");
    await call("decision_get", { id: waiting.id });
  }
  delete process.env.DODD_DASHBOARD_URL;

  // --- busy day through the MCP: dashboard-backed and files-only, both inside the budget ---
  {
    const bws = mkdtempSync(join(tmpdir(), "dodd-mcp-busy-"));
    const bc = join(bws, "content");
    const bs = join(bws, ".dodd");
    let stub: http.Server | undefined;
    try {
      seedBusyWorkspace(bc, bs);
      const bserver = createDoddServer({ contentDir: bc, stateDir: bs });
      const [bct, bst] = InMemoryTransport.createLinkedPair();
      await bserver.connect(bst);
      const bclient = new Client({ name: "selftest-busy", version: "0" });
      await bclient.connect(bct);
      const text = async () => ((await bclient.callTool({ name: "dodd_brief", arguments: {} })) as Result).content[0].text ?? "";

      process.env.DODD_DASHBOARD_URL = "http://127.0.0.1:9";
      const fallback = await text();
      check("busy day, files-only MCP brief: inside 3000, names the unknown data, keeps missions", fallback.length <= BRIEF_MAX_CHARS && fallback.includes("Health unknown") && fallback.includes("## Sessions\nUnknown: the dashboard could not be reached") && fallback.includes("## Active missions (7)") && fallback.includes("from the workspace files; the dashboard could not be reached"), fallback);
      renameSync(join(bs, "decisions"), join(bs, "saved-decisions"));
      writeFileSync(join(bs, "decisions"), "not a directory");
      const partial = await text();
      check("an unreadable decisions directory does not suppress tasks or active missions", partial.includes("Questions waiting for an answer: unknown") && partial.includes("55 open tasks") && partial.includes("## Active missions (7)"), partial);
      renameSync(join(bs, "decisions"), join(bs, "unreadable-decisions"));
      renameSync(join(bs, "saved-decisions"), join(bs, "decisions"));

      const dashText = buildBrief({ ...busyBriefInput(bc, bs, "dashboard"), extras: ["Roadmaps: 2 active -> /roadmaps"] });
      let dashReply = dashText;
      // The workspace the stub dashboard says it serves: this one, another, or none (an older dashboard).
      let served: string | null = "another";
      stub = http.createServer((req, res) => {
        res.writeHead(200, { "content-type": "text/markdown", ...(served ? { [BRIEF_WORKSPACE_HEADER]: served } : {}) });
        res.end(req.url?.startsWith("/api/brief") ? dashReply : "");
      });
      await new Promise<void>((r) => stub!.listen(0, "127.0.0.1", () => r()));
      process.env.DODD_DASHBOARD_URL = `http://127.0.0.1:${(stub.address() as { port: number }).port}`;
      // A dashboard for another workspace answers (the default URL while this server serves a second one):
      // its brief, tasks and next actions are not this workspace's, so the files-only brief is used.
      served = workspaceFingerprint({ contentDir: join(tmpdir(), "some-other-workspace", "content"), stateDir: join(tmpdir(), "some-other-workspace", ".dodd") });
      setPresenceNote(bs, "bbbbbbbb-1111-2222-3333-444444444444", { doing: "x", next: "Own workspace next step" });
      const foreign = await text();
      check("dodd_brief ignores a dashboard brief from another workspace and uses its own files and next actions", !foreign.includes("sync-job-3: failed") && foreign.includes("serves another workspace") && foreign.includes("Own workspace next step"), foreign);
      served = null;
      check("dodd_brief ignores a dashboard brief that names no workspace", (await text()).includes("serves another workspace"));
      served = workspaceFingerprint({ contentDir: bc, stateDir: bs });
      const viaDash = await text();
      check("busy day, dashboard-backed MCP brief: inside 3000 with jobs, sessions and missions", viaDash.length <= BRIEF_MAX_CHARS && viaDash.includes("sync-job-3: failed 4 runs in a row") && viaDash.includes("6 untracked this week") && viaDash.includes("## Active missions (7)") && viaDash.includes("Roadmaps: 2 active") && viaDash.includes("(from the dashboard"), viaDash);
      // A second content tree whose .dodd is a junction (a link elsewhere) to this workspace's state folder:
      // the same state, another workspace. Its server must not take this workspace's dashboard brief.
      {
        const twin = join(bws, "twin");
        const twinContent = join(twin, "content");
        mkdirSync(twinContent, { recursive: true });
        let linked = false;
        try {
          symlinkSync(bs, join(twin, ".dodd"), "junction");
          linked = realpathSync.native(join(twin, ".dodd")) === realpathSync.native(bs);
        } catch {
          linked = false;
        }
        if (!linked) {
          console.log("SKIP two content trees sharing a state folder (could not create a junction or symlink here)");
        } else {
          const twinWs = { contentDir: twinContent, stateDir: join(twin, ".dodd") };
          check("two content trees that share one state folder have different workspace ids", workspaceFingerprint(twinWs) !== workspaceFingerprint({ contentDir: bc, stateDir: bs }));
          check("the workspace id is the same through a linked path to the same folders", workspaceFingerprint({ contentDir: bc, stateDir: join(twin, ".dodd") }) === workspaceFingerprint({ contentDir: bc, stateDir: bs }));
          const tserver = createDoddServer(twinWs);
          const [tct, tst] = InMemoryTransport.createLinkedPair();
          await tserver.connect(tst);
          const tclient = new Client({ name: "selftest-twin", version: "0" });
          await tclient.connect(tct);
          const twinBrief = ((await tclient.callTool({ name: "dodd_brief", arguments: {} })) as Result).content[0].text ?? "";
          check("dodd_brief for a content tree sharing the state folder ignores the other tree's dashboard brief", !twinBrief.includes("sync-job-3: failed") && twinBrief.includes("serves another workspace"), twinBrief.slice(0, 400));
          await tclient.close();
        }
      }
      check("a dashboard brief within the budget passes through unchanged", capBrief(dashText) === dashText && dashText.length <= BRIEF_MAX_CHARS, String(dashText.length));
      const oldDashboard = capBrief(`${"x".repeat(50)}
`.repeat(70) + "(from the dashboard)");
      check("an oversized dashboard brief loses whole body lines, not the footer", oldDashboard.length <= BRIEF_MAX_CHARS && oldDashboard.endsWith("(from the dashboard)"), String(oldDashboard.length));
      const longFooter = `(from the dashboard: ${"x".repeat(430)})`;
      dashReply = `${"x".repeat(3100)}\n## Jobs\n\n${longFooter}`;
      const noSummary = await text();
      check("MCP caps an oversized dashboard body and keeps the whole footer", noSummary.length <= BRIEF_MAX_CHARS && noSummary.includes("## Jobs") && noSummary.endsWith(longFooter), String(noSummary.length));
      await bclient.close();
    } finally {
      delete process.env.DODD_DASHBOARD_URL;
      stub?.close();
      rmSync(bws, { recursive: true, force: true });
    }
  }

  // --- presence_set and notice_send run the leak scan: a fake one here (the real one is checked below) ---
  const fakeScan = (text: string) => (text.includes("SECRET-TERM") ? { findings: 1, lines: ["line 3  denylist  (denylisted term)"] } : { findings: 0, lines: [] });
  const xServer = createDoddServer({ contentDir, stateDir }, { scan: fakeScan });
  const [xc, xs] = InMemoryTransport.createLinkedPair();
  await xServer.connect(xs);
  const xClient = new Client({ name: "selftest-scan", version: "0" });
  await xClient.connect(xc);
  const x = (name: string, args: Record<string, unknown> = {}) => xClient.callTool({ name, arguments: args });

  // --- presence_set / presence_list ---
  {
    const PS = "ffffffff-6666-4666-8666-666666666666";
    const savedSid = process.env.CLAUDE_CODE_SESSION_ID;
    delete process.env.CLAUDE_CODE_SESSION_ID;
    const noSid = await x("presence_set", { doing: "work" });
    check("presence_set without a session id is a tool error", (noSid as Result).isError === true && /session id/.test(body(noSid).error));
    const leak = await x("presence_set", { session_id: PS, doing: "token SECRET-TERM here" });
    check("presence_set: a leak-scan finding refuses the write, nothing written", (leak as Result).isError === true && /leak scan/.test(body(leak).error) && !existsSync(join(stateDir, "presence", `${PS}.json`)), JSON.stringify(body(leak)));
    const set = body(await x("presence_set", { session_id: PS, doing: "U2 presence feed", next: "open the PR", task: "T-0062" }));
    check("presence_set writes the note", set.session === "ffffffff" && set.note.doing === "U2 presence feed" && set.task === "T-0062", JSON.stringify(set));
    const pl = body(await x("presence_list"));
    const row = pl.sessions.find((s: any) => s.session === "ffffffff");
    check("presence_list shows the session working, with its note and task", row?.state === "working" && row.note.next === "open the PR" && row.task === "T-0062" && !JSON.stringify(pl).includes(PS), JSON.stringify(pl));
    check("presence_list filters by repo", body(await x("presence_list", { repo: "nobody/none" })).total === 0);
    rmSync(join(stateDir, "presence"), { recursive: true, force: true });
    if (savedSid !== undefined) process.env.CLAUDE_CODE_SESSION_ID = savedSid;
  }
  // --- notice_send: the agent-to-agent note (kind note) ---
  {
    const A = "aaaaaaaa-1111-4111-8111-111111111111"; // sender, on o/x
    const B = "bbbbbbbb-2222-4222-8222-222222222222"; // on o/x
    const C = "cccccccc-3333-4333-8333-333333333333"; // on o/y
    for (const [s, repo] of [[A, "o/x"], [B, "o/x"], [C, "o/y"]] as const) {
      setPresenceNote(stateDir, s, { doing: "notice test" });
      patchPresence(stateDir, s, { repo });
    }
    const gets = (s: string, repo: string, id: string) => unreadFor(stateDir, { session: s, repos: [repo] }).some((n) => n.id === id);
    const toB = body(await x("notice_send", { session_id: A, to: "bbbbbbbb", text: "I took T-0070, leave it to me" }));
    check("notice_send to a session: an 8-char id resolves, only that session gets it", !!toB.id && toB.to === "bbbbbbbb" && gets(B, "o/x", toB.id) && !gets(A, "o/x", toB.id) && !gets(C, "o/y", toB.id), JSON.stringify(toB));
    const stored = readNotices(stateDir).find((n) => n.id === toB.id);
    check("notice_send stores kind note, the sender, the full target id and no repo", stored?.kind === "note" && stored.session === A && stored.by === "session aaaaaaaa" && stored.to === B && stored.repo === null && stored.text === "Note from session aaaaaaaa: I took T-0070, leave it to me", JSON.stringify(stored));
    const toRepo = body(await x("notice_send", { session_id: A, to: "o/x", text: "landing on o/x in 5 min" }));
    check("notice_send to a repo: sessions on it, not others, not the sender", gets(B, "o/x", toRepo.id) && !gets(C, "o/y", toRepo.id) && !gets(A, "o/x", toRepo.id) && readNotices(stateDir).find((n) => n.id === toRepo.id)?.repo === "o/x" && JSON.stringify(toRepo.sessions_now) === JSON.stringify(["bbbbbbbb"]), JSON.stringify(toRepo));
    const toAll = body(await x("notice_send", { session_id: A, to: "all", text: "stage is red, hold merges" }));
    check("notice_send to all: everyone except the sender", gets(B, "o/x", toAll.id) && gets(C, "o/y", toAll.id) && !gets(A, "o/x", toAll.id) && toAll.sessions_now.length === 2, JSON.stringify(toAll));
    const long = body(await x("notice_send", { session_id: A, to: "all", text: `first line\n${"y".repeat(400)}` }));
    const longText = readNotices(stateDir).find((n) => n.id === long.id)?.text ?? "";
    check("notice_send caps the text at one line of 300 characters", longText.startsWith("Note from session aaaaaaaa: first line y") && !longText.includes("\n") && longText.length === "Note from session aaaaaaaa: ".length + 300 && longText.endsWith("…"), String(longText.length));
    const before = readNotices(stateDir).length;
    const bad = [await x("notice_send", { session_id: A, to: "a/b/c", text: "x" }), await x("notice_send", { session_id: A, to: "not valid!", text: "x" }), await x("notice_send", { session_id: A, to: "dddddddd", text: "x" }), await x("notice_send", { session_id: A, to: "aaaaaaaa", text: "x" })];
    check("notice_send refuses a bad to, an unknown session and the sender itself", bad.every((r) => (r as Result).isError === true) && readNotices(stateDir).length === before, bad.map((r) => body(r).error).join(" | "));
    // Codex sessions of the same minute begin alike, and presence_list shows only that beginning.
    const twins = ["019b5555-1111-7000-8000-0000000000a1", "019b5555-9999-7000-8000-0000000000b2"];
    for (const id of twins) setPresenceNote(stateDir, id, { doing: "x" }, { harness: "codex" });
    const which = await x("notice_send", { session_id: A, to: "019b5555", text: "x" });
    check("notice_send names the sessions that a short id could mean", (which as Result).isError === true && twins.every((id) => body(which).error.includes(id)) && readNotices(stateDir).length === before, JSON.stringify(body(which)));
    const leak = await x("notice_send", { session_id: A, to: "all", text: "the key is SECRET-TERM" });
    check("notice_send: a leak-scan finding refuses, nothing appended", (leak as Result).isError === true && /leak scan/.test(body(leak).error) && readNotices(stateDir).length === before, JSON.stringify(body(leak)));
    rmSync(join(stateDir, "presence"), { recursive: true, force: true });
    rmSync(join(stateDir, "notices"), { recursive: true, force: true });
  }
  await xClient.close();

  // --- the real leak scan (leak-scan.ts) behind presence_set when no scan is injected ---
  {
    const denylist = join(ws, "denylist.txt");
    writeFileSync(denylist, "SECRET-TERM\n");
    const savedDeny = process.env.LEAK_SCAN_DENYLIST_FILE;
    process.env.LEAK_SCAN_DENYLIST_FILE = denylist;
    const realServer = createDoddServer({ contentDir, stateDir });
    const [rc, rs] = InMemoryTransport.createLinkedPair();
    await realServer.connect(rs);
    const realClient = new Client({ name: "selftest-real-scan", version: "0" });
    await realClient.connect(rc);
    const RS = "eeeeeeee-5555-4555-8555-555555555555";
    try {
      const flaggedNote = (await realClient.callTool({ name: "presence_set", arguments: { session_id: RS, doing: "has SECRET-TERM in it" } })) as Result;
      check("the real leak scan refuses a denylisted term in presence_set, nothing written", flaggedNote.isError === true && /leak scan/.test(body(flaggedNote).error) && !existsSync(join(stateDir, "presence", `${RS}.json`)), JSON.stringify(body(flaggedNote)));
      const cleanNote = (await realClient.callTool({ name: "presence_set", arguments: { session_id: RS, doing: "an ordinary note" } })) as Result;
      check("the real leak scan lets a clean presence_set through", cleanNote.isError !== true && body(cleanNote).note?.doing === "an ordinary note", JSON.stringify(body(cleanNote)));
    } finally {
      await realClient.close();
      if (savedDeny === undefined) delete process.env.LEAK_SCAN_DENYLIST_FILE;
      else process.env.LEAK_SCAN_DENYLIST_FILE = savedDeny;
      rmSync(join(stateDir, "presence"), { recursive: true, force: true });
    }
  }
  // A task in a settings project is reachable by its key.
  writeFileSync(join(contentDir, "tasks", "settings.yaml"), "projects:\n  - key: OPS\n    name: Operations\n");
  const keyed = body(await call("task_create", { title: "Rotate the keys", project: "operations" }));
  const byKey = body(await call("task_get", { id: "ops-1" }));
  const keyComment = body(await call("task_comment", { id: "OPS-1", text: "By key." }));
  check("a project by name gets its key, and the key works for task_get and task_comment", keyed.key === "OPS-1" && byKey.id === keyed.id && keyComment.text === "By key." && body(await call("task_get", { id: keyed.id })).comments.length === 1, JSON.stringify({ keyed: keyed.key, byKey: byKey.id }));

  await client.close();

  // --- part two: the real launcher, from another folder, over stdio ---
  const staleEnv: NodeJS.ProcessEnv = { ...process.env, JARVIS_HOME: ws };
  delete staleEnv.DODD_HOME;
  const refused = spawnSync(process.execPath, [LAUNCHER], { cwd: elsewhere, env: staleEnv, encoding: "utf8", timeout: 30_000 });
  check("the launcher refuses a registration with only JARVIS_HOME", refused.status === 1 && refused.stderr.includes("DODD_HOME is not set") && refused.stdout === "", `${refused.status} ${refused.stderr}`);

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  env.DODD_HOME = ws;
  const stdio = new StdioClientTransport({ command: process.execPath, args: [LAUNCHER], cwd: elsewhere, env, stderr: "pipe" });
  const remote = new Client({ name: "selftest-stdio", version: "0" });
  await remote.connect(stdio);
  const remoteList = body(await remote.callTool({ name: "task_list", arguments: {} }));
  check("launcher started from another folder serves the workspace over stdio", remoteList.total === 5, JSON.stringify(remoteList).slice(0, 200));
  const remoteCreate = body(await remote.callTool({ name: "task_create", arguments: { title: "Made over stdio" } }));
  check("a write over stdio lands in the workspace", remoteCreate.id === "T-0006" && readdirSync(join(contentDir, "tasks")).some((f) => f.startsWith("T-0006-")));
  const remoteRead = body(await remote.callTool({ name: "task_get", arguments: { id: remoteCreate.id, if_updated: remoteCreate.updated } }));
  check("the stdio launcher serves the revision-checked task read", remoteRead.id === remoteCreate.id && remoteRead.updated === remoteCreate.updated);
  const stdioQuestion = body(await remote.callTool({ name: "decision_ask", arguments: { question: "Numbered stdio read?", options: ["yes", "no"], asked_by: { kind: "session", ref: "stdio-fixture" } } }));
  claimAnswer(stateDir, stdioQuestion.id, { expected: "unanswered", requestId: "stdio-r1-request", choice: "yes" });
  check("real stdio reader acknowledges the numbered snapshot", body(await remote.callTool({ name: "decision_get", arguments: { id: stdioQuestion.id } })).answer.rev === 1 && !!getDecision(stateDir, stdioQuestion.id)?.delivered_at);
  await remote.close();
  check("nothing written to the launcher's working directory", readdirSync(elsewhere).length === 0, readdirSync(elsewhere).join(","));
} finally {
  rmSync(ws, { recursive: true, force: true });
  rmSync(elsewhere, { recursive: true, force: true });
}

// --- session_log_write (T-0118 slice 3): a session logs itself from any working folder ---
{
  const lw = mkdtempSync(join(tmpdir(), "dodd-mcp-log-"));
  const lc = join(lw, "content");
  const sid = "1234abcd-0000-1111-2222-333344445555";
  mkdirSync(join(lc, "missions", "2026-11-16-review-x", "sessions"), { recursive: true });
  writeFileSync(join(lc, "missions", "2026-11-16-review-x", "README.md"), "---\ntype: mission\naliases: [review-x]\nstatus: active\n---\n# R\n");
  mkdirSync(join(lc, "tasks"), { recursive: true });
  writeFileSync(join(lc, "tasks", "T-0900-something.md"), `---\nid: T-0900\ntitle: x\nlinks:\n  - "[[review-x]]"\nsessions:\n  - ${sid}\n---\n`);
  const lean = (extra = "") => `---\ntype: session\nschema: 3\nharness: claude-code\ndate: 2026-11-19\nstatus: complete\n---\n\n# Lean\n\nDone.\n${extra}`;
  const res = (r: any) => ({ err: !!r.isError, v: JSON.parse(r.content[0].text) });
  const saveOnce = writeSessionLogTool;
  /** Saves like an agent that reads the log it is refused for, then saves again with the version it has read. */
  const writeSessionLog: typeof saveOnce = (root, args, now) => {
    const first = saveOnce(root, args, now);
    const { err, v } = res(first);
    return err && v.version ? saveOnce(root, { ...args, if_version: v.version }, now) : first;
  };

  // Two sessions share one log and both are named in it: a save never replaces a text its writer has not read.
  {
    const [one, two] = ["5a5a0001-0000-1111-2222-333344445555", "5a5a0002-0000-1111-2222-333344445555"];
    const folder = "content/missions/2026-11-16-review-x/sessions/2026-11-17-both";
    mkdirSync(join(lw, folder), { recursive: true });
    const both = (body: string) => `---\ntype: session\nsession_ids: [${one}, ${two}]\n---\n\n${body}\n`;
    writeFileSync(join(lw, folder, "summary.md"), both("Start."));
    writeFileSync(join(lw, folder, "handoff.md"), both("Start."));
    for (const kind of ["summary", "handoff", "learnings", "interaction-log"] as const) {
      const file = join(lw, folder, `${kind}.md`);
      const on = () => readFileSync(file, "utf8");
      writeFileSync(file, both("Start."));
      const save = (session_id: string, body: string, more: object = {}) => res(saveOnce(lw, { session_id, kind, content: both(body), ...more }));
      let s = save(one, "Start.\n\nFrom one.");
      check(`a ${kind} that holds the whole old text is saved without a version, and the answer names the new one`, !s.err && /^[0-9a-f]{12}$/.test(s.v.version), JSON.stringify(s.v));
      const first = s.v.version;
      for (const dry_run of [true, false]) {
        s = save(two, "From two.", { dry_run });
        check(`a ${kind} does not replace the text of another session that its writer has not read${dry_run ? ", as a dry run says" : ""}`,
          s.err && s.v.file === `${folder}/${kind}.md` && s.v.version === first && /read it/i.test(s.v.error) && on().includes("From one."), JSON.stringify(s.v));
      }
      s = save(two, "Both, rewritten.", { if_version: first });
      check(`a ${kind} is replaced by a session that names the version it has read`, !s.err && s.v.replaced === true && s.v.version !== first && on().includes("Both, rewritten."), JSON.stringify(s.v));
      const second = s.v.version;
      s = save(one, "Both, rewritten.\n\nMore.", { if_version: first });
      check(`a ${kind} with an older version is refused also when its text holds the old one`, s.err && s.v.version === second, JSON.stringify(s.v));
      // What stands only in the header counts like the rest.
      writeFileSync(file, both("Both, rewritten.").replace("type: session", "type: session\nowner_note: call the bank first"));
      s = save(one, "Both, rewritten.\n\nMore.");
      check(`a ${kind} keeps a line that stands only in its header`, s.err && /header included/.test(s.v.error) && on().includes("call the bank first"), JSON.stringify(s.v));
      const bare = both("").replace("type: session", "type: session\nowner_note: call the bank first");
      writeFileSync(file, bare);
      s = save(one, "Mine.");
      check(`a ${kind} that is only a header is not replaced unread`, s.err && on() === bare, JSON.stringify(s.v));
      const latin = Buffer.concat([Buffer.from(both("Caf").trimEnd()), Buffer.from([0xe9])]);
      writeFileSync(file, latin);
      s = save(one, "Caf\uFFFD and more.");
      check(`a ${kind} that isn't UTF-8 is not replaced by a text that only looks the same`, s.err && readFileSync(file).equals(latin), JSON.stringify(s.v));
      writeFileSync(file, both("Both, rewritten."));
      s = save(one, "From one, again.", { if_version: first });
      check(`a ${kind} is not replaced with the version of an older text`, s.err && s.v.version === second && on().includes("Both, rewritten."), JSON.stringify(s.v));
      s = save(two, "Two goes on.", { if_version: second });
      check(`a session that saves its ${kind} again needs only the version of its last answer`, !s.err && on().includes("Two goes on."), JSON.stringify(s.v));
      writeFileSync(file, both("Two goes on.\n\nTyped by hand."));
      s = save(two, "Two is done.", { if_version: s.v.version });
      check(`a line typed by hand into a ${kind} is not replaced either`, s.err && on().includes("Typed by hand."), JSON.stringify(s.v));
      // An editor saves after the check, before the write.
      const mk = fs.mkdirSync;
      try {
        fs.mkdirSync = ((p: string, options?: object) => {
          if (String(p).endsWith("2026-11-17-both")) writeFileSync(file, both("Saved in between."));
          return mk(p, options);
        }) as typeof fs.mkdirSync;
        syncBuiltinESMExports();
        s = save(two, "Two is done.", { if_version: s.v.version });
      } finally {
        fs.mkdirSync = mk;
        syncBuiltinESMExports();
      }
      check(`a ${kind} that changes between the check and the write is kept`, s.err && /^[0-9a-f]{12}$/.test(s.v.version) && on().includes("Saved in between."), JSON.stringify(s.v));
      rmSync(file);
      s = save(two, "New.", { if_version: first });
      check(`a ${kind} that is gone is written anew, whatever version is named`, !s.err && s.v.replaced === false, JSON.stringify(s.v));
      rmSync(file);
      try {
        fs.mkdirSync = ((p: string, options?: object) => {
          if (String(p).endsWith("2026-11-17-both")) writeFileSync(file, both("Made in between."));
          return mk(p, options);
        }) as typeof fs.mkdirSync;
        syncBuiltinESMExports();
        s = save(two, "New.");
      } finally {
        fs.mkdirSync = mk;
        syncBuiltinESMExports();
      }
      check(`a ${kind} that appears between the check and the write is kept`, s.err && on().includes("Made in between."), JSON.stringify(s.v));
      if (kind === "summary" || kind === "handoff") {
        writeFileSync(file, both("Of two."));
        const alone = { session_id: one, kind, content: `---\ntype: session\nsession_id: ${one}\n---\n\nReworded.\n` };
        s = res(saveOnce(lw, alone));
        const said = s.v.version;
        s = save(one, "Reworded.", { if_version: said });
        check(`doing what the refusal of a ${kind} without one of its sessions says works at once`, /^[0-9a-f]{12}$/.test(said) && !s.err && on().includes("Reworded."), JSON.stringify(s.v));
      }
    }
    rmSync(join(lw, folder), { recursive: true });
  }

  let r = res(writeSessionLog(lw, { session_id: sid, kind: "summary", content: lean() }, new Date("2026-11-19T10:00:00Z")));
  check("session_log_write files a session under its task's linked mission", !r.err && r.v.path === "content/missions/2026-11-16-review-x/sessions/2026-11-19-s-1234abcd/summary.md", JSON.stringify(r.v));
  const written = readFileSync(join(lw, r.v.path), "utf8");
  check("session_log_write adds session_id to the frontmatter", written.includes(`session_id: ${sid}`));
  r = res(writeSessionLog(lw, { session_id: sid, kind: "handoff", content: "---\ntype: session\n---\n# H\n" }));
  check("a second write for the session reuses its folder", !r.err && r.v.folder === "content/missions/2026-11-16-review-x/sessions/2026-11-19-s-1234abcd" && r.v.created === false, JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: sid, kind: "summary", content: lean(`\nuse ghp_${"B".repeat(36)} here\n`) }));
  check("a token in the text refuses the write, naming the rule and line, not the value", r.err && JSON.stringify(r.v).includes("token-github") && !JSON.stringify(r.v).includes("ghp_"), JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: sid, kind: "summary", content: lean('\nconfig: "password": "<redacted>" and api_key = abcdef123456\n') }));
  check("a credential-named key is a warning, a placeholder nothing", !r.err && (r.v.warnings ?? []).length === 1, JSON.stringify(r.v));
  {
    const ideas = (n: number) => lean(`\n\`\`\`yaml\nfriction-signals: []\nimprovement-candidates: ${JSON.stringify(Array.from({ length: n }, (_, i) => ({ title: `Idea ${i}`, summary: `About ${i}.`, layer: "core" })))}\n\`\`\`\n`);
    const say = (n: number) => res(saveOnce(lw, { session_id: "1234abcd-0000-1111-2222-333344449999", kind: "summary", content: ideas(n), dry_run: true }, new Date("2026-11-19T10:00:00Z")));
    const over = (v: { warnings?: string[] }) => (v.warnings ?? []).filter((w) => w.includes("over this week's limit"));
    check("an agent is told which of its ideas are over the weekly limit", !say(7).err && /^2 of the 7 .*held back, not lost/.test(over(say(7).v)[0] ?? ""), JSON.stringify(say(7).v));
    check("and nothing when all of them fit", !say(5).err && over(say(5).v).length === 0, JSON.stringify(say(5).v));
    const queue = join(lw, ".dodd", "proposals", "queue.json");
    mkdirSync(dirname(queue), { recursive: true });
    writeFileSync(queue, "not json");
    check("a damaged queue of ideas doesn't keep a log from being saved", !say(7).err && over(say(7).v).length === 0, JSON.stringify(say(7).v));
    writeFileSync(queue, JSON.stringify({ version: 1, seen: {}, items: [] }));
  }
  r = res(writeSessionLog(lw, { session_id: sid, kind: "summary", content: lean("\n```yaml\nfriction-signals:\n  - type: retry\n```\n") }));
  check("a lean summary failing schema 3 is refused with its errors", r.err && JSON.stringify(r.v).includes("what is required"), JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: sid, kind: "summary", content: "---\nsession_id: ffff0000-0000-1111-2222-333344445555\n---\n# x\n" }));
  check("a frontmatter naming another session is refused", r.err);
  r = res(writeSessionLog(lw, { session_id: "x", kind: "summary", content: lean() }));
  check("a bad session id is refused", r.err);
  r = res(writeSessionLog(lw, { session_id: sid, kind: "checkpoint", content: "# Checkpoint\n- decided x\n" }));
  check("a checkpoint goes to local .dodd/sessions/<id>/, never content/", !r.err && r.v.path === `.dodd/sessions/${sid}/checkpoint.md` && existsSync(join(lw, ".dodd", "sessions", sid, "checkpoint.md")), JSON.stringify(r.v));
  writeFileSync(join(lc, "tasks", "T-0901-dialog.md"), '---\nid: T-0901\ntitle: x\nlinks:\n  - "[[missions/2026-11-16-review-x]]"\n---\n');
  r = res(writeSessionLog(lw, { session_id: "d1a10900-0000-1111-2222-333344445555", kind: "summary", content: lean(), task: "T-0901" }, new Date("2026-11-19T10:00:00Z")));
  check("a task linked as the New task dialog writes it files the log under its mission", !r.err && r.v.folder === "content/missions/2026-11-16-review-x/sessions/2026-11-19-s-d1a10900", JSON.stringify(r.v));
  // Two sessions choose the same new folder: the second one finds it taken after it looked, and keeps both logs.
  const twin = "7e7e4444-0000-1111-2222-333344445555";
  const make = fs.mkdirSync;
  try {
    fs.mkdirSync = ((p: string, options?: object) => {
      if (String(p).endsWith("2026-11-19-same-topic") && !existsSync(p)) {
        make(p, { recursive: true });
        writeFileSync(join(p, "handoff.md"), "---\nsession_id: 9e9e4444-0000-1111-2222-333344445555\n---\n\nThe other session's.\n");
      }
      return make(p, options);
    }) as typeof fs.mkdirSync;
    syncBuiltinESMExports();
    r = res(writeSessionLog(lw, { session_id: twin, kind: "handoff", content: "# Mine\n", home: "missions/2026-11-16-review-x", slug: "same-topic", date: "2026-11-19" }));
  } finally {
    fs.mkdirSync = make;
    syncBuiltinESMExports();
  }
  const topic = join(lc, "missions", "2026-11-16-review-x", "sessions", "2026-11-19-same-topic");
  check("two sessions that take the same new folder at once both keep their log", !r.err && r.v.created === true && r.v.folder.endsWith("same-topic-2") &&
    readFileSync(join(topic, "handoff.md"), "utf8").includes("The other session's.") && readFileSync(join(`${topic}-2`, "handoff.md"), "utf8").includes("# Mine"), JSON.stringify(r.v));

  // The learnings first, then the handoff: one session, one folder. A folder with a real log of the session goes before one with learnings.
  const order = { session_id: "adad4444-0000-1111-2222-333344445555", content: "# Text\n", home: "missions/2026-11-16-review-x", slug: "order", date: "2026-11-19" };
  const learned = res(writeSessionLog(lw, { ...order, kind: "learnings" }));
  r = res(writeSessionLog(lw, { ...order, kind: "handoff" }));
  check("a session's second log goes into the folder of its learnings", !learned.err && !r.err && r.v.folder === learned.v.folder, JSON.stringify([learned.v, r.v]));
  const parted = join(lc, "missions", "2026-11-16-review-x", "sessions", "2026-11-19-order-2");
  mkdirSync(parted);
  fs.renameSync(join(lc, "missions", "2026-11-16-review-x", "sessions", "2026-11-19-order", "handoff.md"), join(parted, "handoff.md"));
  r = res(writeSessionLog(lw, { ...order, kind: "handoff" }));
  check("...and a folder that has its handoff goes before that", !r.err && r.v.folder.endsWith("2026-11-19-order-2") && r.v.replaced === true, JSON.stringify(r.v));

  // One save at a time. While another program holds the turn nothing is written; a broken lock doesn't keep a log out.
  const turnId = "acac4444-0000-1111-2222-333344445555", turn = { session_id: turnId, kind: "handoff" as const, content: "# Turn\n", home: "missions/2026-11-16-review-x", slug: "turn", date: "2026-11-19" };
  const turned = join(lc, "missions", "2026-11-16-review-x", "sessions", "2026-11-19-turn");
  r = res(withStoreWrite(join(lw, ".dodd"), "session log", () => writeSessionLog(lw, turn)));
  check("a save waits for its turn, and says so when it doesn't come", r.err && /in progress; try again/.test(r.v.error) && !existsSync(turned), JSON.stringify(r.v));
  const lockFile = join(lw, ".dodd", "run", "session-log-writes.sqlite");
  writeFileSync(lockFile, "This is no database. ".repeat(500));
  r = res(writeSessionLog(lw, turn));
  check("a damaged lock file doesn't keep a log from being saved, and the answer says so", !r.err && /take turns/.test(r.v.warnings?.[0]) && existsSync(join(turned, "handoff.md")), JSON.stringify(r.v));
  rmSync(lockFile);

  // A log with a long header, or saved with a byte-order mark, is found again: no second copy elsewhere.
  for (const [what, id, text] of [
    ["a long header", "aaaa1111-0000-1111-2222-333344445555", `---\ntype: session\ntags: [${Array.from({ length: 700 }, (_, i) => `a-topic-${i}`).join(", ")}]\nsession_id: aaaa1111-0000-1111-2222-333344445555\n---\n\n# Long\n`],
    ["a byte-order mark", "bbbb1111-0000-1111-2222-333344445555", "\uFEFF---\ntype: session\nsession_id: bbbb1111-0000-1111-2222-333344445555\n---\n\n# Marked\n"],
  ] as const) {
    const folder = `missions/2026-11-16-review-x/sessions/2026-11-18-${id.slice(0, 4)}`;
    mkdirSync(join(lc, folder), { recursive: true });
    writeFileSync(join(lc, folder, "handoff.md"), text);
    check(`a log with ${what} counts for its session`, missionsBySession(lc).has(id) && [...findSessionLogs(lc, { session_id: id })].length === 1);
    if (what === "a long header") {
      const long = text.replace("---\n\n#", "status: partial\nnext:\n  date: 2026-11-18\n  action: Go on here.\n---\n\n#");
      const next = res(writeSessionLog(lw, { session_id: id, kind: "handoff", content: long }));
      check("...and its next step is saved and found", !next.err && [...findSessionLogs(lc, { session_id: id })][0]?.next?.action === "Go on here.", JSON.stringify(next.v));
    }
    r = res(writeSessionLog(lw, { session_id: id, kind: "summary", content: lean() }));
    check(`...and its next log goes beside it`, !r.err && r.v.folder === `content/${folder}`, JSON.stringify(r.v));
    r = res(writeSessionLog(lw, { session_id: id, kind: "handoff", content: `\uFEFF${lean()}` }));
    check(`...and replaces it`, !r.err && r.v.replaced === true && readFileSync(join(lc, folder, "handoff.md"), "utf8").startsWith("---\n"), JSON.stringify(r.v));
  }

  const other = "9999abcd-0000-1111-2222-333344445555";
  r = res(writeSessionLog(lw, { session_id: other, kind: "summary", content: lean(), home: "missions/../../etc" }));
  check("a home outside the session roots is refused", r.err, JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: other, kind: "summary", content: lean(), dry_run: true }, new Date("2026-11-19T10:00:00Z")));
  check("no task and no parent: the general mission, and a dry run writes nothing", !r.err && r.v.dry_run && r.v.path === "content/missions/general/sessions/2026-11-19-s-9999abcd/summary.md" && !existsSync(join(lw, r.v.path)) && !existsSync(join(lc, "missions", "general")), JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: other, kind: "summary", content: lean(), slug: "My Fix!" }, new Date("2026-11-19T10:00:00Z")));
  check("a slug names the new folder", !r.err && r.v.path === "content/missions/general/sessions/2026-11-19-my-fix/summary.md", JSON.stringify(r.v));
  check("the first general log creates the general mission's README", r.v.created_mission === "content/missions/general/README.md" && /^type: mission$/m.test(readFileSync(join(lc, "missions", "general", "README.md"), "utf8")), JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: "8888abcd-0000-1111-2222-333344445555", kind: "summary", content: lean(), home: "missions/no-such-mission" }));
  check("a named mission that does not exist is refused", r.err, JSON.stringify(r.v));

  // A named home is never replaced by a folder that records the session somewhere else.
  mkdirSync(join(lc, "missions", "remote"), { recursive: true });
  const kept = "content/missions/2026-11-16-review-x/sessions/2026-11-19-s-1234abcd/summary.md";
  const before = readFileSync(join(lw, kept), "utf8");
  for (const kind of ["summary", "handoff"] as const) {
    r = res(writeSessionLog(lw, { session_id: sid, kind, content: lean("\nanother text\n"), home: "missions/remote" }));
    check(`a ${kind} for another home than the session's folder is refused, naming the folder and saying to carry over its content`, r.err && r.v.session_folder === "content/missions/2026-11-16-review-x/sessions/2026-11-19-s-1234abcd" && /carry over its content/.test(r.v.error), JSON.stringify(r.v));
  }
  check("the refused writes changed nothing in either mission", readFileSync(join(lw, kept), "utf8") === before && !existsSync(join(lc, "missions", "remote", "sessions")));
  r = res(writeSessionLog(lw, { session_id: sid, kind: "summary", content: lean(), home: "not-a-home" }));
  check("a home that is not missions/<m> is refused also when the session has a folder", r.err && readFileSync(join(lw, kept), "utf8") === before, JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: sid, kind: "summary", content: lean(), home: "content/missions/2026-11-16-review-x/" }));
  check("naming the home the session already has reuses its folder", !r.err && r.v.path === kept && r.v.replaced === true, JSON.stringify(r.v));
  const far = "7777abcd-0000-1111-2222-333344445555";
  r = res(writeSessionLog(lw, { session_id: far, kind: "summary", content: lean(), home: "missions/remote", slug: "first" }, new Date("2026-11-19T10:00:00Z")));
  check("a new session goes to the home it names", !r.err && r.v.path === "content/missions/remote/sessions/2026-11-19-first/summary.md", JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: far, kind: "handoff", content: lean(), home: "missions/remote" }));
  check("and its next log joins that folder", !r.err && r.v.folder === "content/missions/remote/sessions/2026-11-19-first" && r.v.created === false, JSON.stringify(r.v));

  // The real path stays where the log belongs: no link on the way, inside content/ or out of it.
  const outside = join(lw, "outside");
  mkdirSync(join(outside, "sessions"), { recursive: true });
  const linkTo = (target: string, ...at: string[]) => { mkdirSync(dirname(join(lc, ...at)), { recursive: true }); symlinkSync(target, join(lc, ...at), "junction"); };
  linkTo(outside, "missions", "linked");
  linkTo(outside, "missions", "linked-sessions", "sessions");
  linkTo(join(lc, "missions", "remote"), "missions", "linked-inside");
  linkTo(join(lw, "nowhere"), "missions", "dangling", "sessions");
  for (const [home, link] of [["linked", "missions/linked"], ["linked-sessions", "missions/linked-sessions/sessions"], ["linked-inside", "missions/linked-inside"], ["dangling", "missions/dangling/sessions"]]) {
    for (const dry_run of [true, false]) {
      r = res(writeSessionLog(lw, { session_id: "6666abcd-0000-1111-2222-333344445555", kind: "summary", content: lean(), home: `missions/${home}`, dry_run }));
      check(`a log through the link ${link} is refused${dry_run ? " in a dry run" : ""}`, r.err && r.v.link === `content/${link}`, JSON.stringify(r.v));
    }
  }
  // A folder recorded behind a link is not reused either.
  mkdirSync(join(outside, "old"));
  writeFileSync(join(outside, "old", "summary.md"), "---\nsession_id: 5555abcd-0000-1111-2222-333344445555\n---\n# Old\n");
  r = res(writeSessionLog(lw, { session_id: "5555abcd-0000-1111-2222-333344445555", kind: "summary", content: lean() }));
  check("a session folder reached through a link is not written to", r.err && readFileSync(join(outside, "old", "summary.md"), "utf8").includes("# Old"), JSON.stringify(r.v));
  check("nothing was written outside content/ or through the inner link", readdirSync(outside).sort().join() === "old,sessions" && readdirSync(join(outside, "sessions")).length === 0 && readdirSync(join(outside, "old")).join() === "summary.md" && readdirSync(join(lc, "missions", "remote", "sessions")).join() === "2026-11-19-first" && !existsSync(join(lw, "nowhere")));
  // A shared summary or handoff is replaced only by a text that names every session in it.
  const [a1, a2, a3] = ["aaaa0001-0000-1111-2222-333344445555", "aaaa0002-0000-1111-2222-333344445555", "aaaa0003-0000-1111-2222-333344445555"];
  const covers = (rows: string, body: string) => `---\ntype: session\n${rows}---\n\n# Shared\n\n${body}\n`;
  const sharedDir = "content/missions/remote/sessions/2026-11-19-shared";
  mkdirSync(join(lw, sharedDir), { recursive: true });
  const sharedText = covers(`session_ids: [${a1}, ${a2}, ${a3}]\n`, "Work of three sessions.");
  for (const kind of ["summary", "handoff"] as const) {
    const file = join(lw, sharedDir, `${kind}.md`);
    writeFileSync(file, sharedText);
    for (const dry_run of [true, false]) {
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_ids: [${a1}, ${a2}]\n`, "Only mine."), dry_run }));
      check(`a ${kind} that leaves out a session of the file is refused, naming the file and the id${dry_run ? " in a dry run" : ""}`,
        r.err && r.v.file === `${sharedDir}/${kind}.md` && JSON.stringify(r.v.missing_sessions) === JSON.stringify([a3]) && /carry over/.test(r.v.error) && readFileSync(file, "utf8") === sharedText, JSON.stringify(r.v));
    }
    r = res(writeSessionLog(lw, { session_id: a2, kind, content: covers("", "Only mine, no ids.") }));
    check(`a ${kind} with no id of its own cannot replace a shared one either`, r.err && r.v.missing_sessions.join() === [a1, a3].join() && readFileSync(file, "utf8") === sharedText, JSON.stringify(r.v));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_ids:\n  - ${a1}\n  - ${a2}\n  - ${a3}\n`, "Rewritten by the coordinator.") }));
    check(`a ${kind} naming all its sessions is rewritten`, !r.err && r.v.replaced === true && readFileSync(file, "utf8").includes("coordinator"), JSON.stringify(r.v));
    // A list written without indent is still read.
    writeFileSync(file, covers(`session_id: ${a1}\nsession_ids:\n- ${a1}\n- ${a2}\n`, "Two."));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_id: ${a1}\n`, "Only mine.") }));
    check(`a ${kind} keeps the sessions of a list written without indent`, r.err && r.v.missing_sessions?.join() === a2, JSON.stringify(r.v));
    // The new text may write its list in any form YAML allows.
    for (const [form, rows] of Object.entries({
      "without indent": `session_ids:\n- ${a1}\n- ${a2}\n`,
      "over several lines": `session_ids: [${a1},\n  ${a2}]\n`,
      "with comments": `session_ids:\n  - ${a1} # me\n  - ${a2} # the other\n`,
    })) {
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(rows, "Both, rewritten.") }));
      check(`a ${kind} naming all its sessions in a list ${form} is accepted`, !r.err && readFileSync(file, "utf8").includes("Both, rewritten."), JSON.stringify(r.v));
    }
    // The list cannot be read in full: the old text has to stay.
    for (const [form, rows] of Object.entries({
      "broken YAML and a list without indent": `title: Fix: x\nsession_id: ${a1}\nsession_ids:\n- ${a1}\n- ${a2}\n`,
      "broken YAML and a list over several lines": `title: Fix: x\nsession_ids: [${a1},\n  ${a2}]\n`,
      "entries that are not plain ids": `session_id: ${a1}\nsession_ids:\n  - id: ${a2}\n`,
    })) {
      const half = covers(rows, "Notes of two.");
      writeFileSync(file, half);
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_id: ${a1}\n`, "Only mine.") }));
      check(`a ${kind} with ${form} is not replaced without its text`, r.err && readFileSync(file, "utf8") === half, JSON.stringify(r.v));
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_ids: [${a1}, ${a2}]\n`, `${half}\nAnd mine.`) }));
      check(`and with its whole text it is`, !r.err && readFileSync(file, "utf8").includes("And mine."), JSON.stringify(r.v));
    }
    writeFileSync(file, covers(`title: Fix: x\nsession_id: ${a1}\n`, "Mine alone."));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_id: ${a1}\n`, "Mine again.") }));
    check(`a ${kind} with broken YAML that plainly names only this session is rewritten`, !r.err, JSON.stringify(r.v));
    // A file that opens with a rule has no frontmatter: what stands between two rules is text.
    const ruled = "---\n---\n\nKeep me.\n\n---\n\nThe end.\n";
    writeFileSync(file, ruled);
    writeFileSync(join(lw, sharedDir, "interaction-log.md"), covers(`session_id: ${a1}\n`, "x"));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers("", "The end.") }));
    check(`a ${kind} that opens with a rule keeps the text between its rules`, r.err && readFileSync(file, "utf8") === ruled, JSON.stringify(r.v));
    // No id can be read: only a text that keeps the whole body may replace it.
    const unnamed = "---\r\ntype: session\r\n---\r\n\r\n# Old\r\n\r\nSomebody's notes.\r\n";
    writeFileSync(file, unnamed);
    writeFileSync(join(lw, sharedDir, "interaction-log.md"), covers(`session_id: ${a1}\n`, "x"));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers("", "A new text.") }));
    check(`a ${kind} whose sessions cannot be read is not replaced by a text without its body`, r.err && r.v.file === `${sharedDir}/${kind}.md` && readFileSync(file, "utf8") === unnamed, JSON.stringify(r.v));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers("", "# Old\n\nSomebody's notes.\n\nAnd mine.") }));
    check(`and a text that keeps its body replaces it`, !r.err && readFileSync(file, "utf8").includes("And mine."), JSON.stringify(r.v));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers("", "A log only this session is named in.") }));
    check(`a ${kind} only this session is named in is rewritten`, !r.err && r.v.replaced === true, JSON.stringify(r.v));
    // The caller's own id is read in the whole frontmatter, in any list form.
    writeFileSync(file, sharedText);
    const pastHead = `notes: "${"x".repeat(2100)}"\nsession_ids: [${a2}, ${a3}]\n`;
    for (const dry_run of [true, false]) {
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(pastHead, "Without me."), dry_run }));
      check(`a ${kind} whose list past 2000 characters leaves out the caller is refused${dry_run ? " in a dry run" : ""}`, r.err && /names another session/.test(r.v.error) && readFileSync(file, "utf8") === sharedText, JSON.stringify(r.v));
    }
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_ids: [${a2},\n  ${a3},\n  ${a1}]\n`, "All three.") }));
    check(`a ${kind} naming the caller further down a list over several lines is accepted, with a row every reader sees`, !r.err && readFileSync(file, "utf8").startsWith(`---\nsession_id: ${a1}\n`), JSON.stringify(r.v));
    writeFileSync(file, covers(`session_id: ${a1}\n`, "Mine."));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_id:\n- ${a1}\n`, "A list under the single key.") }));
    check(`a ${kind} listing the caller under session_id gets no second session_id key`, !r.err && readFileSync(file, "utf8").startsWith(`---\nsession_ids: [${a1}]\ntype: session\nsession_id:\n`), JSON.stringify(r.v));
    // Both keys are taken and the caller stands in neither, or only where YAML alone finds it.
    const mine = readFileSync(file, "utf8");
    for (const [form, rows] of Object.entries({
      "both id keys empty": "session_id:\nsession_ids: []\n",
      "the caller only in a list without indent": `session_id: ${a2}\nsession_ids:\n- ${a2}\n- ${a1}\n`,
    })) {
      for (const dry_run of [true, false]) {
        r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(rows, "Who am I?"), dry_run }));
        check(`a ${kind} with ${form} is refused, saying which row to add${dry_run ? " in a dry run" : ""}`, r.err && r.v.error.includes(`session_id: ${a1}`) && readFileSync(file, "utf8") === mine, JSON.stringify(r.v));
      }
    }
    // A text that opens with a rule: closed or not, the caller can be read and the text stays.
    rmSync(file);
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: "---\n\nNo second rule.\n" }));
    check(`a ${kind} that opens with a rule nothing closes gets frontmatter above it`, !r.err && readFileSync(file, "utf8") === `---\nsession_id: ${a1}\n---\n\n---\n\nNo second rule.\n`, JSON.stringify(r.v));
    rmSync(file);
    const prose = "---\nSome words.\n---\n\nMore words.\n";
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: prose }));
    r = res(saveOnce(lw, { session_id: a1, kind, content: `${prose}\nAnd an addition.\n` }));
    check(`a ${kind} that opens with prose between rules can be sent again with an addition`, !r.err && ["Some words.", "More words.", "And an addition."].every((x) => readFileSync(file, "utf8").includes(x)), JSON.stringify(r.v));
    // Broken YAML: any other row that can name a session makes the list incomplete.
    for (const [form, rows] of Object.entries({
      "an indented key": `session_id: ${a1}\ntitle: Fix: x\n  session_id: ${a2}\n`,
      "a quoted key": `title: Fix: x\nsession_id: ${a1}\n"session_id": ${a2}\n`,
      "a spaced colon": `title: Fix: x\nsession_id: ${a1}\nsession_ids : [${a2}]\n`,
      "list rows below an inline id": `title: Fix: x\nsession_id: ${a1}\n\n  - ${a2}\n`,
      "list rows without indent below an inline id": `title: Fix: x\nsession_ids: ${a1}\n# others\n- ${a2}\n`,
    })) {
      const hidden = covers(rows, "Notes of two.");
      writeFileSync(file, hidden);
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_id: ${a1}\n`, "Only mine.") }));
      check(`a ${kind} with broken YAML and a second session under ${form} is not replaced without its text`, r.err && readFileSync(file, "utf8") === hidden, JSON.stringify(r.v));
    }
    writeFileSync(file, covers(`title: Fix: x\nsession_id: ${a1}\ndate: 2026-11-19\n`, "Mine alone."));
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_id: ${a1}\n`, "Mine again.") }));
    check(`a ${kind} with broken YAML and one plain row of the caller is rewritten without the old text`, !r.err && !readFileSync(file, "utf8").includes("Mine alone."), JSON.stringify(r.v));
    // Frontmatter that cannot be read: what the refusal asks for is accepted.
    const broken = "---\ntitle: Fix: x\n---\n\n# Old\n\nSomebody's notes.\n";
    writeFileSync(file, broken);
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers("", "Only mine.") }));
    check(`the refusal of a ${kind} with unreadable frontmatter asks for new frontmatter above the old text`, r.err && /new frontmatter first/.test(r.v.error) && /whole text/.test(r.v.error) && readFileSync(file, "utf8") === broken, JSON.stringify(r.v));
    for (const dry_run of [true, false]) {
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: `${broken}\nAnd mine.\n`, dry_run }));
      check(`a ${kind} that sends the unreadable old text first and adds to it is accepted${dry_run ? " in a dry run" : ""}`, !r.err, JSON.stringify(r.v));
    }
    check(`and every old line of that ${kind} is still there`, readFileSync(file, "utf8") === `---\nsession_id: ${a1}\n${broken.slice(4)}\nAnd mine.\n`);
    writeFileSync(file, broken);
    r = res(writeSessionLog(lw, { session_id: a1, kind, content: `---\ntype: session\nschema: 3\nharness: claude-code\ndate: 2026-11-19\nstatus: complete\nsession_ids: [${a1}]\n---\n\n${broken}\nAnd mine.\n` }));
    check(`a ${kind} with new schema 3 frontmatter above the unreadable old text is accepted`, !r.err && readFileSync(file, "utf8").includes(broken), JSON.stringify(r.v));
  }
  // A header above the limit (100,000 characters when written out) can't be checked, so it is not written.
  const notes = (chars: number) => `note: &n ${"n".repeat(chars)}\nnotes: [${Array(80).fill("*n").join(", ")}]\n`;
  for (const kind of ["summary", "handoff", "interaction-log", "learnings"] as const) {
    const file = join(lw, sharedDir, `${kind}.md`);
    const mine = covers(`session_id: ${a1}\n`, "Mine.");
    writeFileSync(file, mine);
    // The last one is just under the limit until the session's row is added.
    for (const [name, rows] of [["above the limit", `session_id: ${a1}\n${notes(1300)}`], ["above it, without a session", `schema: 3\n${notes(1300)}`], ["just under it", `fill: ${"f".repeat(480)}\n${notes(1225)}`]]) {
      for (const dry_run of [true, false]) {
        r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(rows, "New."), home: "missions/remote", dry_run }));
        check(`a ${kind} with a header ${name} is refused with the reason${dry_run ? " in a dry run" : ""}`, r.err && /frontmatter.*too large/.test(r.v.error) && readFileSync(file, "utf8") === mine, JSON.stringify(r.v).slice(0, 300));
      }
    }
  }
  // A log that is there with such a header is not replaced: by none of the four kinds, and a dry run says so, too.
  for (const kind of ["summary", "handoff", "interaction-log", "learnings"] as const) {
    const file = join(lw, sharedDir, `${kind}.md`);
    for (const [name, mark] of [["", ""], [" behind a byte order mark", String.fromCharCode(0xfeff)]]) {
      const large = mark + covers(`session_id: ${a1}\n${notes(1300)}`, "Kept.");
      writeFileSync(file, large);
      for (const dry_run of [true, false]) {
        r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_id: ${a1}\n`, "New."), home: "missions/remote", dry_run }));
        check(`a ${kind} that is there with a header above the limit${name} is not replaced${dry_run ? ", as a dry run says" : ""}`, r.err && /there.*too large.*nothing was changed/i.test(r.v.error) && readFileSync(file).equals(Buffer.from(large)), JSON.stringify(r.v).slice(0, 300));
      }
    }
    // Only the size is a reason: a small header that is no valid YAML is taken and replaced as before.
    for (const [name, rows] of [["names a value that is not there", "goal: *soon"], ["repeats a small value often", `a: &a x\nb: [${Array(120).fill("*a").join(", ")}]`], ["is broken", "goal: a: b"]]) {
      const odd = covers(`session_id: ${a1}\n${rows}\n`, "Odd.");
      writeFileSync(file, covers(`session_id: ${a1}\n`, "Mine."));
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: odd, home: "missions/remote" }));
      check(`a ${kind} whose small header ${name} is written`, !r.err && readFileSync(file, "utf8") === odd, JSON.stringify(r.v).slice(0, 300));
      r = res(writeSessionLog(lw, { session_id: a1, kind, content: covers(`session_id: ${a1}\n`, "Mine."), home: "missions/remote" }));
      check(`and is replaced as before`, !r.err && r.v.replaced === true && readFileSync(file, "utf8") === covers(`session_id: ${a1}\n`, "Mine."), JSON.stringify(r.v).slice(0, 300));
    }
  }
  const many = Array.from({ length: 60 }, (_, i) => `cccc${String(i).padStart(4, "0")}-0000-1111-2222-333344445555`);
  r = res(writeSessionLog(lw, { session_id: a1, kind: "summary", content: covers(`session_id: ${a1}\nsession_ids: [${many.join(", ")}]\n`, "Many.") }));
  check("a long list of sessions gets no second session_id row", !r.err && readFileSync(join(lw, sharedDir, "summary.md"), "utf8").match(/^session_id:/gm)?.length === 1, JSON.stringify(r.v));
  writeFileSync(join(lw, sharedDir, "interaction-log.md"), covers(`session_id: ${a2}\n`, "x"));
  r = res(writeSessionLog(lw, { session_id: a1, kind: "interaction-log", content: covers(`session_ids: [${a1}, ${a2}]\n`, "y") }));
  check("another session's interaction log is still not replaced, whatever the new text names", r.err && readFileSync(join(lw, sharedDir, "interaction-log.md"), "utf8").includes(`session_id: ${a2}`), JSON.stringify(r.v));

  // A mission whose sessions/ is a link records the session: naming another mission works.
  const behind = "bbbb0001-0000-1111-2222-333344445555";
  mkdirSync(join(outside, "behind"));
  writeFileSync(join(outside, "behind", "summary.md"), `---\nsession_id: ${behind}\n---\n# Behind\n`);
  r = res(writeSessionLog(lw, { session_id: behind, kind: "summary", content: lean() }));
  check("a record behind a linked sessions/ is refused, saying what to do", r.err && r.v.link === "content/missions/linked-sessions/sessions" && /as `home`/.test(r.v.error), JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: behind, kind: "summary", content: lean(), home: "missions/remote", slug: "behind" }, new Date("2026-11-19T10:00:00Z")));
  check("and naming a mission without a link then works", !r.err && r.v.path === "content/missions/remote/sessions/2026-11-19-behind/summary.md", JSON.stringify(r.v));
  r = res(writeSessionLog(lw, { session_id: behind, kind: "handoff", content: lean() }));
  check("after which the real folder is found before the linked one", !r.err && r.v.folder === "content/missions/remote/sessions/2026-11-19-behind", JSON.stringify(r.v));
  rmSync(join(outside, "behind"), { recursive: true });
  // An alias that sorts before the real folder does not hide it.
  const aliased = "bbbb0002-0000-1111-2222-333344445555";
  linkTo(join(lc, "missions", "remote", "sessions"), "missions", "alias", "sessions");
  r = res(writeSessionLog(lw, { session_id: aliased, kind: "summary", content: lean(), home: "missions/remote", slug: "aliased" }, new Date("2026-11-19T10:00:00Z")));
  r = res(writeSessionLog(lw, { session_id: aliased, kind: "handoff", content: lean() }));
  check("a real session folder wins over an alias that sorts first", !r.err && r.v.folder === "content/missions/remote/sessions/2026-11-19-aliased", JSON.stringify(r.v));
  rmSync(join(lc, "missions", "alias"), { recursive: true });

  // A link in place of the log file itself: another mission would not help, so say what does.
  linkTo(outside, "missions", "remote", "sessions", "2026-11-19-behind", "learnings.md");
  r = res(writeSessionLog(lw, { session_id: behind, kind: "learnings", content: "# L\n" }));
  check("a linked log file is refused, saying to replace it", r.err && r.v.link === "content/missions/remote/sessions/2026-11-19-behind/learnings.md" && /linked file/.test(r.v.error), JSON.stringify(r.v));

  // Another letter case names the same mission where the file system says so.
  if (existsSync(join(lc, "missions", "REMOTE"))) {
    const cased = "bbbb0003-0000-1111-2222-333344445555";
    for (const kind of ["summary", "handoff"] as const) {
      r = res(writeSessionLog(lw, { session_id: cased, kind, content: lean(), home: "missions/Remote", slug: "cased" }, new Date("2026-11-19T10:00:00Z")));
      check(`a ${kind} for a home in another letter case goes to the folder under its own name`, !r.err && r.v.folder === "content/missions/remote/sessions/2026-11-19-cased", JSON.stringify(r.v));
    }
  }
  // On Windows a stream suffix or a short name reaches a folder that is not a link.
  if (process.platform === "win32") {
    mkdirSync(join(lc, "missions", "long mission name"));
    const odd = ["remote::$INDEX_ALLOCATION", "LONGMI~1"].filter((name) => existsSync(join(lc, "missions", name)));
    for (const name of odd) {
      r = res(writeSessionLog(lw, { session_id: "bbbb0004-0000-1111-2222-333344445555", kind: "summary", content: lean(), home: `missions/${name}` }));
      check(`${name} is refused for its name, not as a link`, r.err && r.v.name === `content/missions/${name}` && r.v.link === undefined && !/a link/.test(r.v.error), JSON.stringify(r.v));
    }
  }
  // The workspace's content/ itself may be a link.
  const moved = mkdtempSync(join(tmpdir(), "dodd-mcp-log-"));
  symlinkSync(lc, join(moved, "content"), "junction");
  r = res(writeSessionLog(moved, { session_id: far, kind: "learnings", content: "# L\n" }));
  check("a workspace whose content/ is itself a link still works", !r.err && existsSync(join(lc, "missions", "remote", "sessions", "2026-11-19-first", "learnings.md")), JSON.stringify(r.v));
  rmSync(moved, { recursive: true, force: true });
  rmSync(lw, { recursive: true, force: true });
}

// --- continuity across independently initialized MCP clients ---
{
  const root = mkdtempSync(join(tmpdir(), "dodd-mcp-continuity-"));
  const context = { contentDir: join(root, "content"), stateDir: join(root, ".dodd") };
  const put = (path: string, text: string) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const connect = async (harness: string) => {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createDoddServer(context, { harness });
    const client = new Client({ name: harness, version: "0" });
    await server.connect(st);
    await client.connect(ct);
    return client;
  };
  const completed = "11110000-0000-4000-8000-000000000000";
  const blocked = "22220000-0000-4000-8000-000000000000";
  const legacy = "33330000-0000-4000-8000-000000000000";
  const absent = "44440000-0000-4000-8000-000000000000";
  const proof = "content/missions/example/evidence/check.md";
  const date = "2026-11-19";
  const action = "Check whether the approval arrived.";
  const next = (date: string, action: string, refs: string[]) =>
    `next:\n  date: ${date}\n  action: ${JSON.stringify(action)}\n  evidence: ${JSON.stringify(refs)}\n`;
  const log = (meta: string) => `---\ntype: session\nschema: 3\ndate: ${date}\n${meta}---\n\n# Handoff\n\nPrivate session prose marker.\n`;
  try {
    put(proof, "Synthetic check evidence");
    put("outside/aliased/summary.md", log(`session_id: ${absent}\nstatus: blocked\n`));
    const alias = "content/alias/aliased/summary.md";
    mkdirSync(join(root, "content", "missions", "aliased"), { recursive: true });
    symlinkSync(join(root, "outside"), join(root, "content", "missions", "aliased", "sessions"), "junction");
    symlinkSync(join(root, "outside"), join(root, "content", "alias"), "junction");
    mkdirSync(join(root, "content", "missions", "current"), { recursive: true });
    put("content/missions/example/sessions/legacy/summary.md", `---\nantigravity_session: ${legacy}\nstatus: partial\n---\n# Old summary\n`);
    const producer = await connect("codex");
    const write = (id: string, content: string) => producer.callTool({
      name: "session_log_write",
      arguments: { session_id: id, kind: "summary", date, content, home: "missions/current" },
    });
    let doneFile: string;
    let blockedFile: string;
    try {
      doneFile = body(await write(completed, log("harness: claude-code\nstatus: complete\n"))).path;
      blockedFile = body(await write(blocked, log(
        "harness: codex\nprovider_instance: work\nstatus: blocked\n" + next(date, action, [proof]),
      ))).path;
      const before = typeof blockedFile === "string" ? readFileSync(join(root, blockedFile), "utf8") : "";
      const rejected = [];
      for (const invalid of [
        next("2026-02-30", action, [proof]),
        next(date, action, ["content/../outside.md"]),
        next(date, action, ["/outside.md"]),
        next(date, action, ["content/missing.md"]),
        next(date, action, [alias]),
        next(date, action.repeat(20), [proof]),
        next(date, "Inspect /outside/config first.", [proof]),
        'provider_instance: "../home"\n',
      ]) {
        rejected.push((await write(blocked, log(invalid))).isError === true);
      }
      check("session_log_write rejects invalid continuation metadata without replacing the saved summary",
        rejected.every(Boolean) && !!before && readFileSync(join(root, blockedFile), "utf8") === before,
        JSON.stringify(rejected));
      // Through the tool as an agent calls it: the version it is told is taken.
      const again = (more: object) => producer.callTool({ name: "session_log_write", arguments: { session_id: blocked, kind: "summary", content: before.replace("# Handoff", "# Reworded"), ...more } });
      const told = await again({});
      const saved = await again({ if_version: body(told).version });
      check("an agent that saves again with the version from the refusal is let through", told.isError === true && !saved.isError && readFileSync(join(root, blockedFile), "utf8").includes("# Reworded"), JSON.stringify([body(told), body(saved)]));
      writeFileSync(join(root, blockedFile), before);
    } finally {
      await producer.close();
    }
    const longAction = '"\\'.repeat(50);
    const longRefs = Array.from({ length: 4 }, (_, i) => `content/missions/example/evidence/${"a".repeat(185)}-${i}.md`);
    for (const ref of longRefs) put(ref, "Synthetic check evidence");
    for (let i = 0; i < 6; i++) {
      put(`content/missions/example/sessions/2026-11-20-import-${i}/summary.md`, log(
        `session_id: ${blocked}\nharness: codex\nprovider_instance: import-${i}\nstatus: blocked\n` + next(date, longAction, longRefs),
      ));
    }
    put("content/missions/example/sessions/manually-edited/summary.md", log(
      `session_id: ${legacy}\nharness: antigravity\nprovider_instance: review\nstatus: blocked\n` +
        next(date, action, [proof, alias, "../outside.md", "content/missing.md"]),
    ));
    put("content/missions/example/sessions/wrapper/handoff.md", log(`session_id: ${legacy}\nharness: t3-code\n`));
    put("content/missions/example/sessions/wrapper/summary.md", log(`codex_session: ${absent}\nstatus: complete\n`));
    const consumer = await connect("antigravity");
    try {
      const find = (session_id: string, filters: Record<string, string> = {}) => consumer.callTool({
        name: "session_find", arguments: { session_id, ...filters },
      });
      const done = body(await find(completed));
      check("a new MCP client resolves the completed session by exact id",
        done.session_id === completed && done.matches?.length === 1 && done.matches[0].path === doneFile &&
          done.matches[0].status === "complete" && done.matches[0].harness === "claude-code" && !done.matches[0].next,
        JSON.stringify(done));
      const waiting = body(await find(blocked, { harness: "codex", provider_instance: "work" }));
      check("a new MCP client resumes the blocked session from durable dated metadata and verified evidence",
        waiting.native_transcript === "unsupported" && waiting.matches?.length === 1 &&
          waiting.matches[0].path === blockedFile && waiting.matches[0].status === "blocked" &&
          waiting.matches[0].provider_instance === "work" &&
          JSON.stringify(waiting.matches[0].next) === JSON.stringify({ date, action, evidence: [proof] }),
        JSON.stringify(waiting));
      const old = body(await find(legacy, { harness: "antigravity" }));
      check("legacy and edited summaries remain readable with per-record metadata and valid evidence only",
        old.matches?.some((row: any) => row.path.endsWith("legacy/summary.md") && row.harness === "antigravity" && row.status === "partial") &&
          old.matches?.some((row: any) => row.provider_instance === "review" && JSON.stringify(row.next?.evidence) === JSON.stringify([proof])),
        JSON.stringify(old));
      const wrapper = body(await find(legacy));
      check("an uncorrelated wrapper points to its own handoff",
        wrapper.matches?.some((row: any) => row.path.endsWith("wrapper/handoff.md") && !row.harness && !row.status),
        JSON.stringify(wrapper));
      const missing = body(await find("55550000-0000-4000-8000-000000000000"));
      const localOnly = body(await find(absent));
      check("missing workspace logs are explicit and filesystem aliases cannot supply a match",
        missing.matches?.length === 0 && missing.native_transcript === "unsupported" &&
          localOnly.matches?.length === 1 && localOnly.matches[0].path.endsWith("wrapper/summary.md"),
        JSON.stringify({ missing, localOnly }));
      const many = await find(blocked);
      const manyRows = body(many);
      const serialized = JSON.stringify(many);
      check("registered session_find caps the serialized result including JSON escapes and reports additional matches",
        serialized.length <= 4000 && manyRows.matches?.length === 2 && manyRows.more === true &&
          manyRows.matches.every((row: any) => row.next?.action === longAction && row.next.evidence.length === 4) &&
          !serialized.includes("Private session prose marker") && !serialized.includes(root) &&
          JSON.stringify(body(await find(blocked))) === JSON.stringify(manyRows),
        String(serialized.length));

      // task_get gives each linked session its own harness's command, from the worker, its log or its presence.
      const loggedOther = "66660000-0000-4000-8000-000000000006"; // its log names an agent Dodd has no command for
      put("content/missions/example/sessions/unsupported/summary.md", log(`session_id: ${loggedOther}\nharness: grok\nstatus: complete\n`));
      const [worker, noted, unrecorded, unknownV7, other] = [
        "66660000-0000-4000-8000-000000000001", "66660000-0000-4000-8000-000000000002", "66660000-0000-4000-8000-000000000003",
        "01977777-0000-7000-8000-000000000004", "66660000-0000-4000-8000-000000000005"];
      const presence = (session: string, harness: string) => put(`.dodd/presence/${session}.json`, JSON.stringify({ session, harness, lastSeen: "2026-11-19T10:00:00.000Z" }));
      presence(noted, "codex");
      presence(other, "grok");
      const made = body(await consumer.callTool({ name: "task_create", arguments: {
        title: "Sessions of several harnesses", sessions: [completed, blocked, legacy, worker, noted, unrecorded, unknownV7, other, loggedOther],
        worker: { session: worker, harness: "codex" } } }));
      const opened = body(await consumer.callTool({ name: "task_get", arguments: { id: made.id } }));
      check("task_get names the resume command of each session's own harness",
        JSON.stringify(opened.resume) === JSON.stringify([
          `claude --resume ${completed}`, `codex resume ${blocked}`, `agy --resume ${legacy}`, `codex resume ${worker}`,
          `codex resume ${noted}`, `claude --resume ${unrecorded}`]),
        JSON.stringify(opened.resume));
      check("...and lists the sessions whose command is not known instead of guessing one",
        JSON.stringify(opened.resume_unknown) === JSON.stringify([unknownV7, other, loggedOther]), JSON.stringify(opened.resume_unknown));
      // A session linked over another agent's connection is that agent's, also when the call doesn't say so.
      const linked = "66660000-0000-4000-8000-000000000007";
      const own = body(await consumer.callTool({ name: "task_create", arguments: { title: "Linked over a connection" } }));
      for (const id of [own.id, made.id]) await consumer.callTool({ name: "task_link_session", arguments: { id, session_id: linked } });
      const [relinked, held] = [body(await consumer.callTool({ name: "task_get", arguments: { id: own.id } })), body(await consumer.callTool({ name: "task_get", arguments: { id: made.id } }))];
      check("a session linked over Antigravity's connection gets Antigravity's command", relinked.resume.includes(`agy --resume ${linked}`), JSON.stringify(relinked.resume));

      check("...and doesn't take the task, or the command, from the session at work on it", held.worker?.session === worker && held.resume.includes(`codex resume ${worker}`), JSON.stringify([held.worker, held.resume]));

      // The connection of one agent may link a session of another: its record stays, and so does its command.
      const claudes = "66660000-0000-4000-8000-000000000009";
      await consumer.callTool({ name: "task_link_session", arguments: { id: made.id, session_id: claudes, harness: "claude-code" } });
      await consumer.callTool({ name: "task_link_session", arguments: { id: made.id, session_id: claudes } });
      const kept = body(await consumer.callTool({ name: "task_get", arguments: { id: made.id } }));
      check("...and a Claude Code session on record keeps Claude Code's", kept.resume.includes(`claude --resume ${claudes}`) && kept.worker?.harness === "claude-code", JSON.stringify([kept.worker, kept.resume]));

      const codexs = "01977777-0000-7000-8000-000000000019";
      const foreign = body(await consumer.callTool({ name: "task_create", arguments: { title: "A Codex session over Antigravity" } }));
      await consumer.callTool({ name: "task_link_session", arguments: { id: foreign.id, session_id: codexs } });
      const unclaimed = body(await consumer.callTool({ name: "task_get", arguments: { id: foreign.id } }));
      check("...and a version 7 id gets no command of Antigravity's", !unclaimed.resume?.length && unclaimed.resume_unknown?.includes(codexs), JSON.stringify([unclaimed.resume, unclaimed.resume_unknown]));

      // The next day a new session is told what a saved handoff left open.
      const today = localDate(new Date());
      put(`content/missions/example/sessions/${today}-export/handoff.md`, `---\ntype: session\nsession_id: 66660000-0000-4000-8000-000000000008\nharness: codex\ndate: ${today}\nstatus: partial\nnext:\n  date: ${today}\n  action: Build the export.\n---\n\n# Export\n`);
      const nextDay = ((await consumer.callTool({ name: "dodd_brief", arguments: {} })) as Result).content[0].text ?? "";
      check("dodd_brief names the next step of a saved handoff", nextDay.includes(`- Build the export. (codex, content/missions/example/sessions/${today}-export/handoff.md)`), nextDay);

      // Claude Code gives out version 4 ids, so a worker or presence record that names it for a version 7 id is passed over: the log decides, else nothing.
      const [loggedV7, wrongV7, workerV7] = ["01977777-0000-7000-8000-000000000011", "01977777-0000-7000-8000-000000000012", "01977777-0000-7000-8000-000000000013"];
      put("content/missions/example/sessions/version-seven/summary.md", log(`session_id: ${loggedV7}\nharness: codex\nstatus: complete\n`));
      for (const id of [loggedV7, wrongV7]) presence(id, "claude-code");
      const seven = body(await consumer.callTool({ name: "task_create", arguments: {
        title: "Wrong records", sessions: [loggedV7, wrongV7, workerV7], worker: { session: workerV7, harness: "claude-code" } } }));
      const often = body(await consumer.callTool({ name: "task_create", arguments: { title: "Many sessions", sessions: Array.from({ length: 50 }, (_, i) => `66660000-0000-4000-8000-${String(i).padStart(12, "0")}`) } }));
      const linkedAgain = body(await consumer.callTool({ name: "task_link_session", arguments: { id: often.id, session_id: loggedV7 } }));
      check("a task takes its 51st session", linkedAgain.id === often.id && !linkedAgain.error, JSON.stringify(linkedAgain));
      const sevenOpened = body(await consumer.callTool({ name: "task_get", arguments: { id: seven.id } }));
      check("a version 7 session never gets a Claude command: its log wins over a wrong record, and without one it is unknown",
        JSON.stringify([sevenOpened.resume, sevenOpened.resume_unknown]) === JSON.stringify([[`codex resume ${loggedV7}`], [wrongV7, workerV7]]),
        JSON.stringify([sevenOpened.resume, sevenOpened.resume_unknown]));
    } finally {
      await consumer.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// --- part three: shared Stateless Streamable HTTP daemon ---
{
  const httpWs = realpathSync.native(mkdtempSync(join(tmpdir(), "dodd-mcp-http-")));
  const httpContent = join(httpWs, "content");
  const httpState = join(httpWs, ".dodd");
  const httpWtRoot = join(httpWs, "wt-root");
  const httpElsewhere = realpathSync.native(mkdtempSync(join(tmpdir(), "dodd-mcp-http-cwd-")));
  mkdirSync(join(httpContent, "tasks"), { recursive: true });
  mkdirSync(join(httpWs, "profiles"), { recursive: true });
  writeFileSync(join(httpWs, "profiles", "_defaults.yaml"), `wtRoot: ${httpWtRoot.replace(/\\/g, "/")}\n`);

  const clients: Client[] = [];
  let srv: Awaited<ReturnType<typeof startHttpMcpServer>> | null = null;
  let srv2: Awaited<ReturnType<typeof startHttpMcpServer>> | null = null;
  let dummyProc: ChildProcess | null = null;
  let daemonProc: ChildProcess | null = null;
  const savedSid = process.env.CLAUDE_CODE_SESSION_ID;

  try {
    srv = await startHttpMcpServer({ contentDir: httpContent, stateDir: httpState }, { host: "127.0.0.1", port: 0 });

    // 1. /health metadata
    const hRes = await fetch(srv.healthUrl);
    const hBody = (await hRes.json()) as any;
    check(
      "HTTP /health reports ok, streamable-http, stateless, and workspace",
      hRes.status === 200 &&
        hBody?.ok === true &&
        hBody?.service === "dodd-mcp" &&
        hBody?.transport === "streamable-http" &&
        hBody?.stateless === true &&
        realpathSync.native(hBody?.workspace) === httpWs,
      JSON.stringify(hBody),
    );

    // 2. HTTP security guards: DNS rebinding (Host), Origin, OPTIONS preflight, GET 405, unknown 404
    const badHostStatus = await new Promise<number | undefined>((resolveStatus, rejectErr) => {
      const req = http.request(
        { host: "127.0.0.1", port: srv!.port, path: "/health", method: "GET", headers: { Host: "evil.example" } },
        (res) => {
          res.resume();
          res.on("end", () => resolveStatus(res.statusCode));
        },
      );
      req.on("error", rejectErr);
      req.end();
    });
    const badOriginRes = await fetch(srv.url, {
      method: "POST",
      headers: { Origin: "http://evil.example", "Content-Type": "application/json" },
      body: "{}",
    });
    await badOriginRes.arrayBuffer();
    const optRes = await fetch(srv.url, { method: "OPTIONS" });
    await optRes.arrayBuffer();
    const getMcpRes = await fetch(srv.url, { method: "GET" });
    await getMcpRes.arrayBuffer();
    const notFoundRes = await fetch(`http://127.0.0.1:${srv.port}/nope`);
    await notFoundRes.arrayBuffer();
    check(
      "HTTP security refuses bad Host (403), Origin (403), OPTIONS (403), GET /mcp (405 Allow: POST), unknown (404)",
      badHostStatus === 403 &&
        badOriginRes.status === 403 &&
        optRes.status === 403 &&
        getMcpRes.status === 405 &&
        getMcpRes.headers.get("allow") === "POST" &&
        notFoundRes.status === 404,
      JSON.stringify({
        badHostStatus,
        badOrigin: badOriginRes.status,
        opt: optRes.status,
        getMcp: getMcpRes.status,
        allow: getMcpRes.headers.get("allow"),
        notFound: notFoundRes.status,
      }),
    );

    // 3. Connect multiple Streamable HTTP clients on /mcp/<harness>
    const connectHttp = async (name: string, endpointUrl: string) => {
      const transport = new StreamableHTTPClientTransport(new URL(endpointUrl));
      const c = new Client({ name, version: "0" });
      await c.connect(transport);
      clients.push(c);
      return c;
    };
    const codexClient = await connectHttp("selftest-codex", `${srv.url}/codex`);
    const agyClient = await connectHttp("selftest-agy", `${srv.url}/antigravity?actor=agy-test`);
    const defaultClient = await connectHttp("selftest-default", srv.url);
    for (const [index, c] of [codexClient, agyClient, defaultClient].entries()) {
      const question = body(await c.callTool({ name: "decision_ask", arguments: { question: "Numbered HTTP read?", options: ["yes", "no"], asked_by: { kind: "session", ref: "http-fixture" } } }));
      claimAnswer(httpState, question.id, { expected: "unanswered", requestId: `http-r1-request-${index}`, choice: "yes" });
      const got = body(await c.callTool({ name: "decision_get", arguments: { id: question.id } }));
      check(`HTTP harness route ${index} acknowledges its numbered snapshot`, got.answer.rev === 1 && !!getDecision(httpState, question.id)?.delivered_at);
    }

    const httpTools = (await codexClient.listTools()).tools.map((t) => t.name);
    check(
      "Streamable HTTP clients connect to /mcp and /mcp/<harness> and list tools",
      httpTools.includes("task_create") && httpTools.includes("dodd_brief") && !httpTools.some((name) => name.startsWith("wt_")),
      String(httpTools.length),
    );

    // 4. Concurrent per-request actor isolation (task_comment + activity_list)
    const hCreated = body(await codexClient.callTool({ name: "task_create", arguments: { title: "HTTP task one" } }));
    await Promise.all([
      codexClient.callTool({ name: "task_comment", arguments: { id: hCreated.id, text: "From codex" } }),
      agyClient.callTool({ name: "task_comment", arguments: { id: hCreated.id, text: "From agy" } }),
    ]);
    const hGot = body(await defaultClient.callTool({ name: "task_get", arguments: { id: hCreated.id } }));
    const hStale = await agyClient.callTool({ name: "task_get", arguments: { id: hCreated.id, if_updated: "stale" } });
    check("the loopback MCP transport refuses a stale task read", hStale.isError === true && body(hStale).code === "stale");
    const hAct = body(await defaultClient.callTool({ name: "activity_list", arguments: { area: "task" } }));
    check(
      "HTTP isolates concurrent request actors in task_comment and activity_list",
      Array.isArray(hGot.comments) &&
        hGot.comments.some((c: any) => c.text === "From codex" && c.author?.name === "codex") &&
        hGot.comments.some((c: any) => c.text === "From agy" && c.author?.name === "agy-test") &&
        hAct.events.some((e: any) => e.actor === "codex") &&
        hAct.events.some((e: any) => e.actor === "agy-test"),
      JSON.stringify({ comments: hGot.comments, actors: hAct.events?.map((e: any) => e.actor) }),
    );

    // 5. presence_set: allowEnvSessionId: false, harness default from URL, and in-process leak scan
    let noEnvSid: unknown;
    try {
      process.env.CLAUDE_CODE_SESSION_ID = "eeeeeeee-1111-4111-8111-111111111111";
      noEnvSid = await defaultClient.callTool({ name: "presence_set", arguments: { doing: "should ignore env" } });
    } finally {
      if (savedSid === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
      else process.env.CLAUDE_CODE_SESSION_ID = savedSid;
    }
    check(
      "HTTP presence_set refuses omitted session_id even when server env has CLAUDE_CODE_SESSION_ID",
      (noEnvSid as Result).isError === true && /session id/.test(String(body(noEnvSid).error)),
      JSON.stringify(noEnvSid),
    );

    await codexClient.callTool({
      name: "presence_set",
      arguments: { session_id: "aaaaaaaa-1111-4111-8111-111111111111", doing: "codex http work" },
    });
    await agyClient.callTool({
      name: "presence_set",
      arguments: { session_id: "bbbbbbbb-2222-4222-8222-222222222222", doing: "agy http work" },
    });
    const leakDoing = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
    const leakHttp = await codexClient.callTool({
      name: "presence_set",
      arguments: { session_id: "aaaaaaaa-1111-4111-8111-111111111111", doing: leakDoing },
    });
    const plHttp = body(await defaultClient.callTool({ name: "presence_list", arguments: {} }));
    const rowCodex = plHttp.sessions?.find((s: any) => s.session === "aaaaaaaa");
    const rowAgy = plHttp.sessions?.find((s: any) => s.session === "bbbbbbbb");
    check(
      "HTTP presence_set records URL harness and refuses leak findings in-process",
      rowCodex?.harness === "codex" &&
        rowCodex?.note?.doing === "codex http work" &&
        rowAgy?.harness === "antigravity" &&
        (leakHttp as Result).isError === true &&
        /leak scan/.test(String(body(leakHttp).error)),
      JSON.stringify({ plHttp, leakHttp }),
    );

    // 6. Concurrent tool calls on two routes alongside /health
    const [aConcRes, hConcRes, tConcRes] = await Promise.all([
      codexClient.callTool({ name: "task_list", arguments: {} }),
      fetch(srv.healthUrl),
      agyClient.callTool({ name: "task_list", arguments: {} }),
    ]);
    await hConcRes.arrayBuffer();
    const aConcBody = body(aConcRes);
    const tConcBody = body(tConcRes);
    check(
      "HTTP tool calls on two routes run alongside /health",
      !(aConcRes as Result).isError && aConcBody?.total >= 1 && hConcRes.status === 200 && tConcBody?.total >= 1,
      JSON.stringify({ a: aConcBody?.total, hStatus: hConcRes.status, tTotal: tConcBody?.total }),
    );

    // 7. Stateless restart survival: existing connected client succeeds without re-initializing
    const savedPort = srv.port;
    await srv.close();
    srv = null;
    srv2 = await startHttpMcpServer({ contentDir: httpContent, stateDir: httpState }, { host: "127.0.0.1", port: savedPort });
    const afterRestart = body(await codexClient.callTool({ name: "task_list", arguments: {} }));
    check(
      "connected HTTP client survives full server restart on the same port without re-init",
      afterRestart?.total >= 1 && afterRestart.tasks?.some((t: any) => t.id === hCreated.id),
      JSON.stringify(afterRestart),
    );
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
    clients.length = 0;
    await srv2.close();
    srv2 = null;

    // 8. Spawn real launcher with --http --port 0 --ws ... --parent-pid <dummy>
    dummyProc = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
    if (!dummyProc.pid) throw new Error("failed to start dummy parent process");

    const daemonEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && k !== "DODD_HOME" && k !== "JARVIS_HOME") daemonEnv[k] = v;
    }
    daemonProc = spawn(
      process.execPath,
      [LAUNCHER, "--http", "--port", "0", "--ws", httpWs, "--parent-pid", String(dummyProc.pid)],
      { cwd: httpElsewhere, env: daemonEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );

    let daemonStdout = "";
    let daemonStderr = "";
    daemonProc.stdout?.setEncoding("utf8");
    daemonProc.stderr?.setEncoding("utf8");
    daemonProc.stdout?.on("data", (d) => {
      daemonStdout += d;
    });

    const daemonUrl = await new Promise<string>((resolveUrl, rejectUrl) => {
      const timer = setTimeout(() => rejectUrl(new Error(`dodd-mcp --http did not listen in 15s: ${daemonStderr}`)), 15_000);
      daemonProc!.stderr?.on("data", (d) => {
        daemonStderr += d;
        const m = /at (http:\/\/127\.0\.0\.1:\d+\/mcp)\b/.exec(daemonStderr);
        if (m) {
          clearTimeout(timer);
          resolveUrl(m[1]);
        }
      });
      daemonProc!.once("exit", (code) => {
        clearTimeout(timer);
        rejectUrl(new Error(`dodd-mcp --http exited early (${code}): ${daemonStderr}`));
      });
    });

    const dHealth = await fetch(daemonUrl.replace(/\/mcp$/, "/health"));
    await dHealth.arrayBuffer();
    const spawnClient = await connectHttp("selftest-spawned-http", daemonUrl);
    const spawnList = body(await spawnClient.callTool({ name: "task_list", arguments: {} }));
    await spawnClient.close();
    clients.length = 0;

    const exitPromise = new Promise<number | null>((resolveExit) => {
      if (daemonProc!.exitCode !== null) return resolveExit(daemonProc!.exitCode);
      const t = setTimeout(() => resolveExit(null), 10_000);
      daemonProc!.once("exit", (code) => {
        clearTimeout(t);
        resolveExit(code);
      });
    });
    dummyProc.kill();
    const daemonExitCode = await exitPromise;
    check(
      "spawned dodd-mcp --http serves --ws without DODD_HOME, keeps stdout empty, and exits when parent pid dies",
      daemonStdout === "" &&
        dHealth.status === 200 &&
        spawnList?.total >= 1 &&
        spawnList.tasks?.some((t: any) => t.id === hCreated.id) &&
        daemonExitCode === 0,
      JSON.stringify({ daemonStdout, dHealthStatus: dHealth.status, spawnList, daemonExitCode }),
    );
  } finally {
    if (savedSid === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = savedSid;
    await Promise.all(clients.map((c) => c.close().catch(() => {})));
    if (srv) await srv.close().catch(() => {});
    if (srv2) await srv2.close().catch(() => {});
    if (dummyProc && dummyProc.exitCode === null && dummyProc.signalCode === null) {
      try { dummyProc.kill(); } catch { /* ignore */ }
    }
    if (daemonProc && daemonProc.exitCode === null && daemonProc.signalCode === null) {
      try { daemonProc.kill(); } catch { /* ignore */ }
    }
    rmSync(httpWs, { recursive: true, force: true });
    rmSync(httpElsewhere, { recursive: true, force: true });
  }
}

console.log(`\n${pass}/${total} mcp checks passed`);
process.exit(pass === total ? 0 : 1);
