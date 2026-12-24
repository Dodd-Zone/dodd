// @selftest react-server
// Self-test: a job that Run now started ends with the dashboard (lib/jobs.ts triggerJobByName), also when the server waits for the open request,
// as Next does, and whoever stops it kills it only later. The next start then records the run as interrupted.
// This file is the dashboard too: started with "dashboard" it runs the job and, told to stop, waits for it.
// Run: node --conditions=react-server --import tsx scripts/run-now-stops.selftest.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { pidAlive } from "@dodd/core-lib/scheduler-lease";

const until = async <T>(what: string, look: () => T | undefined | false): Promise<T> => {
  for (let i = 0; i < 300; i++) {
    const found = look();
    if (found) return found;
    await new Promise((go) => setTimeout(go, 100));
  }
  throw new Error(`waited 30 s for ${what}`);
};

if (process.argv[2] === "dashboard") {
  process.on("SIGTERM", () => {}); // Next stays until the request is answered
  void import("../lib/jobs").then(({ triggerJobByName }) => triggerJobByName("lessons-digest"));
} else {
  test("Run now ends with the dashboard", async (t) => {
    // @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
    const { definition, writeJobs } = await import("../e2e/fixtures/jobs.mjs");
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-run-now-stops-")));
    t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
    writeJobs(root);
    const file = path.join(root, "job.pid");
    fs.writeFileSync(path.join(path.dirname(definition(root, "lessons-digest")), "run.mjs"), `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(file)}, String(process.pid));\nsetTimeout(() => {}, 60_000);\n`);
    const dashboard = spawn(process.execPath, ["--conditions=react-server", "--import", "tsx", fileURLToPath(import.meta.url), "dashboard"], { env: { ...process.env, DODD_HOME: root, DODD_SCHEDULER: "0" }, stdio: "inherit" });
    const ended = once(dashboard, "exit");
    t.after(() => { dashboard.kill("SIGKILL"); });
    const job = Number(await until("the job", () => fs.existsSync(file) && fs.readFileSync(file, "utf8")));
    t.after(() => { if (pidAlive(job)) process.kill(job, "SIGKILL"); });
    assert.equal(pidAlive(job), true);

    dashboard.kill("SIGTERM");
    const late = setTimeout(() => dashboard.kill("SIGKILL"), 5_000); // as the supervisor does
    await ended;
    clearTimeout(late);
    await until("the job's end", () => !pidAlive(job));

    process.env.DODD_HOME = root;
    const { openJobsService, reconcileStaleManualRuns } = await import("@dodd/jobs");
    const svc = openJobsService();
    try {
      assert.equal(reconcileStaleManualRuns(svc), 1);
      assert.match(svc.store.getLastRun("lessons-digest")!.error!, /interrupted/, "what the next start writes down");
    } finally {
      svc.close();
    }
  });
}
