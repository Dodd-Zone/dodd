// T3 delivers a delegated assignment as an ordinary prompt without agent_id.
// A quoted marker or a T3 thread alone is insufficient. The note of a linked environment names both ends as JSON strings.
const ASSIGNMENT = /^\[T3 Code: the agent in T3 thread "[^"\r\n]+"(?: on (?:linked|another) environment "(?:[^"\\\r\n]|\\.)+")? sent this message, not the user\.(?: You are running on (?:the machine it was sent to|"(?:[^"\\\r\n]|\\.)*"), not on that environment\.)?\](?:\r?\n|$)/;

export function isT3Assignment(prompt, env) {
  return Boolean(env.T3CODE_THREAD_ID && typeof prompt === "string" && ASSIGNMENT.test(prompt));
}

const NOTE = "<task-notification>";
const NOTE_END = "</task-notification>";
// T3 Code's fixed sentences about finished tasks, whole, so that words typed behind them still count.
const T3_SHORT = /^Delegated task(?: finished\. Read the result with task_status \{[^\r\n]*\}|s finished\. Call task_status once per taskId in \[[^\r\n]*\])\s*$/;
const T3_QUESTIONS = /^(?:Delegated task \(…[^\r\n]{1,4}\) left a question open\. [^\r\n]*\r?\n\r?\n)+/;
const T3_LABEL = '(?:"[^\\r\\n]*" )?\\[[a-z_]+\\](?: in child thread \\S+)? \\(…[^\\s()]{1,4}\\)';
const T3_NO_RESULT = new RegExp(`^Delegated task (?:\\S+ reached a terminal state|${T3_LABEL})\\. Use task_status with taskId \\S+ to read the result\\.\\s*$`);
const T3_RESULT = new RegExp(`^Delegated task ${T3_LABEL}:\\r?$`);

// The report of a child that comes back is handed to the prompt hook like a prompt, without agent_id:
// Claude Code's <task-notification>, and the message of T3 Code about a finished delegated task.
export function isChildReport(prompt, env) {
  if (typeof prompt !== "string") return false;
  const notes = prompt.trim().split(NOTE_END);
  // Nothing may stand before, between or behind the notifications.
  if (notes.length > 1 && notes.pop() === "" && notes.every(note => note.trimStart().startsWith(NOTE))) return true;
  if (!env.T3CODE_THREAD_ID || !prompt.startsWith("Delegated task")) return false;
  if (T3_SHORT.test(prompt)) return true;
  // One line for each task, until one brings its result: from there on the text is the child's.
  for (const line of prompt.replace(T3_QUESTIONS, "").split("\n")) {
    if (T3_RESULT.test(line)) return true;
    if (line.trim() && !T3_NO_RESULT.test(line)) return false;
  }
  return true;
}

// A later handoff in an owner session must not silence its log reminder.
export function delegatedClaudeSession(transcript, env) {
  if (!env.T3CODE_THREAD_ID || (env.DODD_HARNESS && env.DODD_HARNESS !== "claude-code")) return false;
  for (const [line] of transcript.matchAll(/[^\r\n]+/g)) {
    let row;
    try { row = JSON.parse(line); } catch { return false; }
    if (row?.type !== "user" || row.isMeta || row.isSidechain) continue;
    const content = row.message?.content;
    if (!Array.isArray(content)) return isT3Assignment(content, env);
    if (content.every(block => block?.type === "tool_result")) continue;
    return isT3Assignment(content.find(block => block?.type === "text")?.text, env);
  }
  return false;
}

// Codex marks spawned children with thread_source "subagent" in session_meta.
// A recognized source wins over the T3 ID, including "user" for an owner.
export function delegatedCodexSession(transcript, env = {}) {
  const first = String(transcript).split(/\r?\n/, 1)[0];
  let row;
  try {
    row = JSON.parse(first);
  } catch {
    // Unreadable metadata leaves the source unknown.
  }
  const source = row?.type === "session_meta" ? row.payload?.thread_source : undefined;
  if (source === "subagent") return true;
  if (source === "user") return false;
  return delegatedThreadId(env);
}

// T3 names a delegated task's thread "thread:delegated-task:...".
export function delegatedThreadId(env) {
  return /^thread:delegated-task:/.test(String(env.T3CODE_THREAD_ID ?? ""));
}

/** Is this session a delegated child, whose last message is its result? */
export function delegatedSession(transcript, env) {
  const harness = env.DODD_HARNESS || "claude-code";
  if (harness === "claude-code") return delegatedClaudeSession(transcript, env);
  if (harness === "codex") return delegatedCodexSession(transcript, env);
  return delegatedThreadId(env);
}
