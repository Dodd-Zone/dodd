---
type: Added
summary: "Names without values — `dodd setting-names <file>` shows which settings an env, compose, JSON, YAML or TOML file has."
---

## What changed

A new command for agents and people: `node <core>/ops/scripts/dodd.mjs setting-names <file>`.
It prints names only. What it is not sure about is left out, and the last line says how many
lines that were. `setting-names --help` has the rules and their one limit.
