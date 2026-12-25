// Next.js instrumentation hook — runs ONCE when the server process boots
// (`next dev` and `next start`; NOT during `next build`). We boot the
// services/jobs scheduler here so that "the dashboard is running" == "the cron
// is live". This is the deploy mechanism: no Windows Task Scheduler, no separate
// daemon window. Starting the dashboard (start.bat) starts the scheduler; the
// Pulse page is the live visibility + manual-trigger surface.
//
// Safety:
//  - Node runtime only (skip the Edge runtime, which also loads this file).
//  - Single-instance guard on globalThis so a re-entrant boot can't double-
//    schedule. Cross-process/worker double-fires are backstopped by the PID-aware
//    lockfile in @dodd/claude-runner (a second fire gets busy -> not run).
//  - Escape hatch: set DODD_SCHEDULER=0 to run the dashboard WITHOUT the
//    scheduler (e.g. while iterating on UI, to avoid any scheduled token spend).
//  - One dispatcher per workspace: the scheduler starts only after it takes the
//    workspace's scheduler lease (@dodd/core-lib/embedded-scheduler); with a live
//    owner elsewhere (another dashboard, a supervised scheduler) it waits on standby.
//  - Ownership gate still applies: only managedBy: jobs configs are scheduled;
//    everything owned by another scheduler is left alone.

import { takeMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";

type SchedulerGlobal = typeof globalThis & {
  __doddSchedulerBooted?: boolean;
  __doddSchedulerStop?: () => void;
};

const bridgeCredentials: NodeJS.ProcessEnv = {};

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Do this before launching the widget, built-in MCP server or scheduler catch-up.
  // Keep a private copy for the bridge supervisor, including re-entry and restarts.
  // Spawn sites also filter explicitly because Next dev can reload the environment.
  Object.assign(bridgeCredentials, takeMcpBridgeCredentials(process.env));
  // The feed reads "me" from it, so it is set up before the first request is served.
  (await import("@/lib/page-requests")).markPageRequests();

  // The shell's counters are asked only after the frame of a page has left (lib/frame-sent.ts).
  try {
    const { watchResponses } = await import("@/lib/frame-sent");
    watchResponses();
  } catch (err) {
    console.error("[dodd] responses cannot be watched (dashboard still serving):", err);
  }

  // The Library's documents are read ahead and kept across starts (lib/data/kept.ts). Not in next dev.
  if (process.env.NODE_ENV === "production") {
    try {
      const { startKeptDocuments } = await import("@/lib/data/read-ahead");
      startKeptDocuments();
    } catch (err) {
      console.error("[dodd] documents are not kept across starts (dashboard still serving):", err);
    }
  }

  // Installed dashboard startup extensions run even with the scheduler off.
  try {
    const { ROOT, WORKSPACE_ROOT, PORT } = await import("@/lib/config");
    const { startDashboardExtensions } = await import("@/lib/dashboard-startup");
    startDashboardExtensions(ROOT, WORKSPACE_ROOT, PORT);
  } catch (err) {
    console.error("[dodd] dashboard extension discovery failed:", err);
  }

  // "Run now" runs jobs in this process. Settle a manual run a previous dashboard
  // left unfinished (a crash or restart mid-run); a run whose job still holds the run
  // lock in a live process is left alone, and scheduled runs stay the scheduler's.
  try {
    const { openJobsService, reconcileStaleManualRuns } = await import("@dodd/jobs");
    const svc = openJobsService();
    try {
      const settled = reconcileStaleManualRuns(svc);
      if (settled) console.log(`[dodd] recorded ${settled} unfinished manual run(s) from a previous dashboard as interrupted`);
    } finally {
      svc.close();
    }
  } catch (err) {
    console.error("[dodd] could not settle unfinished manual runs (dashboard still serving):", err);
  }

  // The shared Streamable HTTP MCP server starts with the prod dashboard (DODD_MCP_HTTP=0
  // turns it off), whether or not the scheduler runs, so all agent sessions share one server.
  try {
    const { ROOT, WORKSPACE_ROOT, PORT } = await import("@/lib/config");
    const { startMcpServer } = await import("@/lib/mcp-launch");
    void startMcpServer({ coreRoot: ROOT, workspace: WORKSPACE_ROOT, port: PORT }).catch((err) => {
      console.error("[dodd] MCP HTTP server launch failed (dashboard still serving):", err);
    });
  } catch (err) {
    console.error("[dodd] MCP HTTP server import failed (dashboard still serving):", err);
  }

  try {
    const { ROOT, WORKSPACE_ROOT, PORT } = await import("@/lib/config");
    const { startMcpBridge } = await import("@/lib/mcp-bridge-launch");
    const env = { ...process.env, ...bridgeCredentials };
    void startMcpBridge({ coreRoot: ROOT, workspace: WORKSPACE_ROOT, dashboardPort: PORT, env }).catch(() => {
      console.error("[dodd] MCP bridge launch failed (dashboard still serving)");
    });
  } catch {
    console.error("[dodd] MCP bridge import failed (dashboard still serving)");
  }

  const g = globalThis as SchedulerGlobal;
  if (g.__doddSchedulerBooted) return; // already booted in this process
  g.__doddSchedulerBooted = true; // reserve synchronously to block re-entry

  // The embedded scheduler takes the workspace's scheduler lease before it
  // dispatches (the same lease the supervised scheduler role takes), so at most one
  // scheduler dispatches per workspace. DODD_SCHEDULER=0 never touches the lease; a
  // live owner elsewhere keeps this one on standby until it is gone; a runtime
  // without node:sqlite refuses dispatch and the dashboard keeps serving.
  try {
    const { WORKSPACE_ROOT } = await import("@/lib/config");
    const { startEmbeddedScheduler } = await import("@dodd/core-lib/embedded-scheduler");
    const controller = startEmbeddedScheduler({
      workspace: WORKSPACE_ROOT,
      // Fire-and-forget inside the controller: startScheduler awaits any boot-time
      // CATCH-UP run inline (a claude job can take minutes), and Next awaits
      // register() before it serves requests, so it must not be awaited here.
      // The signal aborts on stop() or a lost lease: startScheduler checks it before
      // every dispatch and unwinds before the controller releases the lease.
      start: async (signal) => {
        const { startScheduler } = await import("@dodd/jobs");
        const { definitionProblem } = await import("@/lib/format/invalid-file");
        const { ROOT } = await import("@/lib/config");
        const { renewDuePages } = await import("@dodd/project-context/page-renew");
        const also = (ends: AbortSignal, log: (line: string) => void) => renewDuePages({ workspaceRoot: WORKSPACE_ROOT, coreRoot: ROOT, signal: ends, log });
        return startScheduler({ signal, drainMs: 0, leaseOwned: true, describe: definitionProblem, also });
      },
    });
    g.__doddSchedulerStop = () => void controller.stop();
    if (controller.status().state === "disabled") return;
    // Clean shutdown: no new runs, the running job (if any) is recorded, the
    // run-state DB handle closes (no WAL lock left behind), then the lease is
    // released for the next owner. If Next exits first, startScheduler records
    // the active run synchronously before the OS releases the lease.
    const shutdown = (signal: string) => {
      console.log(`[dodd] ${signal} — stopping scheduler`);
      const deadline = setTimeout(() => process.exit(0), 2500);
      deadline.unref();
      void controller.stop().finally(() => clearTimeout(deadline));
    };
    process.prependOnceListener("SIGINT", () => shutdown("SIGINT"));
    process.prependOnceListener("SIGTERM", () => shutdown("SIGTERM"));
  } catch (err) {
    // A scheduler failure must not take down the dashboard.
    g.__doddSchedulerBooted = false;
    console.error("[dodd] scheduler import failed (dashboard still serving):", err);
  }
}
