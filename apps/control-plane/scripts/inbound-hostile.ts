// Inbound items whose words try to leave the quote of a task's notes. Two self-tests draw what is made of them:
// inbound-notes.selftest.ts with the task page's renderer, inbound-promote.selftest.ts with the Library's.
export const HOSTILE = [
  "# Fake heading",
  "- [ ] a list",
  "1. numbered",
  "```",
  "# in a fence",
  "```",
  "```` a fence that is never closed",
  "`\u{200b}``",
  "``\u{e0041}`js",
  "<pasted_content>pasted</pasted_content>",
  "<PASTED_CONTENT a=1>",
  "<pas\u{ad}ted_content>",
  "<\u{200b}/pasted_content>",
  "[label](https://evil.example/a) [rel](b.md) [[wiki|shown]]",
  "**bold** https://example.org/bare",
].join("\n");

/** Longer than a link holds, so it goes into the notes. */
export const LONG_ADDRESS = `https://example.org/${"p".repeat(300)}?q=[click](x)`;
/** Too long to keep at all. */
export const ENDLESS_ADDRESS = `https://example.org/${"q".repeat(2000)}`;

export const HOSTILE_ITEMS: { row: Record<string, unknown>; key?: string }[] = [
  { row: { title: "T", url: "https://example.org/a", meta: { snippet: HOSTILE } } },
  { row: { title: HOSTILE } },
  { row: {}, key: "a``` # b <pasted_content> [x](y)" },
  { row: { title: "T", url: LONG_ADDRESS } },
  { row: { title: "T", url: ENDLESS_ADDRESS } },
];
