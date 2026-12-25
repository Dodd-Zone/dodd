import "server-only";

// GET /api/jobs/outside: what Claude Code, Codex and T3 Code run on their own schedule, read from the files their
// apps write (lib/outside-schedules.ts turns an entry into a row). Only read: nothing is written, made or started and
// no tool is asked; a database is read from a private copy. Only a title and a prompt's first line leave here, and
// no reason holds a path.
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
/** `prompts`: problems with a prompt alone, whose schedule is listed all the same. */
interface Read { found: Found[]; problems: Set<string>; prompts: Set<string>; odd: number; maxCopy: number }

/** A schedule's own file is a few KB: one far larger is something else. */
const MAX_FILE = 1024 * 1024;
/** The most a tool's database, its -wal and its -journal may be together to be copied. */
const MAX_COPY = 64 * 1024 * 1024;

const env = process.env;
const home = () => os.homedir();

/** What SQLite and the system say, in plain words. */
const PLAIN: Record<string, string> = {
  "file is not a database": "the file is damaged", "database disk image is malformed": "the file is damaged", "database is locked": "the file is in use", EBUSY: "the file is in use",
  EACCES: "Dodd isn't allowed to read it", EPERM: "Dodd isn't allowed to read it",
  ENOTDIR: "a file stands where a folder should be", EISDIR: "a folder stands where a file should be", ENOSPC: "the disk is full", EIO: "the disk has a fault", "disk I/O error": "the disk has a fault",
};
const cannot = (read: Read, what: string, e: unknown) => {
  const { code, errstr } = e as { code?: unknown; errstr?: unknown };
  const why = errstr ?? code;
  read.problems.add(`${what} can't be read${typeof why === "string" && Object.hasOwn(PLAIN, why) ? `: ${PLAIN[why]}` : ""}.`);
};

