// T3 delivers a delegated assignment as an ordinary prompt without agent_id.
// A quoted marker or a T3 thread alone is insufficient.
export function isT3Assignment(prompt, env) {
  return Boolean(env.T3CODE_THREAD_ID && typeof prompt === "string" &&
    /^\[T3 Code: the agent in T3 thread "[^"\r\n]+" sent this message, not the user\.\](?:\r?\n|$)/.test(prompt));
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

// A Codex rollout opens with a session_meta row. Codex marks a spawned child
// there with thread_source "subagent": T3 delegated tasks and Codex-native
// sub-agents alike. A T3 assignment header later in an owner thread (a child
// reporting back) leaves thread_source "user", so it never matches.
export function delegatedCodexSession(transcript) {
  const first = String(transcript).split(/\r?\n/, 1)[0];
  try {
    const row = JSON.parse(first);
    return row?.type === "session_meta" && row.payload?.thread_source === "subagent";
  } catch {
    return false;
  }
}

// T3 names a delegated task's thread "thread:delegated-task:...". Used only where the harness
// leaves no transcript marker (Antigravity), so an owner thread is never matched.
export function delegatedThreadId(env) {
  return /^thread:delegated-task:/.test(String(env.T3CODE_THREAD_ID ?? ""));
}

/** Is this session a delegated child, whose last message is its result? */
export function delegatedSession(transcript, env) {
  const harness = env.DODD_HARNESS || "claude-code";
  if (harness === "claude-code") return delegatedClaudeSession(transcript, env);
  if (harness === "codex") return delegatedCodexSession(transcript);
  return delegatedThreadId(env);
}
