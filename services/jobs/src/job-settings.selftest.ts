// What a job gets of the scheduler's environment (docs/jobs.md, "What a job gets from the environment"):
// a script job and a Claude job are started for real, with made-up secrets in this process. And what its history keeps of a key.
//   node --import tsx src/job-settings.selftest.ts      (from services/jobs)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { repoRootFrom } from "@dodd/core-lib";

let failed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (!cond) failed++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

const tmp = fs.mkdtempSync(path.join(process.env.DODD_TEST_TMP || os.tmpdir(), "dodd-job-settings-"));
const ws = path.join(tmp, "ws");
const home = path.join(tmp, "home");
const write = (rel: string, text: string) => {
  const file = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const job = (module: string, name: string, extra: string) => write(`ws/modules/${module}/jobs/${name}/config.yaml`, `name: ${name}
display: { name: ${name}, label: J, color: "#22d3ee" }
frequency: hourly
timezone: UTC
timeoutMin: 1
output: content/ops-runs/${name}.md
managedBy: jobs
${extra}`);

const seen = path.join(tmp, "seen.json");
const probe = `require("node:fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify(Object.keys(process.env)));\n`;
const script = "runner: node\nmodel: none\nexec: { command: node, args: [run.cjs], base: job }\n";
write("ws/content/README.md", "");
write("home/.claude.json", JSON.stringify({ mcpServers: { x: { headers: { Authorization: "Bearer ${SERVER_TOKEN}" } } } }));
write("ws/dodd.config.yaml", "moduleRoots: [modules]\njobs:\n  silent: { enabled: true, secrets: [LISTED_TOKEN, DODD_SERVICE_TOKEN] }\n"
  + "  dodd-improve-weekly: { enabled: true, agent: { harness: claude-code, promptFile: prompts/mine.md } }\n");
write("ws/prompts/mine.md", "Call it with $PROMPT_TOKEN, then use the skill sell-report.\n");
write("ws/.claude/skills/sell-report/SKILL.md", "Needs $SKILL_TOKEN.\n");
write("ws/modules/one/dodd.module.yaml", "name: one\nrequires:\n  secrets: [ONE_SECRET, ONE_ACCOUNT]\n");
job("one", "declared", script);
write("ws/modules/one/jobs/declared/run.cjs", probe);
write("ws/modules/two/dodd.module.yaml", "name: two\n");
job("two", "silent", script);
write("ws/modules/two/jobs/silent/run.cjs", `${probe}process.env.TWO_KEY;\n`);
write("ws/modules/three/dodd.module.yaml", "name: three\n");
job("three", "agent", "runner: claude\nmodel: default\nallowedTools: [Read]\n");
write("ws/modules/three/jobs/agent/prompt.md", "Write a line.\n");

// "Claude" is a script that writes down the names it got, as the two jobs above do. Windows can start no script with
// these arguments, so there node stands in, ends at the first of them, and the run's log says what was kept back.
const claudeScript = write("claude.cjs", `#!/usr/bin/env node\n${probe}`);
fs.chmodSync(claudeScript, 0o755);
const windows = process.platform === "win32";

const env = process.env;
const MADE_UP = ["ONE_SECRET", "ONE_ACCOUNT", "TWO_KEY", "LISTED_TOKEN", "STRAY_API_TOKEN", "SERVER_TOKEN", "ANTHROPIC_API_KEY", "PROMPT_TOKEN", "SKILL_TOKEN"];
const RESERVED = "DODD_SERVICE_TOKEN";
const before = { ...env };
Object.assign(env, {
  DODD_HOME: ws, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, DODD_WITHHELD_NAMES: "EARLIER_TOKEN",
  DODD_CLAUDE_BIN: windows ? process.execPath : claudeScript, ...Object.fromEntries([...MADE_UP, RESERVED].map((name) => [name, "made-up-value"])),
});
let close = () => {};
try {
  const { openJobsService, triggerJob } = await import("./service.ts");
  const svc = openJobsService({ repoRoot: repoRootFrom(import.meta.url) });
  close = () => svc.close();
  check("the made-up modules load", svc.errors.length === 0, JSON.stringify(svc.errors));
  const run = async (name: string) => {
    fs.rmSync(seen, { force: true });
    const { result } = await triggerJob(svc, name);
    const names = fs.existsSync(seen) ? (JSON.parse(fs.readFileSync(seen, "utf8")) as string[]).map((n) => n.toUpperCase()) : [];
    return { got: MADE_UP.filter((n) => names.includes(n)).join(), names, log: result?.logPath ? fs.readFileSync(result.logPath, "utf8") : "", status: result?.status };
  };

  const declared = await run("declared");
  check("script job: what its module declares, and nothing else", declared.got === "ONE_SECRET,ONE_ACCOUNT", declared.got || declared.log);
  check("its log names what was kept back, without a value", /Not handed to this job.*ANTHROPIC_API_KEY.*EARLIER_TOKEN.*STRAY_API_TOKEN.*TWO_KEY.*requires\.secrets/.test(declared.log) && !declared.log.includes("made-up-value"), declared.log);
  check("and the job's own variables are there", declared.names.includes("DODD_JOB_NAME") && !declared.names.includes("DODD_WITHHELD_NAMES"));

  const silent = await run("silent");
  check("script job that declares nothing: the name in its script, and the one in dodd.config.yaml", silent.got === "TWO_KEY,LISTED_TOKEN" && silent.status === "success", silent.got || silent.log);

  check("a name of Dodd's own stays out although the list has it, and the log says so", !silent.names.includes(RESERVED) && silent.names.length > 0
    && /Not handed to this job, although jobs\.<job>\.secrets.*lists it: DODD_SERVICE_TOKEN\./.test(silent.log) && !/DODD_SERVICE_TOKEN/.test(declared.log), silent.log);

  const agent = await run("agent");
  const kept = /Not handed to this job[^:]*: ([^.]*)\./.exec(agent.log)?.[1].split(", ") ?? MADE_UP;
  check("Claude job: its own names and those its configuration names", (windows ? MADE_UP.filter((n) => !kept.includes(n)).join() : agent.got) === "SERVER_TOKEN,ANTHROPIC_API_KEY", agent.got || agent.log);

  const own = await run("dodd-improve-weekly");
  const ownKept = /Not handed to this job[^:]*: ([^.]*)\./.exec(own.log)?.[1].split(", ") ?? MADE_UP;
  check("a job with agent.promptFile: the names in that prompt and in the skill it names", !["PROMPT_TOKEN", "SKILL_TOKEN"].some((n) => ownKept.includes(n)) && ownKept.includes("STRAY_API_TOKEN")
    && (windows || (own.names.includes("PROMPT_TOKEN") && own.names.includes("SKILL_TOKEN"))), own.log);

  // The reason of a run goes to the job's page, the feed, alerts and agents: a key in it is hidden before it is kept.
  const key = ["gh", "p_", "aB3dE6gH9kLm4TqW".repeat(3).slice(0, 36)].join("");
  const says = { status: "failed", exitCode: 1, durationMs: 1, logPath: "", timedOut: false, isError: null, tokensEstimate: 0, costUsd: 0, permissionDenials: [], degraded: false } as const;
  const { result: told } = await triggerJob(svc, "declared", { runner: async () => ({ ...says, permissionDenials: [], error: `exit 1: refused ${key} at /srv/x.mjs` }) });
  check("a key in the reason of a run is hidden, the rest stays", told?.error === "exit 1: refused ••• at /srv/x.mjs" && svc.store.getLastRun("declared")?.error === told.error);
  await triggerJob(svc, "declared", { runner: async () => { throw new Error(`no ${key}`); } }).catch(() => {});
  check("so is one in an error that ends the run", svc.store.getLastRun("declared")?.error === "no •••");

  // Damaged after the start: whether it lists a secret for this job can't be known.
  write("ws/dodd.config.yaml", "moduleRoots: [modules]\njobs: {\n");
  const unsure = await run("declared");
  check("a damaged dodd.config.yaml: the job runs with every name, and its log says so", unsure.status === "success" && unsure.got === MADE_UP.join() && !unsure.names.includes(RESERVED)
    && /Handed to this job although nothing was found.*dodd\.config\.yaml can't be read.*STRAY_API_TOKEN/.test(unsure.log) && !unsure.log.includes("made-up-value"), unsure.got || unsure.log);
} catch (e) {
  check("selftest threw", false, (e as Error).stack ?? String(e));
} finally {
  close();
  for (const key of Object.keys(env)) if (!(key in before)) delete env[key];
  Object.assign(env, before);
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* a handle on Windows; the temp folder is left */
  }
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exitCode = failed ? 1 : 0;
