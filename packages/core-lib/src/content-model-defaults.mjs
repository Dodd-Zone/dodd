// The built-in content model: what the dashboard did before content.yaml existed.
// A workspace content.yaml (at the workspace root) replaces this whole object;
// see lib/content-model.ts for the loader and the matching rules.
//
// Plain data, importable from server and client code alike.

export const DEFAULT_CONTENT_MODEL = {
  classify: [
    { match: "**/_template/**", skip: true },
    { match: "ops-runs/{job}/*/**", kind: "report" },
    { match: "modules/{module}/jobs/{job}/prompt.md", kind: "ops-job" },
    { match: "packs/{pack}/modules/{module}/jobs/{job}/prompt.md", kind: "ops-job" },
    // Dodd's own work (content/meta/): sessions of an initiative, sessions with
    // no initiative, and improvement reviews (a report.md, usually without a
    // summary.md). Same session shape as a mission's; the parent comes from the
    // path (@dodd/lessons/session-roots parseSessionPath), not from a field.
    { match: "meta/initiatives/{initiative}/sessions/{session}/**/summary.md", kind: "session" },
    { match: "meta/sessions/{session}/**/summary.md", kind: "session" },
    { match: "meta/reviews/{session}/**/summary.md", kind: "session" },
    { match: "meta/reviews/{session}/report.md", kind: "review" },
    { match: "meta/initiatives/*/sessions/**", skip: true },
    { match: "meta/initiatives/*/evidence/**", skip: true },
    { match: "meta/sessions/**", skip: true },
    { match: "meta/reviews/**", skip: true },
    { match: "meta/initiatives/{slug}/README.md", kind: "initiative" },
    { match: "meta/README.md", kind: "doc", fields: { area: "meta-index" } },
    { match: "missions/{mission}/sessions/{session}/**/summary.md", kind: "session" },
    { match: "missions/*/sessions/**", skip: true },
    { match: "missions/*/evidence/**", skip: true },
    { match: "missions/{slug}/README.md", kind: "mission" },
    { match: "roadmaps/*/streams/**", skip: true },
    { match: "roadmaps/{slug}/README.md", kind: "roadmap" },
    { match: "labs/{slug}/README.md", kind: "lab" },
    { match: "intel/{domain}/{slug}/README.md", kind: "intel" },
    { match: "vault/decisions/{slug}/README.md", kind: "decision" },
    { match: "vault/learnings/{slug}/README.md", kind: "learning" },
    { match: "vault/lessons/{slug}/README.md", kind: "lesson" },
    { match: "vault/investigations/{slug}/README.md", kind: "investigation" },
    { match: "projects/{area}/{slug}/README.md", kind: "project" },
    { match: "projects/{slug}/README.md", kind: "project" },
    { match: "projects/README.md", kind: "doc", fields: { area: "projects-index" } },
    { match: "inbox/*", kind: "inbox-item" },
    { match: "tasks/*", kind: "task" },
  ],
  kinds: [
    { id: "report", label: "Report" },
    { id: "ops-job", label: "Job" },
    { id: "session", label: "Session" },
    {
      id: "mission",
      label: "Mission",
      capture: {
        folder: "missions/{slug}",
        file: "README.md",
        dated: true,
        frontmatter: { type: "mission", status: "draft", started: "{today}", slug: "{slug}", tags: [] },
        extraDirs: ["missions/{slug}/sessions"],
        body: "\n## One-line\n\n\n## Why\n\n\n## Goal\n\n\n## Non-goals\n\n\n## Next session\n",
        destination: "missions/YYYY-MM-DD-<slug>/README.md (status:draft in frontmatter)",
      },
    },
    {
      id: "roadmap",
      label: "Roadmap",
      dot: "mission",
      capture: {
        folder: "roadmaps/{slug}",
        file: "README.md",
        dated: true,
        frontmatter: { type: "roadmap", status: "active", started: "{today}", slug: "{slug}", tags: [] },
        extraDirs: ["roadmaps/{slug}/streams"],
        body: "\n## Scope\n\n\n## Streams\n\n\n## Milestones\n",
        destination: "roadmaps/YYYY-MM-DD-<slug>/README.md",
      },
    },
    {
      // A project of Dodd's own (content/meta/initiatives/): a mission's shape
      // and statuses, kept apart from the missions about the user's work.
      id: "initiative",
      label: "Initiative",
      dot: "mission",
      capture: {
        folder: "meta/initiatives/{slug}",
        file: "README.md",
        dated: true,
        frontmatter: { type: "initiative", status: "draft", started: "{today}", slug: "{slug}", layer: "core", tags: [] },
        extraDirs: ["meta/initiatives/{slug}/sessions"],
        body: "\n## One-line\n\n\n## Why\n\n\n## Plan\n\n\n## Decisions\n\n\n## Status\n",
        destination: "meta/initiatives/YYYY-MM-DD-<slug>/README.md (status:draft in frontmatter)",
      },
    },
    // An improvement review's report (content/meta/reviews/<session>/report.md).
    { id: "review", label: "Review", dot: "session" },
    {
      id: "lab",
      label: "Lab",
      capture: {
        folder: "labs/{slug}",
        file: "README.md",
        frontmatter: { type: "lab", status: "active", started: "{today}", slug: "{slug}", tags: [] },
        body: "\n",
        destination: "labs/<slug>/README.md",
      },
    },
    { id: "intel", label: "Intel" },
    {
      id: "decision",
      label: "Decision",
      capture: {
        folder: "vault/decisions/{slug}",
        file: "README.md",
        frontmatter: { type: "decision", date: "{today}", status: "active", tags: [], sources: [] },
        body: "\n## Context\n\n\n## Decision\n\n\n## Consequences\n",
        destination: "vault/decisions/<slug>/README.md",
      },
    },
    {
      id: "learning",
      label: "Learning",
      capture: {
        folder: "vault/learnings/{slug}",
        file: "README.md",
        frontmatter: { type: "learning", date: "{today}", tags: [], sources: [] },
        body: "\n",
        destination: "vault/learnings/<slug>/README.md",
      },
    },
    {
      id: "investigation",
      label: "Investigation",
      dot: "decision",
      capture: {
        folder: "vault/investigations/{slug}",
        file: "README.md",
        dated: true,
        frontmatter: { type: "investigation", status: "active", started: "{today}", slug: "{slug}", tags: [], sources: [] },
        body:
          "\n## Symptom\n\nOne sentence describing what is observed.\n\n## Candidate causes\n\n- A — \n- B — \n- C — \n\n## Evidence\n\n- \n\n## Live notes\n\n- \n\n## Resolution\n\n_Pending._\n",
        destination: "vault/investigations/YYYY-MM-DD-<slug>/README.md",
      },
    },
    {
      // One lesson per folder; the dodd plugin hooks inject matching ones into
      // sessions (docs/lessons.md). Fill in summary and triggers after capture.
      id: "lesson",
      label: "Lesson",
      dot: "learning",
      capture: {
        folder: "vault/lessons/{slug}",
        file: "README.md",
        frontmatter: {
          type: "lesson",
          id: "{slug}",
          title: "",
          summary: "",
          category: "topic",
          status: "active",
          severity: "medium",
          triggers: { prompt: [] },
          always: false,
          created: "{today}",
          last_verified: "{today}",
          sources: [],
          portable: false,
        },
        body: "\n## Lesson\n\n\n## Why\n\n\n## How to apply\n",
        destination: "vault/lessons/<slug>/README.md",
      },
    },
    { id: "project", label: "Project" },
    { id: "doc", label: "Doc" },
    {
      id: "inbox-item",
      label: "Inbox",
      capture: {
        folder: "inbox",
        file: "{slugFile}",
        frontmatter: { type: "inbox", captured: "{today}", tags: [] },
        body: "\n",
        destination: "inbox/<slug>.md",
      },
    },
    // Created on the Tasks page or by the Dodd tools, not by Capture.
    { id: "task", label: "Task" },
    { id: "claude", label: "Claude" },
  ],
  statuses: ["active", "draft", "on-hold", "complete"],
  stale: [
    { kind: "mission", status: "active", days: 14 },
    { kind: "mission", status: "draft", days: 30 },
    { kind: "initiative", status: "active", days: 14 },
    { kind: "initiative", status: "draft", days: 30 },
    { kind: "inbox-item", days: 7 },
  ],
};

export const WORKSPACE_CONTENT_DIRS = ["missions", "roadmaps", "intel", "vault", "labs", "inbox", "tasks", "projects", "ops-runs", "meta"];
