---
name: meeting-ingest
description: |
  File an exported meeting-notes file (Zoom "Notes by Gemini" or similar) into a mission's `evidence/`: dedupe, strip embedded base64 images, and draft a Findings/Next-steps skeleton. Use when the user says "ingest this meeting", "file these meeting notes", "process this Zoom/Gemini export", or drops a notes file for a mission. Not for live transcription or note-taking.
metadata:
  version: "1.0.0"
  domain: dodd
  tags: [meetings, ingestion, evidence, missions, dodd]
---

# Meeting Notes Ingest

## Purpose

Meeting-notes exports (Zoom's "Notes by Gemini" and similar) land in Downloads, often duplicated across multiple export attempts, and can be functionally unreadable by the Read tool because they embed screenshots as inline base64 PNG data URIs — a handful of resulting single lines can run 130-190KB long and blow past any token limit even with a line cap (`content/vault/learnings/mcp-integration-gotchas/README.md`, "General pattern — token caps" section). This skill turns a raw export into a clean, filed, mission-ready artifact in one pass instead of re-deriving the workaround each time. Proposed after `content/missions/2026-09-24-software-factory-partnership/sessions/2026-09-24-sf-sync-evidence-and-core-skill-list/`, which flagged this as certain to recur for every future partner sync.

## When to Use

- A meeting export (Gemini notes, Zoom AI summary, similar) needs to be worked into a mission
- The same meeting was exported more than once and Downloads has duplicate copies to reconcile
- The export is too large/malformed for the Read tool to open directly

## When NOT to Use

- Live meeting capture/transcription — see the `meeting-to-work` skill family instead
- A meeting note that's already small, clean markdown with no embedded images — just file it directly, this skill's cleanup step is unnecessary overhead

## Inputs

| Input | Description | Default |
|-------|--------------|---------|
| `source_path` | Path to the meeting export (or a folder to search) | ask if not given |
| `mission` | Which mission's `evidence/` this belongs to | ask if ambiguous; offer to create a new mission if none fits |

## Steps

### 1. Locate and dedupe

If more than one export of the same meeting exists (common with repeated manual exports), identify duplicates by filename similarity and modification time, and confirm which is the most complete/final version with the user before proceeding — don't guess.

### 2. Strip embedded images to produce a readable copy

Before ever handing the file to the Read tool, pre-filter with a plain-text tool:

```bash
awk 'length($0) < 2000' <source> > <clean-copy>
```

This drops the long base64-embedded-image lines while keeping all real text content. Confirm the clean copy is non-trivially smaller than the original (a sign the strip worked) before reading it.

### 3. File into the mission

Copy the clean version into `content/missions/<mission-slug>/evidence/` (create the `evidence/` folder if it doesn't exist). Name it descriptively (e.g. `<YYYY-MM-DD>-<meeting-topic>-notes.md`), not the export tool's generic filename.

### 4. Draft a Findings/Next-steps skeleton

Read the cleaned notes and draft (not finalize — this is a starting point for the user to correct) a short skeleton in the mission's README or a new session note:

```markdown
## <Meeting topic> — <date>

**Attendees:** ...
**Findings:**
- ...

**Open questions:**
- ...

**Next steps:**
- ...
```

Ask the user to review and correct before treating any drafted finding as settled — this skill produces a first pass, not a final record.

## Output

- A cleaned, readable copy of the meeting export filed at `content/missions/<mission>/evidence/`
- A drafted Findings/Next-steps skeleton for the user to review, either appended to the mission README or as a new session note under `content/missions/<mission>/sessions/`
