// The weekly limit on new ideas (the proposals queue), beside the one for lesson candidates (intake-admission.selftest.mjs).
// Disposable workspaces only; time is the `now` the intake takes, so no test waits.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as P from "./proposals.mjs";
import { parseLog } from "./logs.mjs";
import { localDate } from "../../core-lib/src/local-date.mjs";

const { markProposalDone, readProposals, rejectProposal, runProposalsIntake } = P;
const CORE = fileURLToPath(new URL("../../../", import.meta.url));
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-14T12:00:00.000Z");
/** The day on this computer, whatever its time zone, when the places taken at T0 are free again. */
const [week, twoWeeks] = [7, 14].map((n) => localDate(new Date(T0 + n * DAY)));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-proposal-limit-"));
let checks = 0;
const ok = (condition, message) => { assert.ok(condition, message); checks++; };
const workspace = (name) => {
  const ws = path.join(root, name);
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "{}\n");
  return ws;
};
const idea = (title, summary = `About ${title}.`) => ({ title, summary, layer: "core" });
const text = (ideas) => `---\ndate: 2026-12-14\n---\n\`\`\`yaml\nimprovement-candidates: ${JSON.stringify(ideas)}\n\`\`\`\n`;
const rel = (name) => `missions/general/sessions/${name}/interaction-log.md`;
const log = (ws, name, ideas) => {
  const file = path.join(ws, "content", rel(name));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text(ideas));
};
const some = (from, n) => Array.from({ length: n }, (_, i) => idea(`Idea number ${from + i}`));
const by = (ws, status) => readProposals(ws).items.filter((i) => i.status === status);
const run = (args, env) => spawnSync(process.execPath, args, { encoding: "utf8", windowsHide: true, env: { ...process.env, ...env } });

