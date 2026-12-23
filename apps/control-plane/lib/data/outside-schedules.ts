import "server-only";

// GET /api/jobs/outside: what Claude Code, Codex and T3 Code run on their own schedule, read from the files their
// apps write (lib/outside-schedules.ts turns an entry into a row). Only read: nothing is written, made or started and
// no tool is asked. Only a title and a prompt's first line leave here, and no reason holds a path.
//   Claude Code  the desktop app's claude-code-sessions/<account>/<org>/scheduled-tasks.json, and the prompt's
//                file <Claude home>/scheduled-tasks/<id>/SKILL.md
//   Codex        <Codex home>/automations/<id>/automation.toml, and the automations table of sqlite/codex.db
//   T3 Code      the scheduled_tasks table of <T3 home>/userdata/statev2.sqlite

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { configFileOf, openDb } from "@dodd/core-lib";
import { isMachinePath, readMachineRegistry } from "@dodd/core-lib/project-identity";
import { loadWorkspaceConfig, standsAt } from "@dodd/jobs";
import { WORKSPACE_ROOT } from "@/lib/config";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import type { OutsideSchedules, OutsideTool } from "@/lib/jobs-data-types";
import { claudeSchedule, codexSchedule, firstLine, safeId, t3Schedule, type Found } from "@/lib/outside-schedules";
import { readKeyValues, tomlHeaders } from "../../../../ops/scripts/lib/codex-toml.mjs";

/** What one tool's reader gathers: the rows, what it couldn't read, and how many entries gave no row. */
interface Read { found: Found[]; problems: Set<string>; odd: number }

/** A schedule's own file is a few KB: one far larger is something else. */
const MAX_FILE = 1024 * 1024;

const env = process.env;
const home = () => os.homedir();

const cannot = (read: Read, what: string, e: unknown) => {
  const { code, errstr } = e as { code?: unknown; errstr?: unknown };
  const why = errstr ?? code;
  read.problems.add(`${what} can't be read${typeof why === "string" ? ` (${why})` : ""}.`);
};

/** Is a file standing where a folder above this path should be? */
function belowFile(target: string): boolean {
  for (let dir = path.dirname(target); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const at = standsAt(dir);
    if (at === "file" || at === "folder") return at === "file";
  }
  return false;
}

/** A read that failed. Nothing there is no problem, unless a file is in the way; `listed`: the target is a folder
 *  to list, where a file in its own place is damage too. */
function failed(read: Read, what: string, e: unknown, target: string, listed = false): void {
  const { code } = e as NodeJS.ErrnoException;
  if (code !== "ENOENT" && (listed || code !== "ENOTDIR")) cannot(read, what, e);
  else if (belowFile(target)) read.problems.add(`${what} can't be read: a file stands where a folder should be.`);
}

/** One entry in its own try: an odd value costs its own row, never the tool's other rows. */
async function each(read: Read, entry: () => void | Promise<void>): Promise<void> {
  try {
    await entry();
  } catch {
    read.odd++;
  }
}

