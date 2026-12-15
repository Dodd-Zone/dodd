---
type: interaction-log
schema: 2
date: YYYY-MM-DD
session: YYYY-MM-DD-<slug>
---

# Interaction log

```yaml
skills-used: []
agents-used: []
friction-signals: []
friction-coverage:
  status: partial
  reconciled: false
  unrecorded: 0
  note: Compare summary and learnings before marking complete; record observed events above.
```

Use the schema-v2 taxonomy from dodd:session-summary. Mark complete only after
reconciliation, or describe partial/unavailable coverage honestly. Do not invent
events to populate an empty list. A trivial summary-only session needs no log.
