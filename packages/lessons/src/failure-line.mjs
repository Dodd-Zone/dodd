// Which line of a failed command says why it failed, and which answers a workspace counts as no failure.
// The hooks load this file and run it on any output: it imports nothing that needs an install, looks only at the
// end of a long output and at the start of a long line, and never throws.
import fs from "node:fs";
import path from "node:path";
import { parseSimpleYaml } from "../../core-lib/src/models.mjs";

/** An error line is looked for in this many characters at the end of an output. */
const LOOK_BACK = 64 * 1024;
/** Of a line, only its start is judged. */
const LINE_HEAD = 300;

/** "FAIL": a shorter line is no error line. */
const SHORTEST = 4;

const COLOUR = /\x1b\[[0-9;?]{0,20}[A-Za-z]/g;
/** What stands before the text of a line: blanks, and the bar of PowerShell 7. */
const LEAD = /^(?:\s|\|(?=\s))+/;

// Lines that speak of an error without being one: warnings, hints, a call in a stack trace, source code, a command that
// is only repeated, PowerShell's details below its message, a step that says it is fine, and Codex's heading "Script error:" above the message.
const OTHER = /^(?:\+ |at\s|hint:|help:|note:|= |npm (?:error|ERR!)(?: 404)?\s*$|npm (?:error|ERR!) (?:errno|syscall|path|cwd|workspace|location|command(?! failed)|A complete log)\b|(?:npm |\S{1,80}:\s)?\W{0,2}warn(?:ing)?\b|(?:OK|PASS(?:ED)?|SUCCESS)\b|[✓✔√]|throw |script error:\s*$|\[ERROR\]\s*(?:$|\[Help |To see the full|Re-run Maven|For more information)|raise |except |class |return |const |let |def |function |\/\/)/i;
// "0 errors", "no error found", "errors: 0": taken out before a line is judged.
const NONE = /\b(?:no|without|zero|0) (?:\w{1,20} )?(?:errors?|failures?|failed|failing|exceptions?|problems?)\b|\b(?:errors?|failures?|failed|fail|exceptions?)["']?\s{0,3}[:=]?\s{0,3}(?:0|none|null|false|\[\])(?=\s*(?:$|[,;)}\]]))/gi;

// They say that something failed, not why. They count only when no other line does.
const CLOSING = [
  /^(?:error:? )?(?:aborting due to|could not compile|failed to push some refs|test failed, to rerun|Command failed with exit code)/i,
  /^(?:make(?:\[\d+\])?: \*\*\*|npm (?:error|ERR!) (?:code|command failed)\b|\W{0,3}ELIFECYCLE\b|exit status [1-9]|FAILED \(|FAIL(?:ED)?$)/,
  /^\W{0,40}[1-9]\d* (?:\w{1,20} )?(?:errors?|failed|failures?|failing|problems?)\b/i,
  // What a runner says below the output of the step that failed: go test, npm, pnpm -r, turbo.
  /^FAIL\t\S{1,200}\t[\d.]{1,20}s$/,
  /^npm (?:error|ERR!) (?:Lifecycle script|Test failed|Failed at the|Exit status|This is probably not|\S{1,100}@\S{1,40} \S{1,40}: `)/,
  /^\W{0,3}ERR_PNPM_RECURSIVE_(?:RUN|EXEC)_FIRST_FAIL\b/,
  /^ERROR\s{1,3}(?:run failed: command|\S{1,100}#\S{1,60}: command)\s/,
];
const SUMMARY = /(?:^|\s)[1-9]\d* (?:errors?|failed|failures?|failing|problems?)\b|^\W{0,3}(?:fail|failed|failures|errors):? [1-9]/i;

// A finding of a linter, such as "F401 `os` imported" or "a.go:3:5: unused". It is taken only above a summary such as
// "Found 1 error": elsewhere the same signs can stand in any output.
const FINDING = /^(?:\S{1,200}:\d+:\d+:? )?[A-Z]{1,4}\d{3,4} (?:\[\*\] )?\S|^\S{1,200}:\d+:\d+: (?!note|info)\S/;

const REASON = [
  // error: …, fatal: …, error[E0308]: …, error TS2322: …, "error": …, panic: …
  /(?<![\w./\\-])(?:error|fatal|panic|exception)(?:\[[\w-]{1,40}\]| [A-Z]{1,8}\d{1,8}| \([^()]{1,80}\))?["']?\s{0,3}:(?!:)/i,
  // ValueError: …, Error [ERR_X]: …, System.IO.IOException: …
  /(?:^|[\s.:('"[])[A-Z]\w{0,80}(?:Error|Exception)(?: \[\w{1,60}\])?:(?=\s|$)|^[\w.$]{1,120}(?:Error|Exception)$/,
  // ERROR …, [FATAL] …, error Missing …, 3:5  error  …
  /(?:^|[\s[|])(?:ERROR|FATAL|CRITICAL)(?=[\s\]|])|^error [A-Z"'`]|^\d+:\d+\s+error\s|^\W{0,3}ERR_\w/,
  /^npm (?:error|ERR!) \S/,
  /^(?:Error response from|Exception calling|CONFLICT |! \[(?:remote )?rejected\]|Segmentation fault|Killed$)/i,
  /^(?:FAIL|FAILED|--- FAIL):?\s+\S|^not ok\b|^[✕✗✖×]\s+\S|\.\.\. ?FAILED$/,
  /(?:^|[:|)\]] )(?:cannot|can't|could not|couldn't|unable to|failed to) /i,
  /(?:command not found|no such file or directory|permission denied|access is denied|operation not permitted|connection refused|is not recognized as|the system cannot find the (?:file|path|drive)|unbound variable|syntax error|timed out)\b/i,
  /: (?:not found|does not exist|(?:invalid|illegal|unknown|unrecognized) (?:option|argument|command)\b)/i,
];

const NPM = /^npm (?:error|ERR!)/;

/** 2: the line says why something failed; 1: only that it did; 0: neither. */
function weight(line) {
  if (!line || OTHER.test(line)) return 0;
  const text = line.replace(NONE, "");
  if (CLOSING.some((re) => re.test(text))) return 1;
  if (REASON.some((re) => re.test(text))) return 2;
  return SUMMARY.test(text) ? 1 : 0;
}

const judged = (raw) => {
  const head = raw.slice(0, LINE_HEAD);
  return (head.includes("\x1b") ? head.replace(COLOUR, "") : head).replace(LEAD, "").trimEnd();
};

/**
 * The last line that says why a command failed: { start, end } in the text, or null. Without one, the last line that
 * says only that it failed ("1 failed, 3 passed"). Of a block of npm errors it is the first such line.
 */
export function failureLine(text) {
  const floor = Math.max(0, text.length - LOOK_BACK);
  let found = null;
  let block = false;
  let summary = false;
  let wrapper = false;
  const tail = text.slice(floor);
  // Both signs end a line. Each place is looked up once: a search per line would walk to the start of the text each time.
  let nl = tail.length;
  let cr = tail.length;
  for (let end = text.length; end > floor; ) {
    const at = end - floor;
    if (nl >= at) nl = at ? tail.lastIndexOf("\n", at - 1) : -1;
    if (cr >= at) cr = at ? tail.lastIndexOf("\r", at - 1) : -1;
    const start = floor + Math.max(nl, cr) + 1;
    // The first line in reach may have begun before it: its start is out of sight, so it is not judged.
    if (start === floor && floor > 0) break;
    if (end - start >= SHORTEST) {
      const line = judged(text.slice(start, Math.min(end, start + LINE_HEAD)));
      if (block && !NPM.test(line)) return found;
      const w = weight(line);
      if (w === 2) {
        found = { start, end };
        block = NPM.test(line);
        if (!block) return found;
      } else if (w === 1 && (!found || (wrapper && !WRAPPER.test(line)))) {
        // "1 failed, 3 passed" says more than the "make: *** Error 1" below it.
        wrapper = WRAPPER.test(line);
        found = { start, end };
        summary = SUMMARY.test(line);
      } else if (summary && !OTHER.test(line) && FINDING.test(line)) return { start, end };
    }
    end = start - 1;
  }
  return found;
}

// ------------------------------------------------------------------ answers that are no failure

/** The hook compares every failure with every entry, so a list has an end. */
const ENTRIES_MAX = 200;

// Signs alone, such as the "{" of a broken line, would match far too much.
const usable = (x) => typeof x === "string" && /[\p{L}\p{N}]/u.test(x);

/** What make, npm, pnpm, yarn and turbo say when the command that they ran ended with an error code. */
const WRAPPER = /^(?:make(?:\[\d+\])?: \*\*\* \[|npm (?:error|ERR!) (?:Lifecycle script|code (?:\d|ELIFECYCLE)|command failed)|\W{0,3}ELIFECYCLE\b|(?:error:? )?Command failed with exit code|\W{0,3}ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL\b|ERROR\s{1,3}(?:run failed: command|\S{1,100}#\S{1,60}: command)\s)/;

/** Whether a line begins with the entry, as whole words. */
function beginsWith(text, at, entry) {
  const next = at + entry.length;
  return text.startsWith(entry, at) && !(/[\p{L}\p{M}\p{N}_]$/u.test(entry) && /^[\p{L}\p{M}\p{N}_]/u.test(text.slice(next, next + 2)));
}

/** Whether only blanks and colour codes stand before a place in its line. */
function startsLine(text, at) {
  // Most places are in the middle of a line, and the sign before them says so.
  if (at > 0 && !/[\sm]/.test(text[at - 1])) return false;
  const before = text.slice(Math.max(0, at - 60), at).replace(COLOUR, "");
  return /(?:^|[\r\n])[ \t]*$/.test(at > 60 ? `x${before}` : before);
}

/** The start of a long output and its last whole lines. */
function ends(text) {
  if (text.length <= LOOK_BACK) return text;
  const line = text.indexOf("\n", text.length - LOOK_BACK);
  return `${text.slice(0, 4000)}\n${line === -1 ? "" : text.slice(line + 1)}`;
}

/**
 * Whether an output is an answer that the workspace lists as no failure: one of its lines begins with an entry, and no
 * line beside it says that something failed. `found` is what failureLine() found in the output. Of a long output only
 * the start and the end are searched.
 */
export function isNoFailure(output, found, entries) {
  // "make: *** [gate] Error 1" says only that the step below it ended with an error code: so does an answer in the list.
  const line = found && !WRAPPER.test(judged(output.slice(found.start, found.end))) ? found : null;
  const text = line ? output : ends(output);
  for (const raw of Array.isArray(entries) ? entries : []) {
    if (!usable(raw)) continue;
    const entry = raw.trim();
    if (line) {
      if (beginsWith(judged(text.slice(line.start, line.end)), 0, entry)) return true;
      continue;
    }
    for (let at = text.indexOf(entry); at !== -1; at = text.indexOf(entry, at + entry.length)) {
      if (startsLine(text, at) && beginsWith(text, at, entry)) return true;
    }
  }
  return false;
}

/** `lessons.notFailures` of <workspace>/dodd.config.yaml; [] without it or when the file can't be read. Never throws. */
export function readNotFailures(ws) {
  try {
    const raw = fs.readFileSync(path.join(ws, "dodd.config.yaml"), "utf8");
    if (!/^lessons\s*:/m.test(raw)) return [];
    const list = parseSimpleYaml(raw)?.lessons?.notFailures;
    return Array.isArray(list) ? list.slice(0, ENTRIES_MAX).filter(usable) : [];
  } catch {
    return [];
  }
}

/** What is wrong with `lessons.notFailures`, one sentence for each entry that is skipped. */
export function notFailuresProblems(list) {
  if (list === undefined || list === null) return [];
  const where = "lessons.notFailures in dodd.config.yaml";
  if (!Array.isArray(list)) return [`${where} is not a list, so it is skipped`];
  const over = list.length > ENTRIES_MAX ? [`${where} has ${list.length} entries; only the first ${ENTRIES_MAX} are used`] : [];
  return over.concat(list.slice(0, ENTRIES_MAX).flatMap((x, i) => usable(x) ? [] : [`${where}: entry ${i + 1} is ${typeof x === "string" ? "without a letter or a digit" : "not a text (put it in quotes)"}, so it is skipped`]));
}
