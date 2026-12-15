// Wiring check for instrumentation.ts: the dashboard's register() settles a manual run
// ("Run now") that a previous dashboard left unfinished. MCP, the bridge, the widget and
// the scheduler are switched off with their own environment switches, so nothing else
// starts. Fails if register() stops calling reconcileStaleManualRuns.
//   node --import tsx scripts/instrumentation-runs.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openJobsService } from "@dodd/jobs";

async function main(): Promise<void> {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "instrumentation-runs-"));
  try {
    fs.mkdirSync(path.join(ws, "content"), { recursive: true });
    fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\n");
    Object.assign(process.env, { DODD_HOME: ws, NEXT_RUNTIME: "nodejs", DODD_SCHEDULER: "0", DODD_MCP_HTTP: "0", DODD_MCP_BRIDGE: "0", DODD_WIDGET: "0" });
    let svc = openJobsService();
    let store = svc.store;
    const stale = store.startRun({ jobName: "fx-manual", trigger: "manual" });
    const scheduled = store.startRun({ jobName: "fx-cron", trigger: "cron", scheduledAt: "2026-12-01T09:00:00.000Z" });
    svc.close();

    const { register } = await import("../instrumentation");
    await register();

    svc = openJobsService();
    store = svc.store;
    const manual = store.getRun(stale);
    const cron = store.getRun(scheduled);
    svc.close();
    assert.equal(manual?.status, "failed", "register() settles the manual run a previous dashboard left running");
    assert.match(manual?.error ?? "", /^interrupted:/);
    assert.equal(cron?.status, "running", "scheduled runs are left to the scheduler");
    console.log("instrumentation runs selftest: register() settles an unfinished manual run and leaves scheduled runs");
  } finally {
    fs.rmSync(ws, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
