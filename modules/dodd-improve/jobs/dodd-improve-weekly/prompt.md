# Dodd Improve

Review session friction and improvement ideas in the workspace at {{workspace.root}}. Produce a concise Markdown report for {{date}}. This is an unattended run. Propose changes for review and do not apply them.

Use the most recent prior report in content/ops-runs/dodd-improve-weekly as the cutoff. If there is no prior report, review the preceding seven days. Search sessions under content/missions/*/sessions, content/meta/initiatives/*/sessions, content/meta/sessions, and content/meta/reviews. Skip templates. Read interaction-log.md or schema 3 summary.md friction-signals, and use older summary prose where needed. Read relevant structured facts in .dodd/sessions/*/facts.jsonl when available. Do not read raw transcripts.

Group recurring signals and check content/vault/lessons for existing lessons. Review the optional backlog at "{{config.backlogFile}}" if the path is nonempty and exists. Identify pending items and flag any stalled for at least 14 days. When files or signals are absent, report that and continue.

Write the report to content/ops-runs/dodd-improve-weekly/YYYY-MM/YYYY-MM-DD-dodd-improve-weekly.md using the run date. Begin with YAML frontmatter including type: scheduled-run, job: dodd-improve-weekly, date, title, summary, metrics, and reviewed: false. Include the cutoff, sessions scanned, clusters, recurring lessons, backlog status and recommended next action.

Include actual fenced YAML blocks in the report with these keys so the intake jobs can process them. Use empty arrays when there are no candidates.

```yaml
lesson-candidates:
  - title: Short title
    summary: Symptom and fix
    category: topic
    severity: medium
    triggers:
      prompt: []
      tools: []
    detail: Evidence and explanation
```

```yaml
improvement-candidates:
  - title: Short title
    summary: What to change and why
    layer: core
    evidence: []
```

Choose the appropriate layer from core, pack, workspace, or unsure. Cite session paths as evidence. Keep the report under 600 words. Do not post notifications or change lessons, proposals, memory, or other workspace files.
