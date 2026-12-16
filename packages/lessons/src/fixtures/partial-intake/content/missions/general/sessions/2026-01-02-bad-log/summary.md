---
type: session
schema: 3
date: 2026-01-02
session_id: aaaa1111-2222-3333-4444-000000000002
---

# A log with free-text recurrence-of

The shape that broke the 0.52 intake: `recurrence-of` holds prose, not a lesson id,
and the friction type is not one of the schema's types.

```yaml
friction-signals:
  - type: hook-noise
    what: The tool hook asked for approval on a read-only command.
    recurrence-of: the same hook prompt as last week
lesson-candidates: []
```
