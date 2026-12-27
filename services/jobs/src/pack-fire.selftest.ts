// A running scheduler and a pack switched off (v0.50 package 2.4): the scheduler's job list is fixed at boot, so at
// fire time runOne checks the job is still in discovery and records a skip instead of running a held pack's job.
//   node --import tsx src/pack-fire.selftest.ts      (from services/jobs)

import fs from "node:fs";
import path from "node:path";
import { repoRootFrom } from "@dodd/core-lib";
// @ts-expect-error plain ESM fixture without type declarations
import { CONTRACT_PACK_ID, installContractPack, writeMachineFile } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";
import { check, pass, total } from "../../../packages/core-lib/src/selftest-check.mjs";

const fx = installContractPack("dodd-pack-fire-");
const prior = process.env.DODD_HOME;
process.env.DODD_HOME = fx.ws;
let close = () => {};
try {
  // The job is switched on in the workspace, and would run as a node job writing a marker.
  const settings = path.join(fx.ws, "dodd.config.yaml");
  const good = `moduleRoots:\n  - ${fx.moduleRoot.replace(/\\/g, "/")}\njobs:\n  notes-digest:\n    enabled: true\n`;
  fs.writeFileSync(settings, good);
  const jobDir = path.join(fx.moduleDir, "jobs", "notes-digest");
  fs.writeFileSync(path.join(jobDir, "run.mjs"), `require("node:fs").writeFileSync(${JSON.stringify(path.join(fx.ws, "ran.txt"))}, "ran");\n`);
  const { openJobsService, jobPackHeld, PACK_CHECK_MS } = await import("./service.ts");
  const { runOne } = await import("./scheduler.ts");
  const svc = openJobsService({ repoRoot: repoRootFrom(import.meta.url) });
  close = () => svc.close();
  const job = svc.jobs.find((j) => j.name === "notes-digest");
  check("the pack's job is in the scheduler's list at boot", !!job);

  check("active pack: no hold", jobPackHeld(svc, job!) === null);
  writeMachineFile(fx.ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);
  const t = Date.now();
  check("within the check window the cached answer stands", jobPackHeld(svc, job!, t + 1000) === null);
  const why = jobPackHeld(svc, job!, t + PACK_CHECK_MS + 1);
  check("after the window, a pack turned off holds its job", !!why && /pack is off or held/.test(why), String(why));

  // runOne at fire time: the fire is recorded as skipped with the reason, and the job does not run.
  await runOne(svc, "notes-digest", "cron", new Date());
  const last = svc.store.getLastRun("notes-digest");
  check("runOne records the fire as skipped with the reason", last?.status === "skipped" && /pack is off or held/.test(last.error ?? ""), JSON.stringify(last));
  check("and the job did not run", !fs.existsSync(path.join(fx.ws, "ran.txt")));

  // Without usable settings no pack is found. That is the reason then, whether the pack is on or off.
  writeMachineFile(fx.ws, "version: 1\n");
  fs.writeFileSync(settings, `${good}bogus: 1\n`);
  const agent = { ...job!, name: "notes-agent", runner: "claude" as const, enabled: true };
  const scheduler = openJobsService({ repoRoot: repoRootFrom(import.meta.url) }); // it has asked for no pack yet
  scheduler.jobs = [{ ...job!, enabled: true }, agent];
  const said: string[] = [];
  const print = console.log;
  console.log = (line: string) => void said.push(line);
  try {
    for (const { name } of scheduler.jobs) await runOne(scheduler, name, "cron", new Date(Date.now() + 60_000));
  } finally {
    console.log = print;
  }
  const held = scheduler.store.getLastRun("notes-digest");
  check("with settings that can't be used, the fire is recorded with that reason", held?.status === "skipped" && held.error === "dodd.config.yaml can't be used, so the jobs of the packs are not known (System > Jobs)", JSON.stringify(held));
  check("and the log says it too, for an agent job as well", said.length === 2 && said.every((line) => /: skipped \(dodd\.config\.yaml can't be used, so /.test(line)), said.join("\n"));
  const later = Date.now();
  fs.writeFileSync(settings, good);
  check("once the file is repaired the pack's job is found again", jobPackHeld(scheduler, scheduler.jobs[0], later + PACK_CHECK_MS + 1) === null);
  scheduler.close();
} catch (e) {
  check("selftest threw", false, (e as Error).stack ?? String(e));
} finally {
  close();
  if (prior === undefined) delete process.env.DODD_HOME;
  else process.env.DODD_HOME = prior;
  try {
    fx.cleanup();
  } catch {
    /* a handle on Windows; the temp folder is left */
  }
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
