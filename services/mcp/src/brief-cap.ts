// The dashboard's brief, kept within BRIEF_MAX_CHARS when the MCP server passes it
// on. A brief from an older or misbehaving dashboard that is too long loses whole
// lines from the end of its body; its footer (the last line, in parentheses) stays.

import { BRIEF_MAX_CHARS } from "@dodd/tasks";

export function capBrief(text: string, max = BRIEF_MAX_CHARS): string {
  if (text.length <= max) return text;
  const lines = text.trimEnd().split("\n");
  const footer = /^\(.*\)$/.test(lines.at(-1) ?? "") ? lines.pop()! : "";
  if (footer.length > max) return "";
  const room = footer ? max - footer.length - 2 : max;
  let body = "";
  for (const next of lines) {
    const candidate = body ? `${body}\n${next}` : next;
    if (candidate.trimEnd().length <= room) body = candidate;
  }
  return [body.trimEnd(), footer].filter(Boolean).join("\n\n");
}
