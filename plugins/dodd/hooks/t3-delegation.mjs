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
