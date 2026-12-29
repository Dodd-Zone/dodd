// `dodd pack-grant`: the owner's command for installed-pack grants (the private pack-grants.json).
// Every change previews by default. The preview prints a token that binds the grant file's revision
// and exactly what it showed (pack version, installed artifact, tool descriptor, projects); --yes
// applies only with that token, so a change to the file or the pack in between is refused.
//
//   dodd pack-grant list [--json]
//   dodd pack-grant task <pack> --projects A,B [--yes]      grant task.get for those projects
//   dodd pack-grant revoke-task <pack> [--yes]
//   dodd pack-grant tool <pack> <tool> [--yes]               expose one MCP tool (owner decision Q36)
//   dodd pack-grant revoke-tool <pack> <tool> [--yes]
//
// A grant binds the pack as installed now (version, artifact, workspace): an upgrade or a changed
// covered file voids it, and `list` shows it as stale. Revoking needs no installed pack.

import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "@dodd/core-lib/is-main";
import { moduleCandidates, moduleRootsOf, readCoreVersion } from "@dodd/core-lib/pack-commands";
import { listPackTools, type PackTool } from "@dodd/core-lib/pack-tools";
import { PROJECT_KEY } from "@dodd/core-lib/project-identity";
import { currentInstalledTaskGrant, currentInstalledToolGrant, installedTaskSubject, installedTaskWorkspace } from "./installed-actions.ts";
import { InstalledGrantStoreError, openInstalledTaskGrantStore } from "./installed-grants.ts";
import { grantsBusy } from "./private-store.ts";

const USAGE = "Usage: dodd pack-grant list [--json] | task <pack> --projects A,B | revoke-task <pack> | tool <pack> <tool> | revoke-tool <pack> <tool>  [--yes --confirm <token from the preview>] [--ws <workspace>]";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const coreRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

class UsageError extends Error {}

