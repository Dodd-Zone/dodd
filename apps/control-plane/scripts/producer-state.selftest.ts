// @selftest react-server
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describeSchedulerLease, schedulerLeaseFile } from "@dodd/core-lib/scheduler-lease";
// @ts-expect-error plain ESM fixture without type declarations
import { CONTRACT_PACK_ID, installContractPack, writeMachineFile } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

async function main() {
  const fx = installContractPack("dodd-producer-state-");
  process.env.DODD_HOME = fx.ws;
  process.env.DODD_SCHEDULER = "0";
  const cfg = path.join(fx.ws, "dodd.config.yaml");
  fs.writeFileSync(cfg, `moduleRoots: [packs/${CONTRACT_PACK_ID}/modules]\njobs:\n  notes-digest: { enabled: true }\n`);
  const cache = path.join(fx.ws, ".dodd", "cache");
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(path.join(cache, "fx-feed.json"), JSON.stringify({ fetchedAt: new Date().toISOString(), rows: [] }));
  fs.writeFileSync(path.join(fx.moduleDir, "dodd.module.yaml"), `name: fx-notes
contributes:
  inbound:
    - { id: fx-feed, label: Fixture feed, reader: rows-file, renderer: github, cache: fx-feed.json, producer: notes-digest }
`);
  const packOff = `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`;
  writeMachineFile(fx.ws, packOff);
  const { getJobsService, jobsWithState } = await import("../lib/jobs");
  const { buildPackSources } = await import("../lib/data/inbound");
  const { describeFreshness } = await import("../lib/format/freshness");
  const service = getJobsService();
  try {
    const job = "notes-digest";
    assert.ok(!jobsWithState().some((row) => row.name === job));
    const lastSuccessAt = "2026-11-30T09:00:00.000Z";
    const lastRunAt = "2026-12-01T09:00:00.000Z";
    for (const [endedAt, status] of [[lastSuccessAt, "success"], [lastRunAt, "failed"]] as const) {
      const id = service.store.startRun({ jobName: job, trigger: "manual", startedAt: endedAt });
      service.store.finishRun(id, { status, endedAt });
    }
    writeMachineFile(fx.ws, "version: 1\n");
    assert.ok(!jobsWithState().some((row) => row.name === job), "the jobs service still has its original definitions");
    const source = async () => (await buildPackSources(["fx-feed"])).sources["fx-feed"];
    assert.deepEqual((await source()).producer, {
      job, enabled: true, managedBy: "jobs", lastSuccessAt, lastRunAt, schedulerOff: true,
    });

    const lease = schedulerLeaseFile(fx.ws);
    fs.mkdirSync(path.dirname(lease), { recursive: true });
    fs.writeFileSync(lease, "{");
    assert.equal(describeSchedulerLease(lease).state, "unreadable");
    const uncertain = await source();
    assert.equal(uncertain.producer?.schedulerOff, undefined, "an unreadable lease cannot confirm the scheduler is off");
    assert.doesNotMatch(describeFreshness(uncertain)?.text ?? "", /scheduler is off/);

    fs.writeFileSync(cfg, fs.readFileSync(cfg, "utf8").replace("true", "false"));
    const off = await source();
    assert.deepEqual(off.producer, {
      job, enabled: false, managedBy: "jobs", lastSuccessAt, lastRunAt,
    });
    assert.match(describeFreshness(off)?.text ?? "", /notes-digest is switched off, last success/);
    console.log("producer state: a service opened while the pack was off reads config, history and scheduler state");
  } finally {
    service.close();
    fx.cleanup();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
