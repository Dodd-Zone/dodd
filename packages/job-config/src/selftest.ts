// Self-test for the workspace config editor against a throwaway workspace (never a real
// dodd.config.yaml). B-04: an edit must be validated before it is written, because a
// wrong-typed value makes the next strict read fail, which un-pauses the scheduler and
// switches owner-disabled jobs back on.
//
//   pnpm --filter @dodd/job-config selftest

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { discoverJobs, loadJobConfig } from "./load.ts";
import { listModules } from "./modules.ts";
import type { JobConfig } from "./schema.ts";
import {
  effectiveEnabled,
  isListedJob,
  loadWorkspaceConfig,
  writeJobSchedule,
  writeJobEnabled,
  writeJobNote,
  writeSchedulerPaused,
} from "./workspace-config.ts";
import { check, pass, total } from "../../core-lib/src/selftest-check.mjs";

function throws(fn: () => void): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

const dir = mkdtempSync(join(tmpdir(), "jobconfig-"));
const file = join(dir, "dodd.config.yaml");
const read = () => readFileSync(file, "utf8");

const GOOD = `# owner's notes
scheduler:
  paused: true # keep paused

jobs:
  digest:
    enabled: true # Claude job
  nodejob:
    enabled: false
`;

try {
  // --- wrong-typed values are refused, the file stays byte-identical ---
  writeFileSync(file, GOOD);
  const bad = "false" as unknown as boolean;
  const msg = throws(() => writeJobEnabled(dir, "digest", bad, file));
  check("string enabled is refused", msg !== null && /Refusing to write/.test(msg) && /jobs\.digest\.enabled/.test(msg), String(msg));
  check("refusal leaves the file untouched", read() === GOOD);
  check("the file still loads cleanly after the refusal", !loadWorkspaceConfig(dir, file).error);
  check("number enabled is refused", throws(() => writeJobEnabled(dir, "digest", 1 as unknown as boolean, file)) !== null && read() === GOOD);
  check("number cron is refused", throws(() => writeJobSchedule(dir, "digest", { cron: 5 as unknown as string, timezone: "UTC" }, file)) !== null && read() === GOOD);

  // --- valid writes still work and keep comments and layout ---
  writeJobEnabled(dir, "digest", false, file);
  check("valid enabled write lands", loadWorkspaceConfig(dir, file).config.jobs?.digest?.enabled === false);
  check("comments survive an edit", read().includes("# owner's notes") && read().includes("# keep paused") && read().includes("# Claude job"));
  writeJobSchedule(dir, "digest", { cron: "0 9 * * 1", timezone: "Asia/Tokyo" }, file);
  const digest = loadWorkspaceConfig(dir, file).config.jobs?.digest;
  check("a schedule is written with its zone", digest?.cron === "0 9 * * 1" && digest.timezone === "Asia/Tokyo");
  writeJobSchedule(dir, "digest", null, file);
  check("clearing a schedule removes both and keeps the rest", !/cron:|timezone:/.test(read()) && loadWorkspaceConfig(dir, file).config.jobs?.digest?.enabled === false);
  writeJobSchedule(dir, "nojob", null, file);
  check("clearing a schedule nobody set adds nothing", !read().includes("nojob"));
  writeJobNote(dir, "digest", "costs a run", file);
  check("note write lands", loadWorkspaceConfig(dir, file).config.jobs?.digest?.note === "costs a run");
  writeJobEnabled(dir, "digest", null, file);
  check("clearing enabled removes the key", loadWorkspaceConfig(dir, file).config.jobs?.digest?.enabled === undefined);
  writeSchedulerPaused(dir, false, file);
  check("resume removes scheduler.paused", loadWorkspaceConfig(dir, file).config.scheduler?.paused === undefined);
  check("the edited file has no loader error", !loadWorkspaceConfig(dir, file).error);

  // --- a missing file is created, an invalid result is still refused ---
  const fresh = join(dir, "fresh.yaml");
  writeJobEnabled(dir, "a", true, fresh);
  check("a missing file is created", readFileSync(fresh, "utf8").includes("enabled: true"));

  // --- a file that is already invalid on disk reports clearly ---
  const BROKEN = `jobs:\n  digest:\n    enabled: "false"\nscheduler:\n  paused: true\n`;
  writeFileSync(file, BROKEN);
  const m2 = throws(() => writeJobNote(dir, "other", "x", file));
  check("an unrelated edit to an already-invalid file is refused", m2 !== null && /already invalid/.test(m2) && /jobs\.digest\.enabled/.test(m2), String(m2));
  check("that refusal leaves the file untouched", read() === BROKEN);
  // An edit that repairs it is allowed.
  writeJobEnabled(dir, "digest", null, file);
  check("an edit that repairs the file is allowed", !loadWorkspaceConfig(dir, file).error);

  // --- release.publishRepos: owner/name entries only ---
  writeFileSync(file, "release:\n  publishRepos:\n    - acme/dodd-release\n");
  check("release.publishRepos accepts owner/name", !loadWorkspaceConfig(dir, file).error && loadWorkspaceConfig(dir, file).config.release?.publishRepos?.[0] === "acme/dodd-release");
  writeFileSync(file, "release:\n  publishRepos:\n    - https://example.com/x.git\n");
  check("release.publishRepos refuses a URL", /publishRepos/.test(loadWorkspaceConfig(dir, file).error ?? ""));
  writeFileSync(file, "release:\n  publishRepo: acme/x\n");
  check("an unknown release key is refused", !!loadWorkspaceConfig(dir, file).error);

  // --- advisor.models accepts author aliases; a bad regex is left to doctor, never fails the file ---
  writeFileSync(file, ["advisor:", "  models:", "    authorVendors:", '      custom: ["(", "nebula-bot"]', ""].join("\n"));
  check("advisor.models.authorVendors loads, even with an invalid regex in it", !loadWorkspaceConfig(dir, file).error);

  // --- lessons.notFailures: a broken entry never fails the file; the check of the settings names it ---
  const validateList = () => spawnSync(process.execPath, ["--import", "tsx", "src/validate-cli.ts"], { cwd: join(import.meta.dirname, ".."), env: { ...process.env, DODD_HOME: listWs }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  const listWs = join(dir, "not-failures");
  mkdirSync(join(listWs, "content"), { recursive: true });
  const listFile = join(listWs, "dodd.config.yaml");
  writeFileSync(listFile, 'lessons:\n  notFailures:\n    - HOLD\n    - 42\n    - ""\n    - WAIT: later\n');
  check("lessons.notFailures loads, even with broken entries", !loadWorkspaceConfig(listWs, listFile).error, loadWorkspaceConfig(listWs, listFile).error);
  const named = validateList();
  const skipped = named.stdout.split(/\r?\n/).filter((l) => l.startsWith("warning: lessons.notFailures"));
  check("validate names each broken entry of lessons.notFailures by its number, as a warning", named.status === 0 && skipped.length === 3 && [2, 3, 4].every((n, i) => skipped[i].includes(`entry ${n} is`)), named.stdout + named.stderr);
  writeFileSync(listFile, "scheduler:\n  paused: true\nlessons:\n  # notFailures:\n  #   - HOLD\n");
  const emptied = loadWorkspaceConfig(listWs, listFile);
  check("an empty lessons key keeps the other settings", !emptied.error && emptied.config.scheduler?.paused === true, emptied.error);
  writeFileSync(listFile, "lessons:\n  notFailures: HOLD\n");
  check("validate says when lessons.notFailures is no list", /^warning: lessons\.notFailures .* is not a list/m.test(validateList().stdout));
  writeFileSync(listFile, "lessons:\n  notFailures: [HOLD, 'WAIT: later']\n");
  check("validate is silent about a good list", !/lessons\.notFailures/.test(validateList().stdout));
  writeFileSync(listFile, "lessons:\n  notFailure: [HOLD]\n");
  check("an unknown lessons key is refused", /notFailure/.test(loadWorkspaceConfig(listWs, listFile).error ?? ""));

  // --- a broken dodd.config.yaml keeps Claude jobs off (they spend tokens); node jobs keep their default ---
  const claudeJob = { name: "digest", runner: "claude", enabled: true } as JobConfig;
  const nodeJob = { name: "sweep", runner: "node", enabled: true } as JobConfig;
  for (const [label, text] of [
    ["unparsable", "jobs:\n  digest:\n    enabled: true\n  sweep: [unclosed\n"],
    ["schema-invalid", 'jobs:\n  digest:\n    enabled: true\n  sweep:\n    enabled: "yes"\n'],
  ] as const) {
    const brokenFile = join(dir, `broken-${label}.yaml`);
    writeFileSync(brokenFile, text);
    const ws = loadWorkspaceConfig(dir, brokenFile);
    check(`a broken file (${label}) loads with an error`, !!ws.error);
    check(`a broken file (${label}) keeps a default-on Claude job off`, effectiveEnabled(claudeJob, ws) === false);
    check(`a broken file (${label}) leaves a node job at its default`, effectiveEnabled(nodeJob, ws) === true);
  }
  // A parse is kept (a broken file isn't parsed again on every job); a failed read is not.
  for (const label of ["unparsable", "schema-invalid"]) {
    const brokenFile = join(dir, `broken-${label}.yaml`);
    check(`a broken file (${label}) is parsed once`, loadWorkspaceConfig(dir, brokenFile) === loadWorkspaceConfig(dir, brokenFile));
  }
  const unopenable = join(dir, "a-folder.yaml");
  mkdirSync(unopenable);
  const first = loadWorkspaceConfig(dir, unopenable);
  check("a file that can't be opened is tried again", !!first.error && first !== loadWorkspaceConfig(dir, unopenable));
  const okFile = join(dir, "ok-enabled.yaml");
  writeFileSync(okFile, "jobs:\n  digest:\n    enabled: true\n");
  check("a valid file still enables a Claude job", effectiveEnabled({ ...claudeJob, enabled: false }, loadWorkspaceConfig(dir, okFile)) === true);

  // --- unparsable and non-map files are still refused ---
  writeFileSync(file, "jobs: [unclosed\n");
  check("an unparsable file is refused", /does not parse/.test(throws(() => writeJobEnabled(dir, "a", true, file)) ?? ""));
  writeFileSync(file, "- a\n- b\n");
  check("a non-mapping file is refused", /not a mapping/.test(throws(() => writeJobEnabled(dir, "a", true, file)) ?? ""));

  // --- the parser reports errors only: an unknown tag is none, and a damaged file is refused ---
  const said: string[] = [];
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error) => void said.push(String(warning))) as typeof process.emitWarning;
  try {
    const TAG = "!made-up";
    const root = join(dir, "modules");
    const jobFile = join(root, "tagged", "jobs", "one", "config.yaml");
    mkdirSync(join(root, "tagged", "jobs", "one"), { recursive: true });
    const job = `name: one\nfrequency: daily\ncron: "0 9 * * *"\ntimezone: UTC\nrunner: node\nmodel: none\nexec: { command: node, args: [${TAG} job.mjs] }\ndisplay: { name: One, label: O, color: "#111111" }\nmanagedBy: jobs\ntype: cache-writer\noutputs: [.dodd/cache/one.json]\n`;
    writeFileSync(jobFile, job);
    check("a job file with an unknown tag still loads", loadJobConfig(jobFile).name === "one");
    writeFileSync(join(root, "tagged", "dodd.module.yaml"), `name: ${TAG} tagged\n`);
    check("a module file with an unknown tag still loads", listModules([root]).modules.some((m) => m.name === "tagged"));
    const tagged = join(dir, "tagged.yaml");
    writeFileSync(tagged, `scheduler:\n  paused: true\njobs:\n  one:\n    note: ${TAG} kept\n`);
    check("settings with an unknown tag still load", loadWorkspaceConfig(dir, tagged).config.scheduler?.paused === true);
    writeSchedulerPaused(dir, false, tagged);
    check("...and can still be changed, with the rest as it was", loadWorkspaceConfig(dir, tagged).config.scheduler?.paused !== true && readFileSync(tagged, "utf8").includes(`note: ${TAG} kept`), readFileSync(tagged, "utf8"));
    for (const damaged of [`${job}more: [unclosed\n`, `${job}name: twice\n`, `${job}more: *nobody\n`]) {
      writeFileSync(jobFile, damaged);
      check("a damaged job file is refused", throws(() => loadJobConfig(jobFile)) !== null, damaged.slice(-20));
    }
    check("an unknown tag is not reported", said.length === 0, said.join(" | "));
  } finally {
    process.emitWarning = emit;
  }

  // --- a job for the maintainers of Dodd is listed once the settings say something about it ---
  const listed = (yaml: string, audience?: "maintainer", enabled = false) => {
    writeFileSync(file, yaml);
    return isListedJob({ name: "digest", audience, runner: "node", enabled }, loadWorkspaceConfig(dir, file));
  };
  check("a job for everybody is always listed", listed("{}\n") && listed("jobs:\n  digest: { enabled: false }\n"));
  check("one for maintainers isn't, whatever the settings say about others", !listed("{}\n", "maintainer") && !listed("jobs:\n  other: { enabled: true }\n", "maintainer"));
  check("...and is with an entry of its own, on or off", listed("jobs:\n  digest: { enabled: true }\n", "maintainer") && listed("jobs:\n  digest: { enabled: false }\n", "maintainer"));
  check("...and without one while its definition has it on: nothing runs unseen", listed("{}\n", "maintainer", true) && listed("jobs:\n  digest: { enabled: false }\n", "maintainer", true));
  const updates = join(import.meta.dirname, "../../../modules/updates");
  check("the two jobs of the core that only its maintainers need say so, and no other of the module does",
    discoverJobs(join(updates, "jobs")).jobs.map((j) => `${j.name}:${j.audience ?? ""}`).join() === "council-queue-reporter:maintainer,release-check:,scratch-sweep:maintainer");
  check("the module's settings no longer name those of the council", !/council/i.test(readFileSync(join(updates, "dodd.module.yaml"), "utf8")));

  // --- the validate command names each job that is on but that the scheduler can't start (@dodd/jobs tests which) ---
  const checked = join(dir, "checked");
  const define = (name: string, schedule: object) => {
    const at = join(checked, "mods", "made-up", "jobs", name);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "job.mjs"), "");
    writeFileSync(join(at, "config.yaml"), JSON.stringify({ name, timezone: "UTC", runner: "node", model: "none", exec: { command: "node", args: ["job.mjs"], base: "job" }, display: { name, label: "X", color: "#111111" }, managedBy: "jobs", outputs: ["x.json"], ...schedule }));
  };
  define("fine", { frequency: "daily", time: "10:00" });
  define("typo", { frequency: "daily", time: "10:00", timezone: "Europe/Londn" });
  define("monthly", { frequency: "monthly" });
  define("off", { frequency: "monthly", enabled: false });
  writeFileSync(join(checked, "mods", "made-up", "dodd.module.yaml"), "name: made-up\n");
  writeFileSync(join(checked, "dodd.config.yaml"), "moduleRoots: [mods]\n");
  const validate = () => spawnSync(process.execPath, ["--import", "tsx", join(import.meta.dirname, "validate-cli.ts")], { cwd: join(import.meta.dirname, ".."), env: { ...process.env, DODD_HOME: checked }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  const warned = (out: string) => out.split(/\r?\n/).filter((l) => l.startsWith("warning: "));
  const v = validate();
  check("the validate command warns of the two jobs that can't be scheduled, with the reason, and of no other", v.status === 0 && warned(v.stdout).length === 2
    && warned(v.stdout).some((l) => l.startsWith("warning: [typo] does not start by itself: unknown time zone 'Europe/Londn'"))
    && warned(v.stdout).some((l) => /^warning: \[monthly\] does not start by itself: .*set an explicit cron:/.test(l)), `${v.status} ${v.stdout.slice(-600)} ${v.stderr.slice(0, 300)}`);
  define("refused", { frequency: "daily", timezone: undefined });
  const w = validate();
  check("...also beside a definition that is refused", w.status === 1 && warned(w.stdout).length === 2 && /\[refused\]/.test(w.stderr), `${w.status} ${w.stderr.slice(0, 300)}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
