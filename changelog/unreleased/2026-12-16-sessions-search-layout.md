---
type: Fixed
summary: "Sessions: transcript search finds short conversations and ignores slow older answers, the conversation starts above the fold, and the tabs work with the arrow keys."
---

## What changed
- Transcript search (Enter in the Sessions search box) no longer hides a conversation shorter than five lines; the list and the search now apply the same rule (what you typed decides, not the length).
- A slow earlier search can no longer replace the results of a newer query, or reappear after Clear search or Escape.
- The session inspector shows its numbers as one compact line (turns, errors, blocked, tokens with the output share, compactions) and a tighter tracking panel, so the first turn is visible at 1280x720 and 1366x768. The breakdown of the tokens is in its tooltip; the tool call count is on the Tool calls tab.
- Conversation and Tool calls are a proper tablist: one Tab stop, Left/Right/Home/End move between them, and each tab names its panel.
- Session titles keep a 16 px gap before the Project column, and muted text in a selected Sessions or System row meets 4.5:1.
