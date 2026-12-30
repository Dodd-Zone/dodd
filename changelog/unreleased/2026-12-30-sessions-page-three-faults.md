---
type: Fixed
summary: "The sessions page shows the name a session was given instead of its first message and counts the tokens of each reply once, and Needs you no longer overlooks sessions with a very long beginning. Some titles, counts and token sums can change after the update."
---

## What changed
- **Names:** a Claude Code session shows the name it was given instead of its first message. Before, names saved the way Claude Code saves them now were not read. A session that was renamed shows the last name. In a large file the page can miss a new name that stands only in the middle; the opened session shows it. The search doesn't find a session by its name, only by what was said in it.
- **Long beginnings:** Needs you and the daily brief now count sessions without a task also when their first message is very long or comes late, up to 8 MB into the file. The number can go up.
- **Tokens:** Claude Code saves one reply as several records. Its tokens now count once, so the sums of Claude Code sessions are often much smaller than before.
