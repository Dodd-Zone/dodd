---
name: Proposal
about: A change to the Dodd core, before it is built (docs/shipping.md, "The life of a core change")
title: ""
labels: proposal
---

<!-- Before posting from a work install, scan this text:
     node ops/scripts/leak-scan.mjs --text <file with this body>
     No org names, people, internal hosts or ticket keys: those stay in the pack or workspace. -->

## Problem

What goes wrong or is missing, in one or two sentences.

## Evidence

Session logs, failures, reports (paths inside a workspace are fine; their content stays there).

## Layer

Core, because: which row of the "Where a change goes" table, and why not a pack, workspace config or a lesson.

## Design

- In the core:
- Stays local (config values, pack parts):

## Workspace migration

None / `migrations/NNNN-<slug>.mjs`: what it detects and changes.

## Docs

The `docs/` pages that change.

## Test plan

Self-tests, fixtures, what is checked by hand.

## Origin

The install this came from (`instance.name`), and the session if any.
