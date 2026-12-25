// What the approval guard (lessons-hook.mjs) and the git guard (git-guard-lib.mjs) answer when they stop a call.
//
// They block and name the right way. They ask the user only for a few exact commands, each alone in its call
// (exactCommand): writing the pack lock, trusting a pack source, giving a pack rights, restoring a backup, and, while a
// release is being prepared, a merge into main or the release session's own merge into stage. A question shows the whole
// command and a short code of the call, so an answer that is remembered for a session never fits another call. In Claude
// Code they also ask about what an Edit or Write changes in this computer's registry or in the switches of Dodd's hooks
// (guard-files.mjs): that question tells every change.
//
// Nothing here decides whether a call is stopped; that stays with the two guards. The exceptions they use are here too:
// the text of a message to another T3 thread (withoutProse) and a commit of the unchanged pack lock (commitsLock).

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The longest reason a harness gets. */
export const REASON_MAX = 1200;
/** The longest command that is asked about: a question shows all of it. */
const COMMAND_MAX = 800;

/** The end of a text about protected files or commands, which often only stand in a text. */
const TEXT_WAY = "If the name only stands in a text, or you only want to look: write files with Write or Edit, and read with Read or Grep.";
const NO_DETOUR = "Blocked, and not to be done in another way.";
const alone = (command) => `${command}, unchanged and alone in one call: the user is asked once.`;

/** Per kind of protected thing: what it is and the right way to change it. */
export const TEXTS = {
  lessons: "Dodd: lesson approvals (.dodd/lessons) change only by the user's click on Review (/review/lessons). For a change, run `lessons.mjs approve <id> --print` and give the user the link.",
  activation: "Dodd: approvals of skills, checks and apps (.dodd/activation) change only by the user's click on Review (/review/activation). For a change, run `activation.mjs approve --print` and give the user the link.",
  knowledge: "Dodd: the stored knowledge updates keep the old texts, so they are never written by hand, and an update that waits is the user's decision (/review/updates). For a correction, use knowledge_propose_update with `apply: true`.",
  registry: "Dodd: .dodd/machine.yaml holds this computer's folders and the pack switch. For a change, use Edit or Write in Claude Code: a project's folders are free, the rest asks the user once. It stays one plain YAML document. In Codex or Antigravity, do this step in a Claude thread.",
  projectGrant: "Dodd: what a project app may do, and what it sends, is the user's click on the project's page. For a change, give the user that page.",
  lock: `Dodd: the pack lock decides which pack files may load. For a change, run \`dodd packs lock --preview\`, then ${alone("the `dodd packs lock --write ...` line it prints")} To commit the file, run \`node <core>/ops/scripts/commit-content.mjs --paths dodd.packs.lock.json\` alone.`,
  trust: `Dodd: pack trust is the user's decision. For a change, run \`dodd packs trust <owner>/<repo>\` for the preview, then ${alone("the `--write` line it prints")}`,
  grant: `Dodd: a pack gets rights only from the user. For a change, run \`dodd pack-grant ...\` without --yes for the preview, then ${alone("the command it prints (several joined with `&&`)")}`,
  restore: `Dodd: a restored backup brings old approvals back. For a real restore, run ${alone("`node <core>/ops/scripts/state-backup.mjs restore <backup> --ws <workspace>`")}`,
  browser: "Dodd: this would open a page in the user's browser. Add `--print` (lessons, activation) or `--plan` (dodd open) and give the user the link.",
  browserTool: "Dodd: this page holds the user's own approvals, so a scripted browser stays away from it. Give the user the link, or test on a made-up workspace.",
  cleanup: "Dodd: after a failed `cd` this would delete the real .dodd folder. Delete the trial folder by its full path, alone in one call.",
  answers: "Dodd: the user's answers (.dodd/decisions) and the reports of problems (.dodd/feedback) are never written by hand, nor sent to the dashboard's addresses by an agent. Ask with decision_ask and report with feedback_report; the user answers on the dashboard.",
  program: "Dodd: this belongs to the installed Dodd, which only an update changes. For a change, work in a worktree of the repository and open a pull request (docs/shipping.md).",
  hooks: "Dodd: this part of the settings switches Dodd's hooks on. For a change, use Edit or Write in Claude Code: the user is asked once. In Codex or Antigravity, do this step in a Claude thread. Every other setting is free: use Edit for it.",
  folder: "Dodd: the .dodd folder holds the user's approvals, so it is never deleted, moved or overwritten as a whole. Name the one file or folder in it that must go; for a trial workspace, give its full path.",
};
/** The kinds whose names often stand in a text that is only written or read. */
const NAMED_IN_TEXT = new Set(["lessons", "activation", "knowledge", "registry", "projectGrant", "lock", "trust", "grant", "restore", "folder", "answers"]);
export const TOO_LONG = "Dodd: this call is too long to be checked in time. Save its text with Write and make a short call.";

