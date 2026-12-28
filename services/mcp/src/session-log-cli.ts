// `dodd log write`: the tool session_log_write for a session that has no MCP connection. ops/scripts/log-write.mjs
// reads the options and starts this under tsx with them as one JSON argument. The rules, the locks and the refusals are
// the tool's (session-log-tools.ts); here is only what a command needs besides: the text comes from a file, the session
// from the environment, and a task may be named by its key.
//
// Exit 0: the log is written; the tool's answer is on stdout. Exit 1: it isn't, and stderr says why.

import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { z } from "zod";
import { sessionIdsInHead } from "@dodd/lessons";
import { isSessionId, openTaskStore } from "@dodd/tasks";
import { presenceTask } from "./presence-tools.ts";
import { LOG_KINDS, SESSION_LOG_INPUT, sessionLogWrite, type SessionLogArgs } from "./session-log-tools.ts";
import type { Workspace } from "./server.ts";
import { workspaceFromEnv } from "./workspace-env.ts";

/** A refusal in words. */
class Refused extends Error {}

/** What the wrapper passes: the tool's fields, with a file in place of the content. */
type Given = Partial<Omit<SessionLogArgs, "content" | "dry_run">> & { file: string };

/** The file's text, every byte of it: one that isn't UTF-8 would be saved with other letters. */
function textOf(file: string): string {
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new Refused(code === "ENOENT" ? `There is no file ${file}.` : code === "EISDIR" ? `${file} is a folder.` : `${file} can't be read (${code ?? (e as Error).message}).`);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Refused(`${file} isn't UTF-8. Save it as UTF-8 and try again.`);
  }
}

/** Whose log it is: the session that runs this, else the one session that the header names. */
function sessionOf(text: string, env: NodeJS.ProcessEnv): string {
  const running = [...new Set([env.CLAUDE_CODE_SESSION_ID, env.CODEX_THREAD_ID].map((id) => id?.trim() ?? "").filter(isSessionId))];
  const named = sessionIdsInHead(text.replace(/^\uFEFF/, ""));
  // One program started from the other has both ids.
  const own = running.length > 1 ? running.filter((id) => named.includes(id)) : running.length ? running : named;
  if (own.length === 1) return own[0];
  throw new Refused("It is not clear which session this log is of. Name it with --session <id>.");
}

function argsOf({ file, ...given }: Given, ws: Workspace, env: NodeJS.ProcessEnv): SessionLogArgs {
  const content = textOf(file);
  let task = given.task;
  if (task !== undefined) {
    const found = presenceTask({
      idOf: (ref) => openTaskStore(ws).idOf(ref),
      listFromDisk: () => openTaskStore(ws).listFromDisk(),
    }, task, "look it up in content/tasks/ and pass the task's id");
    if ("error" in found) throw new Refused(found.error);
    task = found.task;
  }
  const kind = given.kind ?? Object.entries(LOG_KINDS).find(([, k]) => k.file === basename(file))?.[0] ?? "summary";
  const read = z.object(SESSION_LOG_INPUT).safeParse({ ...given, task, kind, content, session_id: given.session_id ?? sessionOf(content, env) });
  if (read.success) return read.data;
  throw new Refused(read.error.issues.map((i) => `--${String(i.path[0]).replace("session_id", "session").replace("_", "-")}: ${i.path[0] === "task" ? "a task's id (T-0042) or its key (ATLAS-12)" : i.message}`).join("; "));
}

/** The tool's refusal as text: the reason first, then what it names (the file, its version, the sessions). */
function refusalText(json: string): string {
  const { error, ...more } = JSON.parse(json) as Record<string, unknown>;
  const rows = Object.entries(more).map(([k, v]) => `  ${k}: ${Array.isArray(v) ? v.join("\n    ") : String(v)}`);
  const denied = /^(?:EROFS|EACCES|EPERM)\b/.test(String(error));
  return [error, ...(denied ? ["This program may not write there: its sandbox or the rights of the folder forbid it, or another program holds the file. Ask your user for the right to write into the workspace, then run the same command again; keep your text until then."] : []), ...rows, ...("version" in more ? ["In this command `if_version` is the option --if-version <version>."] : [])].join("\n");
}

function main(given: Given, env: NodeJS.ProcessEnv): number {
  try {
    const ws = workspaceFromEnv(env);
    if (typeof ws === "string") throw new Refused(`${ws} In this command that is --ws <folder>, which goes before DODD_HOME.`);
    const { isError, content } = sessionLogWrite(dirname(ws.contentDir), argsOf(given, ws, env));
    const answer = (content[0] as { text: string }).text;
    if (!isError) { console.log(answer); return 0; }
    throw new Refused(refusalText(answer));
  } catch (e) {
    console.error(`dodd: the log was not saved. ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

process.stdout.on("error", () => {}); // nobody reads the answer: the log is saved all the same
process.exitCode = main(JSON.parse(process.argv[2]) as Given, process.env);
