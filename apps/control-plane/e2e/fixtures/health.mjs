// A made-up workspace with something wrong for every check of Knowledge > Health, for scripts/health-page.selftest.ts and
// e2e/specs/36-health.spec.mjs.
import fs from "node:fs";
import path from "node:path";
import { approveCurrentLessons, currentSetPreview } from "@dodd/lessons";
import { writeRules } from "./core-rules.mjs";

// The day here, as the page counts it (not the one of UTC).
const day = (ago) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString("sv");
const md = (front, body = "Text.\n") => `---\n${front}\n---\n${body}`;
const lesson = (id, title, extra) => md(`type: lesson\nid: ${id}\ntitle: ${title}\ncategory: action\nstatus: active\nseverity: low\ncreated: 2026-01-02\ntriggers:\n  prompt: [made up]\n${extra}`, `# ${title}\n`);
const report = (ago, title) => [`content/ops-runs/daily/${day(ago).slice(0, 7)}/${day(ago)}-daily.md`, md(`title: ${title}\ndate: ${day(ago)}`)];

export const ATLAS = "content/missions/atlas-payments/README.md";
export const REPORT = report(8, "")[0];
/** The files, by their place in the workspace. */
const files = () => ({
  "CLAUDE.md": "@rules/style.md\n",
  // Unread for more than 7 days: three. The newest one still has time.
  ...Object.fromEntries([report(8, "Weekly review of ATLAS"), report(9, "Daily brief for NOVA"), report(12, "Backup report"), report(2, "Fresh report")]),
  [ATLAS]: md("title: ATLAS payments\nstatus: active", "See [[orbit-plan]], [[helix-plan]] and [the limits](limits.md).\n"),
  "content/missions/nova-search/README.md": md("title: NOVA search"),
  "content/missions/pulse-metrics/README.md": md("title: PULSE metrics\nstatus: active"),
  [`content/missions/atlas-payments/sessions/${day(20)}-retries/notes.md`]: "No summary here.\n",
  [`content/missions/pulse-metrics/sessions/${day(21)}-charts/notes.md`]: "No summary here.\n",
  "content/vault/learnings/exports/README.md": md("title: Exports of VERGE\nsources:\n  - missions/nowhere/README.md"),
  "content/vault/learnings/known-issues/README.md": `| ID | Title | Status | Last seen |\n|---|---|---|---|\n| KI-001 | The ORBIT build is slow | open | ${day(200)} |\n`,
  "content/vault/lessons/check-totals/README.md": lesson("check-totals", "Check the totals", `summary: Check them.\nlast_verified: ${day(200)}`),
  "content/vault/lessons/no-summary/README.md": lesson("no-summary", "Without a summary", `last_verified: ${day(1)}`),
  "content/inbox/2026-01-03-idea.md": md("title: An idea for HELIX\ncaptured: 2026-01-03T10:00:00Z"),
  "content/roadmaps/orbit/README.md": md("title: ORBIT release\nstatus: active"),
  "content/roadmaps/orbit/streams/1-broken.json": "{ not json",
  "content/tasks/T-0001-ship.md": md("id: T-0001\ntitle: Ship ORBIT\nstatus: todo\nowner: me"),
  "content/projects/kite/project.yaml": "version: 1\nkey: KITE\nname: KITE\nunknown_field: {\n",
  "content/projects/orbit/project.yaml": "version: 1\nkey: ORBIT\nname: ORBIT\n",
});

/** What the page says of it, in its order: the group, the title, how many. */
export const WRONG = [
  ["Needs you", "Unread reports older than 7 days", 3],
  ["Needs you", "Lessons not verified for a long time", 1],
  ["Agents can fix", "Broken wiki-links", 2],
  ["Agents can fix", "Broken links between files", 1],
  ["Agents can fix", "Missions without a valid status", 1],
  ["Agents can fix", "Session logs missing or incomplete", 2],
  ["Agents can fix", "Vault sources that don't resolve", 1],
  ["Agents can fix", "Lesson problems", 1],
  ["Agents can fix", "Old inbox notes", 1],
  ["Agents can fix", "Roadmap problems", 1],
  ["Agents can fix", "Project files that can't be read", 1],
  ["For information", "Known issues not seen recently", 1],
  ["For information", "Files every session loads need attention", 1],
  ["For information", "Activation not delivered", 1],
];

export function put(ws, rel, text) {
  const file = path.join(ws, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function approveLessons(ws) {
  approveCurrentLessons(ws, { expected: Object.fromEntries(currentSetPreview(ws).approve.map((l) => [l.id, l.digest])) });
}

/** `outside`: a folder beside the workspace, for a skill that leads out of it. */
export function writeHealth(ws, outside) {
  for (const [rel, text] of Object.entries(files())) put(ws, rel, text);
  writeRules(ws);
  put(outside, "SKILL.md", "# Outside\n");
  fs.mkdirSync(path.join(ws, ".claude", "skills"), { recursive: true });
  fs.symlinkSync(outside, path.join(ws, ".claude", "skills", "outside"), "junction");
  // Only approved lessons are checked for their age.
  approveLessons(ws);
}

/** A workspace in which nothing is wrong. */
export function writeSound(ws) {
  put(ws, "CLAUDE.md", "Rules.\n");
  writeRules(ws);
  put(ws, "content/missions/pulse-metrics/README.md", md("title: PULSE metrics\nstatus: active"));
}