/** The words of `text` that `re` finds, up to the next space or quote on both sides, or "". */
export function wordsAt(text, re) {
  const m = re.exec(text);
  if (!m) return "";
  const edge = /[\s"'`]/;
  let from = m.index;
  let to = m.index + m[0].length;
  while (from > 0 && m.index - from < 40 && !edge.test(text[from - 1])) from--;
  while (to < text.length && to - m.index < 80 && !edge.test(text[to])) to++;
  return shown(text.slice(from, to)) || shown(m[0]) || "?";
}
/** A text as one short line for a reason. */
export function shown(text) {
  const line = String(text).replace(/[\s\p{C}]+/gu, " ").trim();
  return line.length > 90 ? `${line.slice(0, 88)}…` : line;
}

/**
 * The reason of a block. `hits`: [{ kind, words }], what was reached and the words that say so, in the order of the
 * checks, each kind once. None: the check did not finish.
 */
export function blockText(hits, room = REASON_MAX) {
  if (!hits.length) return TOO_LONG;
  const end = `${hits.some((h) => NAMED_IN_TEXT.has(h.kind)) ? `${TEXT_WAY} ` : ""}${NO_DETOUR}`;
  let text = "";
  for (const { kind, words } of hits) {
    const next = `${text ? " | " : ""}${TEXTS[kind]} Stopped by: "${words}".`;
    if (text && text.length + next.length + end.length + 1 > room) break;
    text += next;
  }
  return `${text} ${end}`;
}

/** A short code of exactly this call: the tool, its folder and its whole input. */
export function callId(input, cwd = input?.cwd) {
  let text;
  try {
    text = JSON.stringify([input.tool_name, cwd, input.tool_input]);
  } catch {
    text = randomUUID();
  }
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

const QUESTIONS = {
  lock: "change which pack files may load",
  trust: "trust this pack source",
  grant: "change what a pack may do",
  restore: "restore this private backup, with the approvals it holds",
};
/** The question about one exact command (exactCommand). `what`: for a merge, what it does. */
export function askText(kind, input, cwd = input?.cwd, what = QUESTIONS[kind]) {
  return `Dodd asks the user: ${what}? The call runs exactly this, in ${shown(cwd ?? "?")}: ${String(input.tool_input.command).trim()} (code ${callId(input, cwd)})`;
}

/** The question about what an Edit or Write changes (guard-files.mjs): all of it, and the file. */
export function askFileText(changes, file, input, cwd = input?.cwd) {
  const place = String(file).replace(/\p{C}+/gu, " ");
  return `Dodd asks the user: ${changes.join("; ")}? The call changes ${place.length > 240 ? `…${place.slice(-240)}` : place} (code ${callId(input, cwd)})`;
}

// ---------------------------------------------------------------------------
// The exact commands
// ---------------------------------------------------------------------------

/**
 * The words of a command that Bash and PowerShell read alike, or null: plain words, and words in double quotes with no
 * variable, substitution or escape. A backslash counts only inside quotes and before a name, so it can't escape anything.
 */
const WORD_RE = /(?:"((?:[\p{L}\p{N} .,:;/_@+=()#'-]|\\(?=[\p{L}\p{N}._]))+)"|([\w.,:/@+=-]+))(?: +|$)/uy;
function wordsOf(command) {
  if (typeof command !== "string" || command.length > COMMAND_MAX) return null;
  const text = command.trim();
  const words = [];
  WORD_RE.lastIndex = 0;
  while (WORD_RE.lastIndex < text.length) {
    const m = WORD_RE.exec(text);
    if (!m) return null;
    words.push(m[1] ?? m[2]);
  }
  return words.length ? words : null;
}

const ID = /^[A-Za-z0-9][\w.-]*$/;
const PLACE = /^[^-\s@=,][^@=,;#']*$/;
const PLAN = /^[0-9a-f]{12,64}$/;
/**
 * The commands a question may be about: the program, the words in their order, then the options, each with the form of
 * its value (true: none). An option not listed, a needed one that is missing, or one given twice is no exact command.
 */
const COMMANDS = [
  { kind: "lock", program: "dodd", words: ["packs", "lock"], options: { "--write": true, "--expected-plan": PLAN, "--json": true, "--ws": PLACE, "--adopt": /^[A-Za-z0-9][\w.-]*@[0-9a-f]{8,64}$/, "--remove": ID }, need: ["--write", "--expected-plan"], many: ["--adopt", "--remove"] },
  { kind: "trust", program: "dodd", words: ["packs", "trust", /^[A-Za-z0-9][\w.-]*\/[\w.-]+$/], options: { "--write": true, "--expected-plan": PLAN, "--json": true, "--ws": PLACE, "--url": /^(?:(?:https|ssh):\/\/[\w./:@-]+|git@[\w.-]+:[\w.-]+\/[\w.-]+)$/ }, need: ["--write", "--expected-plan"] },
  { kind: "grant", program: "dodd", words: ["pack-grant", "task", ID], options: { "--projects": /^[A-Z][A-Z0-9]*(?:,[A-Z][A-Z0-9]*)*$/, "--yes": true, "--confirm": PLAN, "--json": true, "--ws": PLACE }, need: ["--projects", "--yes", "--confirm"] },
  { kind: "grant", program: "dodd", words: ["pack-grant", "revoke-task", ID], options: { "--yes": true, "--confirm": PLAN, "--json": true, "--ws": PLACE }, need: ["--yes", "--confirm"] },
  { kind: "grant", program: "dodd", words: ["pack-grant", /^(?:tool|revoke-tool)$/, ID, ID], options: { "--yes": true, "--confirm": PLAN, "--json": true, "--ws": PLACE }, need: ["--yes", "--confirm"] },
  { kind: "restore", program: "state-backup.mjs", words: ["restore", PLACE], options: { "--ws": PLACE, "--json": true, "--merge": true }, need: ["--ws"] },
  { kind: "merge", program: "gh", words: ["pr", "merge", /^[1-9]\d{0,8}$/], options: { "--repo": /^[\w.-]+\/[\w.-]+$/, "--merge": true, "--squash": true, "--rebase": true, "--auto": true, "--admin": true, "--match-head-commit": /^[0-9a-f]{40}$/ }, need: ["--repo"] },
];

/** The program of a command and the words after it: `dodd`, `gh`, or `node <path>/<script>` (`dodd.mjs` counts as dodd). */
function programOf(words) {
  if (words[0] === "dodd" || words[0] === "gh") return [words[0], words.slice(1)];
  if (words[0] !== "node" || !PLACE.test(words[1] ?? "")) return [];
  const script = words[1].split(/[\\/]/).at(-1);
  return [script === "dodd.mjs" ? "dodd" : script, words.slice(2)];
}

/** The words and options of a command when they have exactly the form of `spec`, else null. */
function fits(rest, spec) {
  const words = [];
  const options = {};
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i] === "-R" && spec.kind === "merge" ? "--repo" : rest[i];
    if (!name.startsWith("-")) {
      words.push(name);
      continue;
    }
    const form = Object.hasOwn(spec.options, name) ? spec.options[name] : null;
    if (!form || (name in options && !spec.many?.includes(name))) return null;
    const value = form === true ? true : rest[++i];
    if (form !== true && !form.test(value ?? "")) return null;
    options[name] = value;
  }
  if (words.length !== spec.words.length || !spec.need.every((n) => n in options)) return null;
  return spec.words.every((w, i) => (typeof w === "string" ? w === words[i] : w.test(words[i]))) ? { words, options } : null;
}

/**
 * Is the whole command one of COMMANDS, with nothing before, after or around it? Returns { kind, words, options }, else
 * null. Only pack rights may be joined with `&&`, because one approval often covers several.
 */
export function exactCommand(command) {
  const steps = typeof command === "string" && command.length <= COMMAND_MAX ? command.trim().split(/ && /) : [];
  const found = steps.map((step) => {
    const [program, rest] = programOf(wordsOf(step) ?? []);
    if (!program) return null;
    for (const spec of COMMANDS) {
      const fit = spec.program === program && fits(rest, spec);
      if (fit) return { kind: spec.kind, ...fit };
    }
    return null;
  });
  if (!found.length || found.includes(null) || (found.length > 1 && !found.every((f) => f.kind === "grant"))) return null;
  return found[0];
}

// ---------------------------------------------------------------------------
// The exceptions
// ---------------------------------------------------------------------------

/** T3's own message tools and the fields that hold prose. The thread that gets it goes through the guard with its own calls. */
const PROSE = { t3_thread_send: ["message"], delegate_task: ["task", "title"], t3_thread_launch: ["message", "title"], create_threads: ["prompt", "title"] };
/** The input of a call without the prose of such a message; every other field and every other tool stays as it is. */
export function withoutProse(tool, input) {
  const name = /^mcp__t3-code__(\w+)$/.exec(tool)?.[1] ?? "";
  if (!Object.hasOwn(PROSE, name) || !input || typeof input !== "object") return input;
  const strip = (value) => (value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, PROSE[name].includes(k) && typeof v === "string" ? "" : v]))
    : value);
  if (name !== "create_threads") return strip(input);
  return { ...input, ...(Array.isArray(input.threads) ? { threads: input.threads.map(strip) } : {}) };
}

const COMMITTER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "ops", "scripts", "commit-content.mjs");
/**
 * Does the command only commit the pack lock as it is: this core's own commit-content.mjs, alone, with that one path
 * and at most a message? `cwd` null: the folder the command runs in is not known, so the script needs its full path.
 */
export function commitsLock(command, cwd) {
  const words = wordsOf(command);
  if (!words || words[0] !== "node" || words[2] !== "--paths" || words[3] !== "dodd.packs.lock.json") return false;
  if (words.length !== 4 && !(words.length === 6 && words[4] === "--message" && !words[5].startsWith("-"))) return false;
  if (!path.isAbsolute(words[1]) && !cwd) return false;
  const real = (file) => fs.realpathSync.native(path.resolve(cwd ?? path.sep, file));
  try {
    return real(words[1]) === real(COMMITTER);
  } catch {
    return false;
  }
}
