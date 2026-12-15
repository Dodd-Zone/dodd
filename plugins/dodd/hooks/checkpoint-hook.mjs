// Claude Code hook: the pre-compaction checkpoint and the session facts (T-0118).
//
//   node checkpoint-hook.mjs precompact     PreCompact: print the instruction that makes the
//                                           compaction summary keep decisions, changes, open
//                                           items and ids (stdout of PreCompact feeds the
//                                           summary), then append the session facts
//   node checkpoint-hook.mjs postcompact    PostCompact: write the local checkpoint from the
//                                           compaction summary and the transcript's facts
//   node checkpoint-hook.mjs session-start  SessionStart (compact): one line naming the checkpoint
//   node checkpoint-hook.mjs facts <event>  Stop / SessionEnd: append the session facts
//
// Files (machine state, never committed): <workspace>/.dodd/sessions/<session>/checkpoint.md
// and facts.jsonl (packages/lessons/src/checkpoint.mjs, facts.mjs).
//
// Guarantees: it never blocks or delays a compaction or a stop: always exit 0, never a
// `decision`, `continue` or stderr; any error is silent; it stops itself after 3 s.
// Off: DODD_CHECKPOINT=0 (all of it), DODD_LESSONS=0 (every Dodd hook), and
// DODD_LESSONS_STOP=0 (scheduled Claude jobs) skips it too.

import { collectFacts } from "../../../packages/lessons/src/facts.mjs";
import { CHECKPOINT_INSTRUCTION, writeCheckpoint } from "../../../packages/lessons/src/checkpoint.mjs";
import { checkpointFile } from "../../../packages/lessons/src/session-home.mjs";
import { findWorkspace } from "../../../packages/lessons/src/store.mjs";
import { aliasLegacyEnv } from "../../../packages/lessons/src/names.mjs";
import fs from "node:fs";
import path from "node:path";

aliasLegacyEnv();
// Never hold up the harness: whatever is still running after 3 s is abandoned.
setTimeout(() => process.exit(0), 3000).unref();

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const done = () => resolve(data);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", done);
    process.stdin.on("error", done);
    setTimeout(done, 2000).unref();
  }).finally(() => process.stdin.destroy());
}

const off = () => process.env.DODD_CHECKPOINT === "0" || process.env.DODD_LESSONS === "0" || process.env.DODD_LESSONS_STOP === "0";
const harness = () => process.env.DODD_HARNESS || "claude-code";

async function main() {
  const mode = process.argv[2];
  if (off() || !["precompact", "postcompact", "session-start", "facts"].includes(mode)) return;
  // PreCompact: the instruction first, before any I/O, so a slow disk cannot lose it.
  if (mode === "precompact") process.stdout.write(`${CHECKPOINT_INSTRUCTION}\n`);
  let input = {};
  try {
    input = JSON.parse((await readStdin()) || "{}");
  } catch {
    return;
  }
  const ws = findWorkspace(input.cwd || process.cwd());
  const sessionId = input.session_id;
  if (!ws || !sessionId) return;

  if (mode === "precompact") {
    collectFacts(ws, { sessionId, transcriptPath: input.transcript_path, harness: harness(), event: `precompact:${input.trigger ?? "unknown"}` });
  } else if (mode === "postcompact") {
    writeCheckpoint(ws, { sessionId, harness: harness(), trigger: input.trigger ?? null, summary: input.compact_summary ?? null, transcriptPath: input.transcript_path ?? null });
  } else if (mode === "session-start") {
    if (input.source !== "compact") return;
    const file = checkpointFile(ws, sessionId);
    if (!fs.existsSync(file)) return;
    const rel = path.relative(ws, file).replace(/\\/g, "/");
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "SessionStart",
          additionalContext: `Dodd: a checkpoint of this session from before the compaction is in ${rel} (decisions, changes, open items, ids). Read it when you need them, and when you log the session (dodd:session-summary).`,
        },
      }),
    );
  } else if (mode === "facts") {
    collectFacts(ws, { sessionId, transcriptPath: input.transcript_path, harness: harness(), event: process.argv[3] || "stop" });
  }
}

// No process.exit() on the normal path: it can cut off piped stdout.
main().catch(() => {}).finally(() => (process.exitCode = 0));
