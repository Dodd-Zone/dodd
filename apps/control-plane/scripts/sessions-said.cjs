// Which words in a transcript a person typed or the agent said. The rule stands only here: the readers use it for
// titles, timelines and the search, sessions-index.cjs for its index, so that a session that is found shows the word.
//
// Nothing here masks. T3 Code's note stays in what claudeTyped and codexTyped give, since the page of a session reads
// there who wrote the message; claudeSaid and codexSaid leave it out.

const { withoutT3Note } = require('./sessions-shared.cjs');

const textsOf = (parts, isText) => parts.map((part) => (isText(part) ? part.text : null)).filter((text) => typeof text === 'string');

/** The texts of a message of Claude Code. */
function textBlocks(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = content.map((part) => (typeof part === 'string' ? { type: 'text', text: part } : part));
  return textsOf(parts, (part) => part?.type === 'text').join('\n\n');
}

const CODEX_TEXTS = new Set(['input_text', 'output_text', 'text']);

/** The texts of a message of Codex. */
function messageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return textsOf(content, (part) => CODEX_TEXTS.has(part?.type)).join('\n\n');
}

// ---- Claude Code ----

/** What Claude Code puts into a message by itself. For replace(INJECTED_BLOCKS, ''). */
const INJECTED_BLOCKS = /<(system-reminder|task-notification|artifact-view-context|ci-monitor-event|side-sessions-event)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/g;

const LOCAL_ECHO = /^<(?:local-command-(?:caveat|stdout|stderr)|bash-(?:input|stdout|stderr)|command-(?:name|message|args))\b[^>]*>/i;
const NOT_CLEAN = /^<(?:(?:task-notification|local-command-(?:caveat|stdout|stderr)|bash-(?:input|stdout|stderr))\b[^>]*|command-(?:name|message|args))>/i;
const INTERRUPTED = /^\[Request interrupted by user[^\]]*\]$/;

/** A command that ran on this computer, or what it printed. */
const isLocalEcho = (text) => LOCAL_ECHO.test(text);

const isCleanContent = (text, isMeta) => !isMeta && !!text && !NOT_CLEAN.test(text);

const insideOf = (text, tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1].trim() ?? '';

/** What a person typed on a user record: { text }, with `command` for a slash command, with `shell`, too, for one typed with "!". */
function claudeTyped(record) {
  if (record.isMeta) return null;
  const text = textBlocks(record.message.content).replace(INJECTED_BLOCKS, '').trim();
  if (!text || INTERRUPTED.test(text)) return null;

  if (/^<bash-/i.test(text)) {
    const shell = text.startsWith('<bash-input>') ? insideOf(text, 'bash-input') : '';
    return shell ? { command: true, shell: true, text: `! ${shell}` } : null;
  }
  const name = insideOf(text, 'command-name');
  if (name) return { command: true, text: `${name} ${insideOf(text, 'command-args')}`.trim() };
  return isLocalEcho(text) || !isCleanContent(text, false) ? null : { text };
}

/** The words on one line of a file, or ''. `child`: the whole file is a subagent's. */
function claudeSaid(record, child) {
  if (!record.message || (record.isSidechain === true && !child)) return '';
  if (record.type === 'user') return record.isCompactSummary ? '' : withoutT3Note(claudeTyped(record)?.text ?? '');
  const isOwnWords = record.isApiErrorMessage || record.message.model === '<synthetic>';
  return record.type === 'assistant' && !isOwnWords ? textBlocks(record.message.content).trim() : '';
}

// ---- Codex ----

const HANDED_OVER = /^<task>([\s\S]*?)(?:<\/task>|$)/i;
const EDITOR_REQUEST = /## My request for Codex:([\s\S]*)$/i;
/** How a message begins that Codex sends as if the user had written it. */
const ADDED_BY_CODEX = /^(?:# Context from|<(?:environment_context|user_instructions|turn_aborted|subagent_notification|recommended_plugins|image)|# (?:AGENTS\.md instructions|Files mentioned|Chrome tabs|Codex))\b/i;

/** What a person typed in a message of the user, or null. */
function codexTyped(message) {
  const text = String(message ?? '').trim();
  const asked = HANDED_OVER.exec(text) ?? EDITOR_REQUEST.exec(text);
  if (asked) return asked[1].trim() || null;
  return ADDED_BY_CODEX.test(text) ? null : text || null;
}

/** The words on one line of a file, or ''. */
function codexSaid(record) {
  const { type, role, content } = record.payload ?? {};
  if (record.type !== 'response_item' || type !== 'message') return '';
  if (role === 'user') return withoutT3Note(codexTyped(messageText(content)) ?? '');
  return role === 'assistant' ? messageText(content).trim() : '';
}

module.exports = {
  INJECTED_BLOCKS, claudeTyped, claudeSaid, isCleanContent, isLocalEcho, textBlocks, messageText, codexTyped, codexSaid,
};
