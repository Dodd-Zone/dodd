import "server-only";

// GET /api/jobs/outside: what Claude Code, Codex and T3 Code run on their own schedule, read from the files their
// apps write (lib/outside-schedules.ts turns an entry into a row). Only read: nothing is written or started and no
// tool is asked. Only a title and a prompt's first line leave here, and no reason holds a path.
//   Claude Code  the desktop app's claude-code-sessions/<account>/<org>/scheduled-tasks.json, and the prompt's
//                file <Claude home>/scheduled-tasks/<id>/SKILL.md
//   Codex        <Codex home>/automations/<id>/automation.toml, and the automations table of sqlite/codex.db
//   T3 Code      the scheduled_tasks table of <T3 home>/userdata/statev2.sqlite

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openDb } from "@dodd/core-lib";
import { isMachinePath, readMachineRegistry } from "@dodd/core-lib/project-identity";
import { loadWorkspaceConfig } from "@dodd/jobs";
import { WORKSPACE_ROOT } from "@/lib/config";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import { isStaging } from "@/lib/staging";
import type { OutsideSchedules, OutsideTool } from "@/lib/jobs-data-types";
import { claudeSchedule, codexSchedule, firstLine, safeId, t3Schedule, type Found } from "@/lib/outside-schedules";
import { readKeyValues } from "../../../../ops/scripts/lib/codex-toml.mjs";

/** What one tool's reader gathers: the rows, and what it couldn't read. */
interface Read { found: Found[]; problems: Set<string> }

const env = process.env;
const home = () => os.homedir();
/** Only this means "not there"; anything else is something that can't be read. */
const missing = (e: unknown) => {
  const { code } = e as NodeJS.ErrnoException;
  return code === "ENOENT" || (code === "ENOTDIR" && process.platform !== "win32");
};
const cannot = (read: Read, what: string, e?: unknown) => {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  read.problems.add(`${what} can't be read${typeof code === "string" ? ` (${code})` : ""}.`);
};