try {
  // ---- five offered, the rest held back and named, as for lesson candidates
  const ws = workspace("seven");
  log(ws, "2026-12-14-a", some(1, 12));
  const first = runProposalsIntake(ws, { now: T0 });
  ok(by(ws, "pending").length === 5 && by(ws, "deferred").length === 7, `12 new ideas: 5 offered, 7 held back (${by(ws, "pending").length} offered)`);
  ok(first.added === 12 && first.offered === 5 && first.held === 7 && first.heldNew.length === 7, "the run counts them");
  const lines = P.heldBackLines(first);
  ok(lines.length === 7 && lines.every((l) => /limit \(5 new in any 7 days\)/.test(l)), "each held back idea has a line that says why");
  ok(lines.slice(0, 5).every((l) => l.includes(week)) && lines.slice(5).every((l) => l.includes(twoWeeks)), `and until when, also past the next week: ${lines.join("\n")}`);

  // ---- a rolling window, not a week start; nothing is lost and nothing expires
  ok(runProposalsIntake(ws, { now: T0 + 6 * DAY }).offered === 0, "no room before the seven days have passed");
  ok(runProposalsIntake(ws, { now: T0 + 7 * DAY - 1 }).offered === 0 && runProposalsIntake(ws, { now: T0 + 7 * DAY }).offered === 5, "five places are free seven days later, to the millisecond, as the lines said");
  ok(runProposalsIntake(ws, { now: T0 + 60 * DAY }).offered === 2 && by(ws, "pending").length === 12, "all twelve are offered in the end, also after more than 30 days");

  // ---- what is no new idea: an edit, a decision
  const calm = workspace("calm");
  log(calm, "2026-12-14-a", some(1, 6));
  runProposalsIntake(calm, { now: T0 });
  log(calm, "2026-12-14-a", some(1, 6).map((i) => ({ ...i, summary: "Said better." })));
  const edited = runProposalsIntake(calm, { now: T0 + 1000 });
  ok(edited.mentions === 6 && edited.added === 0 && edited.heldNew.length === 0 && by(calm, "pending").length === 5, "edited ideas take no place and are not held back again");
  const [one, two, three] = by(calm, "pending").map((i) => i.cid);
  rejectProposal(calm, one, "no");
  markProposalDone(calm, two, { note: "built" });
  P.askProposalChanges(calm, three, "Name the file.");
  P.proposalToTask(calm, three, "T-0001");
  ok(by(calm, "rejected").length === 1 && by(calm, "done").length === 1 && by(calm, "task").length === 1, "decisions work with the limit reached");
  ok(runProposalsIntake(calm, { now: T0 + 2000 }).offered === 0, "a decision gives no place back, as for lesson candidates");

  // ---- offered now, by hand
  const heldCid = by(calm, "deferred")[0].cid;
  P.admitProposal(calm, heldCid, { now: T0 + 3000 });
  ok(readProposals(calm).items.find((i) => i.cid === heldCid).status === "pending", "admit offers it over the limit");
  assert.throws(() => P.admitProposal(calm, heldCid), /already pending/); checks++;

  // ---- ideas from before the limit keep their place and use none
  const old = workspace("old");
  log(old, "2026-12-01-a", some(1, 8));
  runProposalsIntake(old, { now: T0, maxNewPerWeek: 100 });
  const file = path.join(old, ".dodd/proposals/queue.json");
  const q = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const i of q.items) delete i.admittedAt;
  delete q.intake;
  fs.writeFileSync(file, JSON.stringify(q));
  log(old, "2026-12-14-b", some(20, 2));
  ok(runProposalsIntake(old, { now: T0 }).offered === 2 && by(old, "pending").length === 10, "eight old ones that wait neither count nor are held back");

  // ---- the limit 0, and a run without a setting keeps the last one
  const none = workspace("none");
  log(none, "2026-12-14-a", some(1, 1));
  const zero = runProposalsIntake(none, { now: T0, maxNewPerWeek: 0 });
  ok(zero.offered === 0 && /until the limit is raised/.test(P.heldBackLines(zero)[0]), "0 offers nothing and says what ends that");
  ok(runProposalsIntake(none, { now: T0 }).offered === 0 && runProposalsIntake(none, { now: T0, maxNewPerWeek: 1 }).offered === 1, "a plain intake keeps the recorded limit");

  // ---- what an agent is told about the log it just wrote
  const told = workspace("told");
  const tell = (name, ideas) => P.newIdeasHeldBack(told, rel(name), parseLog(text(ideas)), { now: T0 });
  ok(tell("new", some(1, 5)) === null, "five fit: nothing to say");
  ok(tell("new", some(1, 7)).startsWith("2 of the 7 ") && tell("new", some(1, 7)).includes(week), "two of seven are over the limit, with the day");
  log(told, "2026-12-14-a", some(1, 6));
  runProposalsIntake(told, { now: T0 });
  ok(tell("2026-12-14-a", some(1, 6)) === null, "ideas that are in the queue already are not new");
  ok(/^1 of the 1 .* is over /.test(tell("other", some(30, 1))) && tell("other", some(30, 1)).includes(week), "a new one waits behind the one that is held back");

  // ---- two runs at the same moment
  const race = workspace("race");
  for (let i = 0; i < 4; i++) log(race, `2026-12-14-${i}`, some(i * 10, 3));
  const job = path.join(CORE, "modules/dodd-improve/jobs/proposals-intake/intake.mjs");
  const jobEnv = (dir, config) => ({ DODD_WORKSPACE_ROOT: dir, DODD_MODULE_CONFIG: config, PATH: path.join(root, "no-gh") });
  await Promise.all([1, 2, 3].map(() => new Promise((resolve) => spawn(process.execPath, [job], { env: { ...process.env, ...jobEnv(race, "{}") }, windowsHide: true, stdio: "ignore" }).on("exit", resolve))));
  ok(by(race, "pending").length === 5 && by(race, "deferred").length === 7, "three jobs at once offer five together");

  // ---- the job and the command line: the setting, a damaged one, and what they print
  const jobs = [["{\"maxNewProposalsPerWeek\":2}", 2], ["{\"maxNewPerWeek\":1}", 5], ["{\"maxNewProposalsPerWeek\":\"many\"}", 5], ["{broken", 5]];
  for (const [i, [config, offered]] of jobs.entries()) {
    const dir = workspace(`job-${i}`);
    log(dir, "2026-12-14-a", some(1, 6));
    const { stdout } = run([job], jobEnv(dir, config));
    ok(by(dir, "pending").length === offered && stdout.includes(`${offered} offered`) && (stdout.match(/not offered yet, over this week's limit/g) ?? []).length === 6 - offered, `the job with ${config}: ${stdout}`);
  }
  const cli = (...args) => run([path.join(CORE, "ops/scripts/proposals.mjs"), "--ws", path.join(root, "job-1"), ...args]).stdout;
  ok(/1 more held back/.test(cli("list")) && !/more held back/.test(cli("list", "--all")) && /held back until \d{4}-\d\d-\d\d at the earliest/.test(cli("list", "--held")), "list says that one is held back, and --held until when");
  ok(/^Offered /.test(cli("admit", by(path.join(root, "job-1"), "deferred")[0].cid)) && /Nothing is held back/.test(cli("list", "--held")), "admit offers it");

  console.log(`proposal limit: ${checks} checks passed`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
