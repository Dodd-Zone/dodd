---
type: Fixed
summary: "Search finds file names, paths, versions and words with an apostrophe, and a day starts at your midnight."
---

## What changed

- `content_search` found nothing for words with punctuation inside, such as `auth.ts`, `feat/login-page`, `/api/brief`,
  `1.42.0` or `Don't`. Their parts are now looked for as they stand in the text, one after the other.
- `since` counted a day from midnight in UTC, so east of it the first hours of the day were missing. It now starts at
  midnight in the time zone of the computer that Dodd runs on.