async function folders(dir: string, read: Read, what: string): Promise<string[]> {
  try {
    return (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch (e) {
    // For a folder that is listed, only "nothing there" is missing: a file in its place is damage.
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") cannot(read, what, e);
    return [];
  }
}

async function fileText(file: string, read: Read, what: string): Promise<string | null> {
  try {
    return await fsp.readFile(file, "utf8");
  } catch (e) {
    if (!missing(e)) cannot(read, what, e);
    return null;
  }
}

/** The rows of a query on another program's database, opened for reading only. */
function rows(file: string, sql: string, read: Read, what: string): Record<string, unknown>[] {
  let db: ReturnType<typeof openDb> | undefined;
  try {
    fs.statSync(file);
    db = openDb({ dbPath: file, readonly: true });
    // The tool may be writing: wait no longer than a request may be held up.
    db.pragma("busy_timeout = 40");
    return db.prepare(sql).all() as Record<string, unknown>[];
  } catch (e) {
    if (!missing(e)) cannot(read, what, e);
    return [];
  } finally {
    db?.close();
  }
}

/** The agent's home, and the further ones this machine lists (agentHomes in .dodd/machine.yaml, as Sessions reads them). */
function agentHomes(agent: "claude" | "codex", read: Read): string[] {
  const own = agent === "claude" ? [env.CLAUDE_CONFIG_DIR, path.join(home(), ".claude")] : [env.CODEX_HOME || path.join(home(), ".codex")];
  let extra: unknown;
  try {
    const listed = readMachineRegistry(WORKSPACE_ROOT).registry.agentHomes as Record<string, { extraHomes?: unknown }> | undefined;
    extra = listed?.[agent]?.extraHomes;
  } catch (e) {
    cannot(read, "The list of further agent folders", e);
  }
  const more = Array.isArray(extra) ? extra.filter((v): v is string => typeof v === "string" && isMachinePath(v)).slice(0, 10) : [];
  return [...new Set([...own, ...more].filter((v): v is string => !!v).map((v) => path.resolve(v)))];
}

/** Where the Claude desktop app keeps its data. The Windows Store build may have a folder of its own. */
function desktopData(read: Read): string {
  const dirs = process.platform === "win32"
    ? [path.join(env.LOCALAPPDATA || path.join(home(), "AppData", "Local"), "Packages", "Claude_pzs8sxrjxfjjc", "LocalCache", "Roaming", "Claude"), path.join(env.APPDATA || path.join(home(), "AppData", "Roaming"), "Claude")]
    : [process.platform === "darwin" ? path.join(home(), "Library", "Application Support", "Claude") : path.join(env.XDG_CONFIG_HOME || path.join(home(), ".config"), "Claude")];
  for (const dir of dirs) {
    try {
      fs.statSync(path.join(dir, "claude-code-sessions"));
      return path.join(dir, "claude-code-sessions");
    } catch (e) {
      if (!missing(e)) cannot(read, "The schedules of Claude Code", e);
    }
  }
  return path.join(dirs.at(-1)!, "claude-code-sessions");
}

async function claudeCode(now: Date, read: Read): Promise<void> {
  const root = desktopData(read);
  const homes = agentHomes("claude", read);
  const what = "A file of Claude Code's schedules";
  for (const account of await folders(root, read, "The schedules of Claude Code")) {
    for (const org of await folders(path.join(root, account), read, what)) {
      const raw = await fileText(path.join(root, account, org, "scheduled-tasks.json"), read, what);
      if (raw === null) continue;
      let entries: unknown;
      try {
        entries = (JSON.parse(raw) as { scheduledTasks?: unknown } | null)?.scheduledTasks;
      } catch {
        read.problems.add(`${what} is damaged.`);
        continue;
      }
      if (!Array.isArray(entries)) read.problems.add(`${what} isn't in a form Dodd knows.`);
      else for (const entry of entries) {
        const one = claudeSchedule(entry, now);
        if (!one) {
          read.problems.add("A schedule of Claude Code isn't in a form Dodd knows.");
          continue;
        }
        const { named, ...found } = one;
        for (const dir of homes) {
          const skill = await fileText(path.join(dir, "scheduled-tasks", found.id, "SKILL.md"), read, "A prompt of Claude Code");
          if (skill === null) continue;
          try {
            const { data, content } = parseFrontmatter(skill);
            found.prompt = content;
            if (!named && typeof data.name === "string" && data.name.trim()) found.title = data.name.trim();
          } catch {
            read.problems.add("A prompt of Claude Code is damaged.");
          }
          break;
        }
        read.found.push(found);
      }
    }
  }
}

/** Codex's flat automation.toml; a file without the keys a schedule needs is refused by codexSchedule. A string
 *  over several lines, which a hand edit can leave, is first made one line. */
function automationFile(raw: string): Record<string, unknown> {
  const flat = raw.replace(/^([\w-]+)[ \t]*=[ \t]*("""|''')\r?\n?([\s\S]*?)\2/gm, (_all, key: string, _quote, body: string) => `${key} = ${JSON.stringify(body)}`);
  const lines = flat.split("\n");
  return readKeyValues(lines, 0, lines.length).values;
}

async function codex(now: Date, read: Read): Promise<void> {
  const unknown = "An automation of Codex isn't in a form Dodd knows.";
  for (const dir of agentHomes("codex", read)) {
    const stored = rows(
      path.join(dir, "sqlite", "codex.db"),
      "SELECT id, name, prompt, status, rrule, next_run_at, account_id, legacy_automation_id FROM automations WHERE status != 'DELETED' ORDER BY rowid",
      read, "The automations database of Codex",
    );
    const files = new Map<string, Record<string, unknown>>();
    const automations = path.join(dir, "automations");
    for (const id of await folders(automations, read, "The automations folder of Codex")) {
      if (!safeId(id)) continue;
      const raw = await fileText(path.join(automations, id, "automation.toml"), read, "An automation file of Codex");
      if (raw === null) continue;
      const values = automationFile(raw);
      if (values.id === id && typeof values.rrule === "string" && typeof values.status === "string") files.set(id, values);
      else read.problems.add(unknown);
    }
    // As Codex lists them: the file is the definition of one that runs here, the database that of an account's.
    const all = new Map<string, { entry: Record<string, unknown>; next: unknown }>();
    for (const [id, entry] of files) all.set(id, { entry, next: null });
    for (const row of stored) {
      const id = String(row.id);
      if (row.account_id && row.legacy_automation_id) all.delete(String(row.legacy_automation_id));
      all.set(id, { entry: row.account_id ? row : (files.get(id) ?? row), next: row.next_run_at });
    }
    for (const { entry, next } of all.values()) {
      const found = codexSchedule(entry, next, now);
      if (!found) read.problems.add(unknown);
      else if (found !== "deleted") read.found.push(found);
    }
  }
}

async function t3(_now: Date, read: Read): Promise<void> {
  const file = path.join(env.T3CODE_HOME || path.join(home(), ".t3"), "userdata", "statev2.sqlite");
  for (const row of rows(file, "SELECT task_id, title, prompt, enabled, schedule_json, next_run_at FROM scheduled_tasks", read, "The scheduled tasks of T3 Code")) {
    const found = t3Schedule(row);
    if (found) read.found.push(found);
    else read.problems.add("A scheduled task of T3 Code isn't in a form Dodd knows.");
  }
}

const TOOLS: [tool: OutsideTool, name: string, reader: (now: Date, read: Read) => Promise<void>][] = [
  ["claude-code", "Claude Code", claudeCode],
  ["codex", "Codex", codex],
  ["t3", "T3 Code", t3],
];

export async function loadOutsideSchedules(now = new Date()): Promise<OutsideSchedules> {
  // A staging or shared workspace shows nothing of this computer's own agent folders, as Sessions does.
  const settings = loadWorkspaceConfig(WORKSPACE_ROOT);
  const closed = settings.error ? "The settings of this workspace can't be read, so the agent tools aren't read."
    : isStaging() || env.DODD_SESSION_SOURCE === "workspace" || settings.config.instance?.kind === "shared" ? "This workspace doesn't read the agent tools of this computer." : null;
  const tools: OutsideSchedules["tools"] = [];
  for (const [tool, name, reader] of TOOLS) {
    if (closed) {
      tools.push({ tool, state: settings.error ? "unreadable" : "none", reason: closed, schedules: [] });
      continue;
    }
    const read: Read = { found: [], problems: new Set() };
    try {
      await reader(now, read);
    } catch (e) {
      cannot(read, `The schedules of ${name}`, e);
    }
    const taken = new Set<string>();
    const schedules = read.found.sort((a, b) => a.title.localeCompare(b.title)).map(({ id, prompt, ...found }) => {
      // Two accounts or homes can hold the same id; an address names one row.
      let address = `${tool}:${id}`;
      for (let n = 2; taken.has(address); n++) address = `${tool}:${id}~${n}`;
      taken.add(address);
      return { id: address, ...found, title: Array.from(found.title).slice(0, 200).join(""), firstLine: firstLine(prompt), editIn: `Edit in ${name}` };
    });
    tools.push({ tool, state: read.problems.size ? "unreadable" : schedules.length ? "ok" : "none", reason: [...read.problems].join(" ") || null, schedules });
  }
  return { tools };
}
