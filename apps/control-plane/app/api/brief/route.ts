// GET /api/brief — the snapshot brief as text/markdown (?format=json wraps it):
// today's tasks, Needs you, job health, untracked sessions and active
// missions in about 600 tokens. Built from the same loader as the Overview's
// Needs you. The MCP server's dodd_brief reads this when the dashboard runs and
// the x-dodd-workspace header names the MCP server's own workspace.

import { NextResponse } from "next/server";
import { activeMissions, BRIEF_MAX_CHARS, briefRounds, buildBrief, BRIEF_WORKSPACE_HEADER, presenceNextActions, projectResolver, workspaceFingerprint, type BriefInput } from "@dodd/tasks";
import { taskStore } from "@/lib/data/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { roadmapsBriefLine } from "@dodd/roadmaps";
import { unreadAnswersLine, withSavedNextActions } from "@dodd/tasks";
import { loadNeedsYou } from "@/lib/data/needs-you";
import { loadRoadmaps } from "@/lib/data/roadmaps";
import { allJobsPaused } from "@/lib/jobs";
import { jobFails, jobIsLate } from "@/lib/job-health";
import { schedulerRunning } from "@/lib/scheduler-state";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ny = await loadNeedsYou();
  const unread: NonNullable<BriefInput["unread"]> = [];
  if (ny.tasks.status === "rejected") unread.push("tasks");
  if (ny.unchecked.includes("questions")) unread.push("decisions");
  if (ny.unchecked.includes("rounds of questions")) unread.push("rounds");
  let missions: ReturnType<typeof activeMissions> = [];
  try {
    missions = activeMissions(CONTENT_ROOT);
  } catch {
    unread.push("missions");
  }
  let paused: boolean | null = null;
  try {
    paused = allJobsPaused();
  } catch {
    paused = null;
  }
  let roadmapsLine = "";
  try {
    roadmapsLine = roadmapsBriefLine(loadRoadmaps());
  } catch {
    /* omit if unreadable */
  }
  const text = buildBrief({
    tasks: ny.tasks.status === "fulfilled" ? ny.tasks.value : [],
    decisions: ny.questions.status === "fulfilled" ? ny.questions.value : [],
    rounds: ny.rounds.status === "fulfilled" ? briefRounds(ny.rounds.value.rounds) : [],
    missions,
    jobs:
      ny.jobs.status === "fulfilled"
        ? ny.jobList.map((j) => ({
            name: j.name,
            enabled: j.managedBy === "jobs" && j.enabled,
            failing: jobFails(j) ? j.consecutiveFailures : 0,
            late: jobIsLate(j, schedulerRunning() && paused !== true),
            lastStatus: j.lastRun?.status ?? null,
          }))
        : null,
    paused,
    untracked:
      ny.untracked.status === "fulfilled" && !ny.unchecked.includes("sessions")
        ? { count: ny.untracked.value.length, labels: ny.untracked.value.map((u) => u.label || u.sessionId.slice(0, 8)) }
        : null,
    nextActions: withSavedNextActions(presenceNextActions(STATE_ROOT, new Date(), 50), CONTENT_ROOT, new Date(), ny.tasks.status === "fulfilled" ? ny.tasks.value : []),
    projectOf: (() => {
      try {
        return projectResolver(taskStore().settings());
      } catch {
        return undefined; // labels as stored
      }
    })(),
    needsYou: ny.attention.map((a) => ({ title: a.title, reason: a.reason })),
    unread,
    notChecked: ny.unchecked,
    extras: [unreadAnswersLine(STATE_ROOT), roadmapsLine].filter(Boolean),
    maxChars: BRIEF_MAX_CHARS,
    source: `from the dashboard${ny.unchecked.length ? `; could not read: ${ny.unchecked.join(", ")}` : ""}`,
  });
  // The workspace this brief describes: the MCP server uses it only when this names its own workspace.
  const workspace = workspaceFingerprint({ contentDir: CONTENT_ROOT, stateDir: STATE_ROOT });
  if (new URL(req.url).searchParams.get("format") === "json") return NextResponse.json({ brief: text, workspace }, { headers: { [BRIEF_WORKSPACE_HEADER]: workspace } });
  return new NextResponse(text, { headers: { "content-type": "text/markdown; charset=utf-8", [BRIEF_WORKSPACE_HEADER]: workspace } });
}
