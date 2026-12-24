// What was said in a session, line by line: the words of the person and of the
// agent, without what the harness adds. The session readers build titles and
// timelines from it (claude-sessions.cjs, codex-sessions.cjs), the search index
// its text (sessions-index.cjs), so the three agree on what counts as said.

const { withoutT3Note } = require('./sessions-shared.cjs');

// ---- Claude Code ----

const NOISE_PREFIXES = [
  /^<task-notification\b/i,
  /^<local-command-(?:caveat|stdout|stderr)\b/i,
  /^<bash-(?:input|stdout|stderr)\b/i,
  /^<command-(?:name|message|args)>/i,
];
// Blocks the harness adds to a user line; what is left is what the person typed.
const INJECTED_BLOCKS = /<(system-reminder|task-notification|artifact-view-context|ci-monitor-event|side-sessions-event)\b[^>]*>[\s\S]*?(<\/\1>|$)/g;

function isLocalEcho(s) {
  return /^<(local-command-(?:caveat|stdout|stderr)|bash-(?:input|stdout|stderr)|command-(?:name|message|args))\b/i.test(s);
}

function isCleanContent(content, isMeta) {
  if (isMeta) return false;
  if (!content) return false;
  for (const re of NOISE_PREFIXES) if (re.test(content)) return false;
  return true;
}

/** Text blocks of a message, newlines kept (flattenContent collapses them). */
function textBlocks(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => typeof c === 'string' || (c && c.type === 'text' && typeof c.text === 'string'))
    .map((c) => (typeof c === 'string' ? c : c.text))
    .join('\n\n');
}

/** What the person typed on a user line: `{ text }`, `{ text, command: true }`
 *  for a slash command, with `shell: true` for one typed with "!", or null when
 *  it is not something they typed (tool results, meta lines, local command
 *  output). */
function claudeTyped(obj) {
  if (obj.isMeta) return null;
  const raw = textBlocks(obj.message.content).replace(INJECTED_BLOCKS, '').trim();
  if (!raw) return null;
  if (/^\[Request interrupted by user[^\]]*\]$/.test(raw)) return null;
  // A shell command, and what it printed, whatever tags stand in them.
  const shell = /^<bash-input>\s*([\s\S]*?)\s*<\/bash-input>/.exec(raw);
  if (shell && shell[1]) return { command: true, shell: true, text: `! ${shell[1]}` };
  if (/^<bash-/i.test(raw)) return null;
  // A slash command the person ran shows as the command, before the noise
  // check (whose prefixes include the command tags).
  const cmd = raw.match(/<command-name>\s*([^<]+?)\s*<\/command-name>/);
  if (cmd) {
    const argsM = raw.match(/<command-args>([\s\S]*?)<\/command-args>/);
    const a = argsM ? argsM[1].trim() : '';
    return { command: true, text: a ? `${cmd[1]} ${a}` : cmd[1] };
  }
  if (isLocalEcho(raw) || !isCleanContent(raw, false)) return null;
  return { text: raw };
}

/** The words on one line of a Claude Code file, or '' (`child`: the file of a subagent, whose lines are all sidechain lines). */
function claudeSaid(obj, child) {
  if (!obj.message || (obj.isSidechain === true && !child)) return '';
  if (obj.type === 'user') {
    const typed = obj.isCompactSummary ? null : claudeTyped(obj);
    return typed ? withoutT3Note(typed.text) : '';
  }
  // The harness writes its own errors as replies of the agent.
  if (obj.type !== 'assistant' || obj.isApiErrorMessage || obj.message.model === '<synthetic>') return '';
  return textBlocks(obj.message.content).trim();
}

// ---- Codex ----

// Context Codex sends as a user message, not typed by the person.
const INJECTED_LEAD = /^(?:<(?:environment_context|user_instructions|turn_aborted|subagent_notification|recommended_plugins|image)\b|# (?:AGENTS\.md instructions|Files mentioned|Chrome tabs|Codex\b))/i;
const IDE_REQUEST = /## My request for Codex:\s*([\s\S]*)$/i;
const TASK_BLOCK = /^<task>\s*([\s\S]*?)\s*(?:<\/task>[\s\S]*)?$/i;

/** The text parts of a message's content, joined. */
function messageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((c) => c && (c.type === 'input_text' || c.type === 'output_text' || c.type === 'text') && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n\n');
}

/** What the person typed in a user message, or null when Codex added it. */
function codexTyped(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const task = TASK_BLOCK.exec(t);
  if (task) return task[1].trim() || null;
  const ide = IDE_REQUEST.exec(t);
  if (ide) return ide[1].trim() || null;
  if (/^# Context from\b/i.test(t)) return null;
  if (INJECTED_LEAD.test(t)) return null;
  return t;
}

/** The words on one line of a Codex file, or ''. */
function codexSaid(obj) {
  const p = obj.payload || {};
  if (obj.type !== 'response_item' || p.type !== 'message') return '';
  if (p.role === 'user') return withoutT3Note(codexTyped(messageText(p.content)) || '');
  return p.role === 'assistant' ? messageText(p.content).trim() : '';
}

module.exports = { INJECTED_BLOCKS, isLocalEcho, isCleanContent, textBlocks, claudeTyped, claudeSaid, messageText, codexTyped, codexSaid };
