import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  createRoadmap,
  getRoadmap,
  listRoadmaps,
  syncRoadmap,
  updateRoadmapStep,
} from "@dodd/roadmaps";
import type { Workspace } from "./server.ts";

type GuardFn = (fn: () => CallToolResult) => CallToolResult;
type OkFn = (data: unknown) => CallToolResult;

export function registerRoadmapTools(
  server: McpServer,
  ws: Workspace,
  guard: GuardFn,
  ok: OkFn,
) {
  server.registerTool(
    "roadmap_list",
    {
      title: "List roadmaps",
      description:
        "List high-level roadmaps in content/roadmaps/ with derived status (draft, active, complete), stream names, progress counts (dropped steps apart, never as progress), waiting-on-owner count, drift count, steps done without proof (unprovenCount), ready-step count (steps whose blocking tasks or dependencies have closed) and, on an active roadmap where nothing has moved for 14 days, when it last did (stalledSince).",
      inputSchema: {
        status: z.enum(["active", "draft", "complete", "all"]).optional().describe("Filter by derived status (default all)."),
      },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      guard(() => {
        const all = listRoadmaps(ws.contentDir, ws.stateDir);
        const filtered = !a.status || a.status === "all" ? all : all.filter((r) => r.status === a.status);
        return ok({ total: filtered.length, roadmaps: filtered });
      }),
  );

  server.registerTool(
    "roadmap_get",
    {
      title: "Read one roadmap",
      description:
        "Read a roadmap's streams, phases, steps (with live task statuses, drift flags, presence, each declared blocker with its state, `ready: true` on a step whose blockers have all closed, and `unproven: true` on a done step whose note has no `Proof:`), waitingOnOwner items, staleOwnerActions (owner actions whose task is closed: remove or re-point them), and milestones. Readiness is derived on read; the stream file is not rewritten.",
      inputSchema: {
        slug: z.string().min(1).describe("Roadmap folder name under content/roadmaps/."),
        stream: z.string().optional().describe("Optional stream id to filter to."),
        only_open: z.boolean().optional().describe("When true, omit steps that are done or dropped."),
      },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      guard(() => {
        const rm = getRoadmap(ws.contentDir, ws.stateDir, a.slug);
        if (!rm) throw new Error(`Roadmap not found: ${a.slug}`);
        const streams = (a.stream ? rm.streams.filter((s) => s.id === a.stream) : rm.streams).map((s) =>
          a.only_open
            ? {
                ...s,
                phases: s.phases
                  .map((p) => ({ ...p, items: p.items.filter((it) => it.effectiveStatus !== "done" && it.effectiveStatus !== "dropped") }))
                  .filter((p) => p.items.length > 0),
              }
            : s,
        );
        return ok({ ...rm, streams });
      }),
  );

  server.registerTool(
    "roadmap_create",
    {
      title: "Create a roadmap",
      description:
        "Create a roadmap with its first streams in content/roadmaps/<slug>/. Every step starts as todo (change it later with roadmap_step_update). All or nothing: with a bad id, an unknown project, mission, task or dependency nothing is written. A roadmap that exists is never written over.",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        title: z.string().min(3).max(120),
        slug: z.string().max(80).optional().describe("Folder name: lower-case words with hyphens. Made as YYYY-MM-<title> when left out."),
        summary: z.string().max(2000).optional(),
        project: z.string().max(100).optional().describe("A registered project's key, name or alias (project_list)."),
        streams: z
          .array(
            z.object({
              id: z.string().max(40).describe("Lower-case id, e.g. 'backend'."),
              title: z.string().min(1).max(120),
              summary: z.string().max(2000).optional(),
              mission: z.string().max(120).optional().describe("The folder name of an existing mission."),
              phases: z
                .array(
                  z.object({
                    id: z.string().max(40).optional(),
                    title: z.string().min(1).max(120),
                    items: z
                      .array(
                        z.object({
                          id: z.string().max(40).describe("Unique in its stream, e.g. 'API-1'."),
                          title: z.string().min(1).max(200),
                          owner: z.enum(["me", "ai"]).optional(),
                          task: z.string().regex(/^T-\d{4,}$/).optional(),
                          note: z.string().max(1000).optional(),
                          depends_on: z.array(z.string().max(90)).max(20).optional().describe("Step ids, '<stream>:<step>' or task ids."),
                        }),
                      )
                      .max(100)
                      .optional(),
                  }),
                )
                .max(20)
                .optional(),
            }),
          )
          .min(1)
          .max(12),
      },
    },
    (a) => guard(() => ok(createRoadmap({ ...a, contentDir: ws.contentDir, stateDir: ws.stateDir }))),
  );

  server.registerTool(
    "roadmap_step_update",
    {
      title: "Update a roadmap step",
      description:
        "Atomically update a step's status, note, task link, or links in its stream file and stamp stream.updated. `done` is refused without proof: the note (this one or the step's own) must hold \"Proof: <what was checked>\". `dropped` means decided against: say who decided and when in the note.",
      inputSchema: {
        slug: z.string().min(1).describe("Roadmap folder name under content/roadmaps/."),
        stream: z.string().min(1).describe("Stream id containing the step."),
        step_id: z.string().min(1).describe("Step id, step number, task id, or exact title."),
        status: z.enum(["done", "doing", "waiting", "blocked", "todo", "dropped"]).optional(),
        note: z.string().max(1000).optional(),
        task: z.string().regex(/^T-\d{4,}$/).optional(),
        links: z.array(z.string().url()).max(20).optional(),
      },
    },
    (a) =>
      guard(() => {
        const res = updateRoadmapStep({
          contentDir: ws.contentDir,
          stateDir: ws.stateDir,
          slug: a.slug,
          streamId: a.stream,
          stepId: a.step_id,
          status: a.status,
          note: a.note,
          task: a.task,
          links: a.links,
        });
        return ok(res);
      }),
  );

  server.registerTool(
    "roadmap_sync",
    {
      title: "Reconcile roadmap steps with closed tasks",
      description:
        "Update any roadmap step whose linked Dodd task is closed to 'done' or 'dropped', as the task ended, in its stream file and report remaining drifts. A step it marks done still reads as unproven until its note has \"Proof:\". `skipped` names each stream it could not read or write.",
      inputSchema: {
        slug: z.string().min(1).describe("Roadmap folder name under content/roadmaps/."),
      },
    },
    (a) =>
      guard(() => {
        const res = syncRoadmap({
          contentDir: ws.contentDir,
          stateDir: ws.stateDir,
          slug: a.slug,
        });
        return ok(res);
      }),
  );
}