function isLink(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Why "not there" isn't "none": a link that leads nowhere at this path or above it, or a file where a folder above
 *  it should be. */
function inTheWay(target: string): string | null {
  for (let at = target; at !== path.dirname(at); at = path.dirname(at)) {
    const stands = standsAt(at);
    if (stands === "folder") break;
    if (stands === "file") return at === target ? null : "a file stands where a folder should be";
    if (stands === "hidden" && isLink(at)) return "a link that leads nowhere is in the way";
  }
  return null;
}

/** A read that failed. Nothing there is no problem, unless something is in the way; `listed`: the target is a folder
 *  to list, where a file in its own place is damage too. */
function failed(read: Read, what: string, e: unknown, target: string, listed = false): void {
  const { code } = e as NodeJS.ErrnoException;
  if (code !== "ENOENT" && (listed || code !== "ENOTDIR")) cannot(read, what, e);
  else {
    const why = inTheWay(target);
    if (why) read.problems.add(`${what} can't be read: ${why}.`);
  }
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

/** A tool's database and what SQLite writes beside it, as they stand: the size of each file there is, and a state
 *  that changes with a write (which files, their size, date and first bytes; on Windows a date can lag behind).
 *  Never the -shm: it only indexes the -wal. */
function look(file: string): { sizes: Map<string, number>; state: string } {
  const sizes = new Map<string, number>();
  let state = "";
  for (const [end, head] of [["", 100], ["-wal", 32], ["-journal", 32]] as const) {
    let handle: number;
    try {
      handle = fs.openSync(file + end, "r");
    } catch (e) {
      if (end && (e as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw e;
    }
    try {
      const stat = fs.fstatSync(handle);
      const bytes = Buffer.alloc(head);
      fs.readSync(handle, bytes, 0, head, 0);
      sizes.set(end, stat.size);
      state += `${end}:${stat.size}:${stat.mtimeMs}:${bytes.toString("hex")};`;
    } finally {
      fs.closeSync(handle);
    }
  }
  return { sizes, state };
}

/** A copy is opened as a database of one's own, so that SQLite applies its -wal or rolls its -journal back;
 *  an `address` of the tool's own file, only as unchangeable. */
function query(source: string | URL, sql: string): Record<string, unknown>[] {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(source, { readOnly: source instanceof URL });
  try {
    const statement = db.prepare(sql);
    // A whole number too large for JavaScript would otherwise fail the whole read.
    statement.setReadBigInts(true);
    return statement.all().map((row) => Object.fromEntries(Object.entries(row as object).map(([key, v]) => [key, typeof v === "bigint" ? Number(v) : v])));
  } finally {
    db.close();
  }
}

/** A database too large to copy, read where it lies, only in the two ways that make no file there. null: it was
 *  written while it was read. */
function inPlace(file: string, sql: string, before: ReturnType<typeof look>, read: Read, tool: string): Record<string, unknown>[] | null {
  const wal = before.sizes.get("-wal");
  const journal = before.sizes.has("-journal");
  if (!journal && wal !== undefined && fs.statSync(`${file}-shm`, { throwIfNoEntry: false })) {
    // The app has it open, or had. Should it close between the look and this, an empty -wal and a -shm stay behind.
    const open = openDb({ dbPath: file, readonly: true });
    try {
      // The tool may be writing: wait no longer than a request may be held up.
      open.pragma("busy_timeout = 40");
      return open.prepare(sql).all() as Record<string, unknown>[];
    } finally {
      open.close();
    }
  }
  if (journal || wal) {
    read.problems.add(`${tool} wasn't closed properly; start it once.`);
    return [];
  }
  // Closed. Unchangeable means no locks, so a write that came in between is looked for afterwards.
  const address = pathToFileURL(file);
  address.searchParams.set("immutable", "1");
  try {
    const found = query(address, sql);
    return look(file).state === before.state ? found : null;
  } catch (e) {
    if (look(file).state === before.state) throw e;
    return null;
  }
}

/** The rows of a query on another program's database. It is read from a private copy, so that the tool's own file is
 *  never opened as a database (inPlace: one too large for that). A reading counts only when nothing moved. */
async function rows(file: string, sql: string, read: Read, tool: string, what: string): Promise<Record<string, unknown>[]> {
  let mine: string | undefined;
  const drop = async () => {
    if (mine) await fsp.rm(mine, { recursive: true, force: true, maxRetries: 3 });
    mine = undefined;
  };
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = look(file);
      if ([...before.sizes.values()].reduce((sum, size) => sum + size, 0) > read.maxCopy) {
        const found = inPlace(file, sql, before, read, tool);
        if (found) return found;
        continue;
      }
      // Made for this user alone. That there is no temporary folder says nothing about the tool's file.
      try {
        mine = await fsp.mkdtemp(path.join(os.tmpdir(), "dodd-store-"));
      } catch (e) {
        cannot(read, `The temporary folder can't be used, so the database of ${tool}`, e);
        return [];
      }
      const copy = path.join(mine, "copy.db");
      let whole = true;
      for (const end of before.sizes.keys()) {
        try {
          await fsp.copyFile(file + end, copy + end);
          await fsp.chmod(copy + end, 0o600);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
          whole = false; // gone since the look
        }
      }
      if (whole && look(file).state === before.state) return query(copy, sql);
      await drop();
    }
    read.problems.add(`The database of ${tool} is being written right now; try again.`);
  } catch (e) {
    failed(read, what, e, file);
  } finally {
    await drop();
  }
  return [];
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
          const skill = await fileText(path.join(dir, "scheduled-tasks", found.id, "SKILL.md"), { ...read, problems: read.prompts }, "A prompt of Claude Code");
          if (skill === null) continue;
          try {
            const { data, content } = parseFrontmatter(skill);
            found.prompt = content;
            if (!named) found.title = firstLine(data.name) ?? found.title;
          } catch {
            read.prompts.add("A prompt of Claude Code is damaged.");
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
 *  Object.prototype: a line with such a key is not parsed. A key is a bare word, or a string before "=" or ".".
 *  A string without an end is one token up to the end of the line, looked at as a key: starting again at each of its
 *  quotes would take a damaged file seconds. */
function riskyKey(line: string): boolean {
  const risky = /__proto__|constructor|prototype/;
  const next = /\s*[=.]/y;
  for (const m of line.matchAll(/("(?:\\[^]|[^"\\])*"|'[^']*')|["'][^]*|#[^]*|[^"'#]+/g)) {
    const [token, closed] = m;
    if (token.startsWith("#")) continue;
    next.lastIndex = m.index + token.length;
    if (!/^["']/.test(token)) {
      if (risky.test(token)) return true;
    } else if (!closed || next.test(line)) {
      const key = token.slice(1, closed ? -1 : undefined).replace(/\\u([0-9a-fA-F]{4})|\\U([0-9a-fA-F]{8})/g, (_all, short, long) => String.fromCodePoint(parseInt(short ?? long, 16)));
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
  if (unreadable.includes("prompt") || (values.prompt !== undefined && typeof values.prompt !== "string")) read.prompts.add("A prompt of Codex can't be read.");
  return values;
}

async function codex(now: Date, read: Read): Promise<void> {
  for (const dir of agentHomes("codex", read)) {
    const stored = await rows(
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
        if (row.prompt !== null && typeof row.prompt !== "string") read.prompts.add("A prompt of Codex can't be read.");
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
  for (const row of await rows(file, sql, read, "T3 Code", "The scheduled tasks of T3 Code")) await each(read, () => {
    const found = t3Schedule(row, now);
    if (!found) {
      read.odd++;
      return;
    }
    if (row.prompt !== null && typeof row.prompt !== "string") read.prompts.add("A prompt of T3 Code can't be read.");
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
    return at === "nothing" && inTheWay(file) ? "hidden" : at;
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

/** `maxCopy` is a parameter for the self-test, which can't make a database of the real limit's size. */
export async function loadOutsideSchedules(now = new Date(), maxCopy = MAX_COPY): Promise<OutsideSchedules> {
  const shut = closed();
  if (shut) return { tools: TOOLS.map(([tool]) => ({ tool, ...shut, schedules: [] })) };
  const tools: OutsideSchedules["tools"] = [];
  for (const [tool, name, reader] of TOOLS) {
    const read: Read = { found: [], problems: new Set(), prompts: new Set(), odd: 0, maxCopy };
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
    const wrong = [...read.prompts, ...read.problems];
    tools.push({ tool, state: wrong.length ? "unreadable" : schedules.length ? "ok" : "none", ...(wrong.length && !read.problems.size ? { whole: true } : {}), reason: wrong.join(" ") || null, schedules });
  }
  return { tools };
}