function parse(argv: string[]) {
  const flags = { yes: false, json: false, projects: null as string[] | null, confirm: null as string | null };
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--yes") flags.yes = true;
    else if (a === "--json") flags.json = true;
    else if (a === "--projects" || a === "--confirm") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${a} needs a value`);
      i++;
      if (a === "--projects") flags.projects = value.split(",").map((key) => key.trim()).filter(Boolean);
      else flags.confirm = value;
    }
    else if (a.startsWith("-")) throw new UsageError(`unknown option ${a}`);
    else words.push(a);
  }
  return { words, flags };
}

export function run(argv: string[], workspaceRoot: string, out: (s: string) => void): number {
  const { words, flags } = parse(argv);
  const [command, pack, tool] = words;
  const host = {
    workspaceRoot, coreRoot, coreVersion: readCoreVersion(coreRoot) ?? "0.0.0",
    readCandidates: (root: string) => moduleCandidates(moduleRootsOf(root, coreRoot)),
  };
  const store = openInstalledTaskGrantStore(workspaceRoot);
  const tools = () => listPackTools({ workspaceRoot, coreRoot }).tools;
  const read = () => ({ ...store.snapshot(), tools: store.toolSnapshot().tools });

  if (command === "list" && words.length === 1) {
    const now = read();
    const packs = new Map<string, PackTool[]>();
    for (const t of tools()) packs.set(t.pack, [...(packs.get(t.pack) ?? []), t]);
    for (const g of [...now.grants, ...now.tools]) if (!packs.has(g.packId)) packs.set(g.packId, []);
    const rows = [...packs].map(([id, declared]) => {
      const subject = installedTaskSubject(host, id);
      const task = now.grants.find((g) => g.packId === id) ?? null;
      const taskState = !task ? "none" : currentInstalledTaskGrant(host, id, () => task, subject) ? "current" : "stale";
      return {
        pack: id, installed: subject ? `${subject.version} active` : "not active",
        task_get: task ? { projects: task.projects, state: taskState } : null,
        tools: declared.map((t) => {
          const g = now.tools.find((x) => x.packId === id && x.tool === t.name) ?? null;
          return { name: t.name, state: t.state, ...(t.reason ? { reason: t.reason.code } : {}),
            grant: !g ? "none" : currentInstalledToolGrant(host, id, t.name ?? "", () => g, subject) ? "current" : "stale",
            ...(t.descriptor?.annotations?.destructiveHint ? { destructive: true } : {}) };
        }),
        orphan_tool_grants: now.tools.filter((g) => g.packId === id && !declared.some((t) => t.name === g.tool)).map((g) => g.tool),
      };
    });
    if (flags.json) out(JSON.stringify({ revision: now.revision, packs: rows }, null, 2));
    else {
      out(`grant file revision: ${now.revision ?? "none (no grants)"}`);
      for (const r of rows) {
        out(`${r.pack} (${r.installed}) task.get: ${r.task_get ? `${r.task_get.projects.join(",")} [${r.task_get.state}]` : "none"}`);
        for (const t of r.tools) out(`  ${t.name ?? "(unreadable)"} ${t.state}${t.reason ? ` (${t.reason})` : ""}, grant ${t.grant}${t.destructive ? ", destructive" : ""}`);
        for (const o of r.orphan_tool_grants) out(`  ${o}: granted, but the pack no longer declares it`);
      }
    }
    return 0;
  }

  const kinds: Record<string, number> = { task: 2, "revoke-task": 2, tool: 3, "revoke-tool": 3 };
  if (!(command in kinds) || words.length !== kinds[command] || (command === "task" && !flags.projects?.length)) throw new UsageError(USAGE);
  if (flags.yes !== (flags.confirm !== null)) throw new UsageError("--yes applies only with the --confirm token a preview printed; preview first");
  const badKey = command === "task" ? flags.projects!.find((key) => !PROJECT_KEY.test(key)) : undefined;
  const repeated = command === "task" ? flags.projects!.find((key, i) => flags.projects!.indexOf(key) !== i) : undefined;
  if (repeated !== undefined) throw new Error(`"${repeated}" is listed twice in --projects`);
  if (badKey !== undefined) throw new Error(`"${badKey}" is not a project key (2 to 10 capital letters and digits, starting with a letter, such as ORBIT)`);
  const before = read();
  let plan: string;
  let target: Record<string, unknown>;
  let apply: (ifRevision: string | null) => void;
  if (command === "revoke-task" || command === "revoke-tool") {
    const held = command === "revoke-task" ? before.grants.some((g) => g.packId === pack) : before.tools.some((g) => g.packId === pack && g.tool === tool);
    if (!held) {
      out(`nothing to revoke: ${pack} holds no ${command === "revoke-task" ? "task.get" : `${tool} tool`} grant`);
      return 0;
    }
    plan = command === "revoke-task" ? `revoke task.get from ${pack}` : `revoke MCP tool ${tool} of ${pack}`;
    target = { command, pack, tool: tool ?? null };
    apply = (ifRevision) => command === "revoke-task"
      ? store.write({ packId: pack, grant: null, ifRevision })
      : store.writeToolGrant({ packId: pack, tool, grant: null, ifRevision });
  } else {
    const subject = installedTaskSubject(host, pack);
    if (!subject) throw new Error(`pack ${pack} is not installed and active here; nothing to grant`);
    const installed = `${pack} ${subject.version} (artifact ${subject.artifact.digest.slice(0, 12)})`;
    if (command === "task") {
      const projects = [...flags.projects!].sort();
      plan = `grant task.get to ${installed} for projects ${projects.join(", ")}`;
      target = { command, pack, version: subject.version, artifact: subject.artifact.digest, projects };
      apply = (ifRevision) => store.write({ packId: pack, grant: { ...subject, action: "task.get", projects }, ifRevision });
    } else {
      const t = tools().find((x) => x.pack === pack && x.name === tool);
      if (!t?.descriptor) throw new Error(`pack ${pack} declares no readable MCP tool ${tool}`);
      if (t.state !== "active") throw new Error(`tool ${tool} is off (${t.reason?.code}): ${t.reason?.message}`);
      const d = t.descriptor;
      const needs = d.grants.length ? `; it also needs the pack's ${d.grants.join(", ")} grant${before.grants.some((g) => g.packId === pack) ? "" : " (not granted yet)"}` : "";
      plan = `expose MCP tool ${tool} of ${installed}${d.annotations?.destructiveHint ? ", a DESTRUCTIVE tool" : ""}${needs}\n  ${d.description}`;
      target = { command, pack, tool, version: subject.version, artifact: subject.artifact.digest, descriptor: sha256(JSON.stringify(d)) };
      apply = (ifRevision) => store.writeToolGrant({ packId: pack, tool, grant: { ...subject, tool }, ifRevision });
    }
  }
  // The token binds the workspace, the grant file's revision and exactly what the preview showed: the
  // pack's version, installed artifact, tool descriptor and projects. Any change in between refuses the apply.
  // The workspace is part of it too: a token previewed in one workspace never applies in another.
  const token = sha256(JSON.stringify({ workspace: installedTaskWorkspace(workspaceRoot).key, revision: before.revision, target })).slice(0, 24);
  if (!flags.yes) {
    out(`preview: ${plan}`);
    out("Nothing written. To apply exactly this, run:");
    out(`  dodd pack-grant --ws "${workspaceRoot}" ${words.join(" ")}${command === "task" ? ` --projects ${flags.projects!.join(",")}` : ""} --yes --confirm ${token}`);
    return 0;
  }
  if (flags.confirm !== token) throw new Error("the grant file, the pack or the tool changed since the preview, or the token is not the one it printed; preview again");
  apply(before.revision);
  out(`done: ${plan.split("\n")[0]}\ngrant file revision: ${read().revision ?? "none"}`);
  return 0;
}

export function runCli(argv: string[], workspaceRoot: string | null): { code: number; out: string; err: string } {
  const lines: string[] = [];
  try {
    if (!workspaceRoot?.trim()) throw new UsageError(USAGE);
    const code = run(argv, resolve(workspaceRoot.trim()), (s) => lines.push(s));
    return { code, out: lines.length ? `${lines.join("\n")}\n` : "", err: "" };
  } catch (e) {
    const code = e instanceof InstalledGrantStoreError ? `grant store ${e.code}${e.code === "conflict" ? ": it changed since the preview; preview again" : e.code === "busy" ? `: ${grantsBusy("pack-grants.json")}` : ""}` : (e as Error).message;
    return { code: e instanceof UsageError ? 2 : 1, out: lines.length ? `${lines.join("\n")}\n` : "", err: `dodd pack-grant: ${code}\n` };
  }
}

if (isMainModule(import.meta.url)) {
  const result = runCli(process.argv.slice(2), process.env.DODD_HOME ?? null);
  if (result.out) process.stdout.write(result.out);
  if (result.err) process.stderr.write(result.err);
  process.exitCode = result.code;
}