async function folders(dir: string, read: Read, what: string): Promise<string[]> {
  try {
    return (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch (e) {
    failed(read, what, e, dir, true);
    return [];
  }
}

async function fileText(file: string, read: Read, what: string): Promise<string | null> {
  try {
    if ((await fsp.stat(file)).size <= MAX_FILE) return await fsp.readFile(file, "utf8");
    read.problems.add(`${what} is too large to read.`);
  } catch (e) {
    failed(read, what, e, file);
  }
  return null;
}

/** The rows of a query on another program's database, read so that no file appears beside it: what stands there
 *  decides how it is opened. */
function rows(file: string, sql: string, read: Read, tool: string, what: string): Record<string, unknown>[] {
  let db: { close(): unknown } | undefined;
  try {
    fs.statSync(file);
    const wal = fs.statSync(`${file}-wal`, { throwIfNoEntry: false });
    if (wal && fs.statSync(`${file}-shm`, { throwIfNoEntry: false })) {
      // The app has it open, or had: a reading connection makes nothing new.
      const open = openDb({ dbPath: file, readonly: true });
      db = open;
      // The tool may be writing: wait no longer than a request may be held up.
      open.pragma("busy_timeout = 40");
      return open.prepare(sql).all() as Record<string, unknown>[];
    }
    if (wal?.size) {
      // What it holds can only be read by making the -shm file: left to the tool.
      read.problems.add(`${tool} wasn't closed properly; start it once.`);
      return [];
    }
    // Closed. A reading connection would leave a -shm and a -wal; opened as unchangeable, it leaves nothing.
    const address = pathToFileURL(file);
    address.searchParams.set("immutable", "1");
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const closedDb = new DatabaseSync(address, { readOnly: true });
    db = closedDb;
    const query = closedDb.prepare(sql);
    // A whole number too large for JavaScript would otherwise fail the whole read.
    query.setReadBigInts(true);
    return query.all().map((row) => Object.fromEntries(Object.entries(row as object).map(([key, v]) => [key, typeof v === "bigint" ? Number(v) : v])));
  } catch (e) {
    failed(read, what, e, file);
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
    const sessions = path.join(dir, "claude-code-sessions");
    try {
      fs.statSync(sessions);
      return sessions;
    } catch (e) {
      failed(read, "The schedules of Claude Code", e, sessions);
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
      else for (const entry of entries) await each(read, async () => {
        const one = claudeSchedule(entry, now);
        if (!one) {
          read.odd++;
          return;
        }
        const { named, ...found } = one;
        for (const dir of homes) {
          const skill = await fileText(path.join(dir, "scheduled-tasks", found.id, "SKILL.md"), read, "A prompt of Claude Code");
          if (skill === null) continue;
          try {
            const { data, content } = parseFrontmatter(skill);
            found.prompt = content;
            if (!named) found.title = firstLine(data.name) ?? found.title;
          } catch {
            read.problems.add("A prompt of Claude Code is damaged.");
          }
          break;
        }
        read.found.push(found);
      });
    }
  }
}

/** A TOML string over several lines made a one-line one; its escapes stay, so they are decoded with the rest. */
const oneLine = (body: string) => `"${body.replace(/\\[ \t]*\r?\n\s*|\\.|"|\r?\n|\r/g, (m) =>
  m.startsWith("\\") ? (m.includes("\n") ? "" : m) : m === '"' ? '\\"' : "\\n")}"`;

/** codex-toml's reader builds a dotted key as deep as it says, "__proto__" included, and so could be made to reach
 *  Object.prototype: a line with such a key is not parsed. A key is a bare word, or a string before "=" or ".". */
function riskyKey(line: string): boolean {
  const risky = /__proto__|constructor|prototype/;
  for (const m of line.matchAll(/"(?:\\.|[^"\\])*"|'[^']*'|#.*|[^"'#]+/g)) {
    const [token] = m;
    if (token.startsWith("#")) continue;
    if (!/^["']/.test(token)) {
      if (risky.test(token)) return true;
    } else if (/^\s*[=.]/.test(line.slice(m.index + token.length))) {
      const key = token.slice(1, -1).replace(/\\u([0-9a-fA-F]{4})|\\U([0-9a-fA-F]{8})/g, (_all, short, long) => String.fromCodePoint(parseInt(short ?? long, 16)));
      if (risky.test(key)) return true;
    }
  }
  return false;
}

/** Codex's flat automation.toml; a file without the keys a schedule needs is refused by codexSchedule. */
function automationFile(raw: string, read: Read): Record<string, unknown> {
  // A string over several lines, which a hand edit can leave, is first made one line.
  const flat = raw.replace(/^([\w-]+)[ \t]*=[ \t]*("""|''')\r?\n?([\s\S]*?)\2/gm,
    (_all, key: string, quote: string, body: string) => `${key} = ${quote === "'''" ? JSON.stringify(body) : oneLine(body)}`);
  const lines = flat.split("\n");
  if (lines.some(riskyKey)) throw new Error("a key that could reach Object.prototype");
  // Only the keys before the first table are the automation's own.
  const { values, unreadable } = readKeyValues(lines, 0, tomlHeaders(lines)[0]?.index ?? lines.length);
  if (unreadable.includes("prompt") || (values.prompt !== undefined && typeof values.prompt !== "string")) read.problems.add("A prompt of Codex can't be read.");
  return values;
}

async function codex(now: Date, read: Read): Promise<void> {
  for (const dir of agentHomes("codex", read)) {
    const stored = rows(
      path.join(dir, "sqlite", "codex.db"),
      "SELECT id, name, prompt, status, rrule, next_run_at, account_id, legacy_automation_id FROM automations WHERE status IS NOT 'DELETED' ORDER BY rowid",
      read, "Codex", "The automations database of Codex",
    );
    const files = new Map<string, Record<string, unknown>>();
    const automations = path.join(dir, "automations");
    for (const id of await folders(automations, read, "The automations folder of Codex")) {
      if (!safeId(id)) {
        read.odd++;
        continue;
      }
      const raw = await fileText(path.join(automations, id, "automation.toml"), read, "An automation file of Codex");
      if (raw === null) continue;
      await each(read, () => {
        const values = automationFile(raw, read);
        if (values.id === id && typeof values.rrule === "string" && typeof values.status === "string") files.set(id, values);
        else read.odd++;
      });
    }
    // As Codex lists them: the file is the definition of one that runs here, the database that of an account's.
    const all = new Map<string, { entry: Record<string, unknown>; next: unknown }>();
    for (const [id, entry] of files) all.set(id, { entry, next: null });
    for (const row of stored) await each(read, () => {
      const id = String(row.id);
      if (row.account_id && row.legacy_automation_id) all.delete(String(row.legacy_automation_id));
      if (!row.account_id && files.has(id)) all.set(id, { entry: files.get(id)!, next: row.next_run_at });
      else {
        if (row.prompt !== null && typeof row.prompt !== "string") read.problems.add("A prompt of Codex can't be read.");
        all.set(id, { entry: row, next: row.next_run_at });
      }
    });
    for (const { entry, next } of all.values()) await each(read, () => {
      const found = codexSchedule(entry, next, now);
      if (!found) read.odd++;
      else if (found !== "deleted") read.found.push(found);
    });
  }
}

async function t3(now: Date, read: Read): Promise<void> {
  const file = path.join(env.T3CODE_HOME || path.join(home(), ".t3"), "userdata", "statev2.sqlite");
  const sql = "SELECT task_id, title, prompt, enabled, schedule_json, next_run_at FROM scheduled_tasks";
  for (const row of rows(file, sql, read, "T3 Code", "The scheduled tasks of T3 Code")) await each(read, () => {
    const found = t3Schedule(row, now);
    if (!found) {
      read.odd++;
      return;
    }
    if (row.prompt !== null && typeof row.prompt !== "string") read.problems.add("A prompt of T3 Code can't be read.");
    read.found.push(found);
  });
}

const TOOLS: [tool: OutsideTool, name: string, reader: (now: Date, read: Read) => Promise<void>][] = [
  ["claude-code", "Claude Code", claudeCode],
  ["codex", "Codex", codex],
  ["t3", "T3 Code", t3],
];

/** Why none of this computer's agent folders may be read here, or null. A staging or shared workspace shows nothing
 *  of them, as Sessions does; when that can't be told, nothing is read either. */
function closed(): { state: "none" | "unreadable"; reason: string } | null {
  const no = { state: "none" as const, reason: "This workspace doesn't read the agent tools of this computer." };
  if (env.DODD_SESSION_SOURCE === "workspace") return no;
  const unknown = { state: "unreadable" as const, reason: "It can't be told whether this workspace may read the agent tools." };
  // Looked at here: only "nothing there", with nothing in the way, means "no mark".
  const mark = (file: string) => {
    const at = standsAt(file);
    return at === "nothing" && belowFile(file) ? "hidden" : at;
  };
  const staging = mark(path.join(WORKSPACE_ROOT, ".dodd", "staging.json"));
  if (staging === "hidden") return unknown;
  if (staging !== "nothing") return no;
  const config = mark(configFileOf(WORKSPACE_ROOT));
  if (config === "nothing") return null;
  if (config === "hidden") return unknown;
  const settings = loadWorkspaceConfig(WORKSPACE_ROOT);
  if (settings.error || !settings.exists) return unknown;
  const instance = settings.config.instance as { kind?: string; staging?: boolean } | undefined;
  return instance?.kind === "shared" || instance?.staging === true ? no : null;
}

export async function loadOutsideSchedules(now = new Date()): Promise<OutsideSchedules> {
  const shut = closed();
  if (shut) return { tools: TOOLS.map(([tool]) => ({ tool, ...shut, schedules: [] })) };
  const tools: OutsideSchedules["tools"] = [];
  for (const [tool, name, reader] of TOOLS) {
    const read: Read = { found: [], problems: new Set(), odd: 0 };
    try {
      await reader(now, read);
    } catch (e) {
      cannot(read, `The schedules of ${name}`, e);
    }
    if (read.odd) read.problems.add(read.odd === 1 ? `A schedule of ${name} isn't in a form Dodd knows.` : `${read.odd} schedules of ${name} aren't in a form Dodd knows.`);
    const taken = new Set<string>();
    const schedules = read.found.sort((a, b) => a.title.localeCompare(b.title)).map(({ id, prompt, title, ...found }) => {
      // Two accounts or homes can hold the same id; an address names one row.
      let address = `${tool}:${id}`;
      for (let n = 2; taken.has(address); n++) address = `${tool}:${id}~${n}`;
      taken.add(address);
      return { id: address, title: firstLine(title) ?? "", ...found, firstLine: firstLine(prompt), editIn: `Edit in ${name}` };
    });
    tools.push({ tool, state: read.problems.size ? "unreadable" : schedules.length ? "ok" : "none", reason: [...read.problems].join(" ") || null, schedules });
  }
  return { tools };
}
