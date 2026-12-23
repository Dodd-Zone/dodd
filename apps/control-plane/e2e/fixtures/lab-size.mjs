// A made-up workspace as big and uneven as a real one: the mode `lab` of e2e-workspace.ts. For looking at pages and for tests that ask for it;
// the usual end-to-end run doesn't build it. SCENARIOS each change one thing in it. Every time in it counts from `now`, and nothing is left
// to chance, so the same `now` gives the same files. Runs under tsx, because the readers it asks to write are TypeScript.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { configFile, modulesOf, openRuns, writeJobs, writeRuns } from "./jobs.mjs";
import { writeDocument } from "./library.mjs";
import { writeNote } from "./notes.mjs";
import { writeTask } from "./tasks.mjs";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** What is in it. scripts/lab-size.selftest.ts reads each of these back as the dashboard does. */
export const COUNTS = { openTasks: 133, closedTasks: 420, nextSteps: 579, proposals: 64, sessions: 200, activeMissions: 34, missions: 60, roadmaps: 18, notes: 72, lessons: 45 };

/** Key, name, share of the open tasks. One is busy, some are quiet, one has nothing at all. */
const PROJECTS = [["ATLAS", "Payments platform", 64], ["NOVA", "Invoice tax engine", 24], ["ORBIT", "Webhook delivery", 17], ["HELIX", "Identity service", 9], ["PULSE", "Metrics and alerts", 6], ["KITE", "Partner portal", 3], ["LUMEN", "Search", 1], ["VERGE", "Checkout", 1], ["ZEPHYR", "Docs site", 0]];
const DO = ["Check", "Move", "Write down", "Compare", "Repair", "Retire", "Measure", "Explain", "Split", "Confirm"];
const WHAT = ["the retry limits of the gateway", "the nightly export", "the rounding of small invoices", "the signing keys of partners", "the replay of lost events", "the alert thresholds", "the search index", "the token refresh", "the checkout copy", "the settlement batches", "the timeout of the portal"];
const WHY = ["before the freeze", "for bank holidays", "after the move to the new storage", "with the numbers of November", "", "on small screens", "for the audit"];
const LONG = "A title that somebody wrote in one go and never shortened, with the reason, the person who asked, the date it was promised for and what came of it";
const ONE_WORD = "settlement-reconciliation-idempotency-key-rotation-window-for-partner-sandboxes-in-every-region";
/** A plain title of its own for each number; every so often one that is hard to lay out. */
const title = (i) => (i % 41 === 7 ? `${LONG} (${i})` : i % 53 === 11 ? `${ONE_WORD}-${i}` : i % 29 === 3 ? `Fix ${i}` : [`${DO[i % DO.length]} ${WHAT[i % WHAT.length]}`, WHY[i % WHY.length], i >= 770 ? `(${i})` : ""].filter(Boolean).join(" "));
const pick = (list, i) => list[i % list.length];

/** Writes the workspace into the empty folder `ws` and the sessions into `homes`; returns the environment that a dashboard needs to see them. */
export async function writeLabSize(ws, homes, now) {
  const lessons = await import("@dodd/lessons");
  return at(now, () => {
    const put = (rel, text) => { const file = path.join(ws, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
    const date = (daysAgo) => new Date(now - daysAgo * DAY).toISOString().slice(0, 10);
    writeJobs(ws);
    writeRuns(ws);

    // ---- projects and tasks ----
    put("content/tasks/settings.yaml", `projects:\n${PROJECTS.map(([key, name]) => `  - { key: ${key}, name: ${name} }`).join("\n")}\n`);
    for (const [key, name] of PROJECTS) {
      put(`content/projects/${key.toLowerCase()}/project.yaml`, `version: 1\nkey: ${key}\nname: ${name}\nkind: software\nstatus: ${key === "VERGE" ? "paused" : "active"}\n${key === "ZEPHYR" ? "" : `purpose: Everything about ${name.toLowerCase()}.\n`}`);
      put(`content/projects/${key.toLowerCase()}/README.md`, `# ${name}\n\n${key === "ZEPHYR" ? "" : `How ${name.toLowerCase()} works, and who to ask.\n`}`);
    }
    // The open ones by project in the shares above, the rest without one. Due from 11 months ago to next year; most have no date.
    const owners = PROJECTS.flatMap(([key, , share]) => Array(share).fill(key));
    for (let i = 0; i < COUNTS.openTasks; i++) {
      writeTask(ws, i + 1, {
        title: title(i), project: owners[i], owner: i % 3 ? "ai" : "me", priority: `p${1 + ((i * 7) % 10 > 1) + ((i * 7) % 10 > 6)}`, status: pick(["todo", "todo", "doing", "todo", "waiting", "todo", "blocked"], i),
        due: i % 5 === 0 ? pick([-330, -40, -3, -1, 0, 1, 2, 6, 13, 45, 370], i / 5) : null, labels: i % 6 === 0 ? ["urgent", "ops"] : [], body: i % 4 ? `What is known so far about number ${i}.\n` : "",
      });
    }
    for (let i = 0; i < COUNTS.closedTasks; i++) writeTask(ws, 200 + i, { title: title(200 + i), project: owners[(i * 5) % 140], owner: i % 4 ? "ai" : "me", status: i % 17 ? "done" : "dropped", done: 1 + i * 0.8 });
    put("content/tasks/T-0900-broken.md", "---\nid: T-0900\ntitle: [\n---\n");

    // ---- missions with their sessions and next steps ----
    const steps = Array(COUNTS.missions).fill(0);
    // The first has very many; the fourth has an empty section; missions that ended keep what nobody ticked.
    steps[0] = 96;
    for (let left = COUNTS.nextSteps - steps[0], i = 1; left > 0; i++) if (i % steps.length !== 3 && i % steps.length !== 0) { const n = Math.min(left, 1 + ((i * 5) % 17)); steps[i % steps.length] += n; left -= n; }
    const slug = (i) => `${date(3 + i * 4)}-${pick(["payout-retries", "tax-export", "webhook-replay", "token-refresh", "alert-noise", "partner-portal", "search-speed"], i)}-${i + 1}`;
    const box = (from, n, mark) => Array.from({ length: n }, (_, k) => `- [${mark}] ${title(1000 + from * 31 + k)}`).join("\n");
    let ideas = 0;
    for (let i = 0; i < COUNTS.missions; i++) {
      const status = i < COUNTS.activeMissions ? "active" : i < 52 ? "complete" : i < 57 ? "on-hold" : "draft";
      const name = i === 5 ? LONG : i === 9 ? ONE_WORD : `${pick(DO, i)} ${pick(WHAT, i + 3)}`;
      const last = Math.floor(steps[i] / 4); // these stand in the last session's log
      const age = (status === "active" ? (i * i) / 9 : 30 + i * 3) * DAY;
      const project = i % 8 === 6 ? {} : { project: pick(PROJECTS, i % 3 ? 0 : i)[0] };
      writeDocument(ws, `missions/${slug(i)}/README.md`, { type: "mission", schema_version: 1, title: name, status, created: date(3 + i * 4), priority: `P${1 + (i % 3)}`, tags: ["ops"], ...project },
        `# ${name}\n\n## Objective\n\n${i === 3 ? "" : `${name}, so that nobody has to look after it at night.`}\n\n## Next steps\n\n${box(i, steps[i] - last, " ")}\n${box(i + 100, i % 6, "x")}`, age);
      const logs = i === 0 ? 14 : i % 5 === 4 ? 0 : 1 + (i % 4);
      for (let s = 0; s < Math.max(logs, last ? 1 : 0); s++) {
        const day = Math.floor((3 + i * 4) * (1 - (s + 1) / (Math.max(logs, 1) + 1))); // between the start of the mission and today
        const folder = `missions/${slug(i)}/sessions/${date(day)}-part-${s + 1}`;
        writeDocument(ws, `${folder}/summary.md`, { schema: 3, title: `Session: ${title(1500 + i * 20 + s)}`, date: date(day), harness: s % 3 ? "claude-code" : "codex" }, `# What was done\n\nTwo of three parts work.\n\n## Next steps\n\n${s === 0 ? box(i + 60, last, " ") : ""}`, day * DAY);
        // The ideas for improvements that the real intake finds in the logs: one or two in each, until there are enough.
        const n = Math.min(COUNTS.proposals - ideas, 1 + (s % 2));
        if (n > 0) writeDocument(ws, `${folder}/interaction-log.md`, { date: date(day) }, `\`\`\`yaml\nimprovement-candidates:\n${Array.from({ length: n }, () => `  - title: ${JSON.stringify(title(2000 + ideas++))}\n    summary: ${JSON.stringify(ideas % 9 ? "It was done by hand again, and took an hour." : `${LONG}. `.repeat(3))}\n    layer: ${pick(["core", "workspace", "pack"], ideas)}`).join("\n")}\n\`\`\``, day * DAY);
      }
    }
    lessons.runProposalsIntake(ws);

    // ---- roadmaps: the first mission has twelve checkpoints, the second one ----
    for (let r = 0; r < COUNTS.roadmaps; r++) {
      const name = r === 4 ? LONG : `${pick(PROJECTS, r)[1]} ${2026 + (r % 2)}${r > 8 ? `, part ${r - 7}` : ""}`;
      const dir = `roadmaps/${pick(PROJECTS, r)[0].toLowerCase()}-${r + 1}`;
      writeDocument(ws, `${dir}/README.md`, { type: "roadmap", title: name, status: r > 14 ? "complete" : "active" }, `# ${name}`, r * 3 * DAY);
      const total = r === 0 ? 12 : r === 1 ? 1 : r === 2 ? 0 : 5 + ((r * 13) % 70);
      const streams = r < 3 ? 1 : 1 + (r % 5);
      for (let s = 0; s < streams; s++) {
        const own = Array.from({ length: total }, (_, k) => k).filter((k) => k % streams === s);
        const status = (k) => (r > 14 || k < total * 0.4 ? "done" : k < total * 0.5 ? "doing" : k < total * 0.55 ? "waiting" : "todo");
        const items = own.map((k) => `      - { step: "1.${k + 1}", title: ${JSON.stringify(title(3000 + r * 80 + k))}, status: ${status(k)} }\n`).join("");
        put(`content/${dir}/streams/s${s + 1}.yaml`, `stream: s${s + 1}\ntitle: Stream ${s + 1}\n${r < 2 ? `mission: missions/${slug(r)}\n` : ""}phases:\n  - id: "1"\n    title: Work\n    items:${items ? `\n${items}` : " []\n"}`);
      }
    }

    // ---- notes, lessons and what else the Library holds ----
    for (let i = 0; i < COUNTS.notes; i++) writeNote(ws, `note-${i + 1}`, title(4000 + i), { hours: 2 + i * i * 1.7, source: pick(["capture", undefined, "widget", "session 41 in atlas-studio"], i), text: i % 3 ? "" : "Somebody asked for it in the call on Monday." });
    for (let i = 0; i < COUNTS.lessons; i++) {
      put(`content/vault/lessons/lesson-${i + 1}/README.md`, `---\ntype: lesson\nid: lesson-${i + 1}\ntitle: ${JSON.stringify(title(5000 + i))}\nsummary: ${JSON.stringify(`${pick(DO, i)} it first. ${i % 7 ? "" : LONG}`.trim())}\ncategory: action\nstatus: ${i % 11 === 10 ? "retired" : "active"}\nseverity: ${pick(["low", "medium", "high"], i)}\ntriggers:\n  tools: ["^Bash$"]\n  input: ["word-${i}"]\ncreated: 2026-0${1 + (i % 9)}-01\nlast_verified: ${date(i * 9)}\n---\n\nWhat happened, and what to do instead.\n`);
    }
    lessons.createBaseline(ws, (id) => fs.readFileSync(path.join(ws, "content/vault/lessons", id, "README.md"), "utf8"));
    for (let i = 0; i < 140; i++) writeDocument(ws, `vault/learnings/learning-${i + 1}/README.md`, { title: title(6000 + i), date: date(i * 4), tags: [pick(["ledger", "webhooks", "auth", "search"], i)] }, `# What we know\n\nText.`, i * 4 * DAY);
    for (let i = 0; i < 26; i++) writeDocument(ws, `vault/decisions/decision-${i + 1}/README.md`, { title: title(7000 + i), date: date(i * 11) }, "# Why\n\nIt is so.", i * 11 * DAY);
    for (let i = 0; i < 75; i++) writeDocument(ws, `ops-runs/content-health/${date(i).slice(0, 7)}/${date(i)}-content-health.md`, { title: `Content health of ${date(i)}`, date: date(i), reviewed: i > 20 }, "The check found nothing.", i * DAY);

    return writeSessions(homes, now);
  });
}

/** Two hundred conversations of two tools, most of them of the last weeks. */
function writeSessions(homes, now) {
  const work = path.join(homes, "work");
  const claude = path.join(homes, "claude");
  const codex = path.join(homes, "codex");
  fs.mkdirSync(work, { recursive: true });
  const write = (file, lines, end) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    fs.utimesSync(file, end / 1000, end / 1000);
  };
  for (let i = 0; i < COUNTS.sessions; i++) {
    const from = Math.round(now - (2 + i * 2.7 + (i * i) / 40) * HOUR);
    const ts = (minutes) => new Date(from + minutes * 60_000).toISOString();
    const turns = i === 6 ? 400 : 1 + (i % 9);
    const end = from + turns * 60_000;
    if (i % 10 < 7) {
      const id = `c1a0de00-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const base = { sessionId: id, cwd: work };
      write(path.join(claude, "projects", "C--work", `${id}.jsonl`), [
        { type: "user", ...base, timestamp: ts(0), message: { role: "user", content: title(8000 + i) } },
        ...Array.from({ length: turns }, (_, t) => ({ type: "assistant", ...base, timestamp: ts(t + 1), message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: `Part ${t + 1} is done.` }], usage: { input_tokens: 900 + i, output_tokens: 200 + t } } })),
      ], end);
    } else {
      const id = `01a0aaaa-0000-7000-8000-${String(i).padStart(12, "0")}`;
      const says = (minutes, role, text) => ({ timestamp: ts(minutes), type: "response_item", payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] } });
      write(path.join(codex, "sessions", ...ts(0).slice(0, 10).split("-"), `rollout-${ts(0).slice(0, 19).replaceAll(":", "-")}-${id}.jsonl`), [
        { timestamp: ts(0), type: "session_meta", payload: { id, session_id: id, timestamp: ts(0), cwd: work, originator: "codex-tui", cli_version: "0.159.0", source: "cli" } },
        { timestamp: ts(0), type: "turn_context", payload: { turn_id: "t1", cwd: work, model: "gpt-5.6-sol" } },
        says(0, "user", title(8000 + i)), says(turns, "assistant", "Done."),
      ], end);
    }
  }
  // The third tool has no home here; without a name of its own the dashboard would read the one of this computer.
  // The jobs are made up, but a scheduler would really start them, and some of them ask Claude.
  return { DODD_SCHEDULER: "0", CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex, AGY_HOME: path.join(homes, "agy"), ANTIGRAVITY_HOME: path.join(homes, "antigravity") };
}

const digest = (text) => createHash("sha256").update(text).digest("hex");
/** One thing that goes wrong, each in a workspace that writeLabSize wrote: `await scenario(name, ws, now)`. */
const SCENARIOS = {
  /** A job fails several times in a row. */
  "job-fails": (ws, { times = 5 } = {}) => { const runs = openRuns(ws); for (let i = times; i > 0; i--) runs.run("content-health", i / 2, "failed"); runs.close(); },
  /** A roadmap says a step is being worked on, and its task is done. */
  "step-drifts": (ws) => {
    writeTask(ws, 901, { title: "Agree on the retry window", status: "done", owner: "ai", done: 1 });
    writeDocument(ws, "roadmaps/drifting/README.md", { type: "roadmap", title: "Drifting", status: "active" }, "# Drifting");
    fs.mkdirSync(path.join(ws, "content/roadmaps/drifting/streams"), { recursive: true });
    fs.writeFileSync(path.join(ws, "content/roadmaps/drifting/streams/s1.yaml"), 'stream: s1\ntitle: Stream 1\nphases:\n  - id: "1"\n    title: Work\n    items:\n      - { step: "1.1", title: Agree on the retry window, status: doing, task: T-0901 }\n');
  },
  /** Somebody changed the file after an agent proposed a new text for it. */
  "proposal-stale": (ws, _, { createProjectContextService }) => {
    const file = path.join(ws, "content/projects/atlas/README.md");
    fs.writeFileSync(path.join(ws, "project-context.yaml"), "version: 1\nsources:\n  - { id: atlas-guide, path: projects/atlas/README.md, owner: ATLAS }\n");
    const text = fs.readFileSync(file, "utf8");
    createProjectContextService({ workspaceRoot: ws }).proposeUpdate({ project: "ATLAS", sourceId: "atlas-guide", expectedDigest: digest(text), text: `${text}\nAsk before the freeze.\n`, reason: "The freeze was not in it" });
    fs.writeFileSync(file, `${text}\nSomebody else wrote this.\n`);
  },
  /** A pack has a newer release than the one that is installed. */
  "release-waits": (ws) => {
    const dir = path.join(ws, "packs", "studio-tools");
    const when = new Date().toISOString();
    const git = (...args) => execFileSync("git", ["-c", "user.name=Avery Lane", "-c", "user.email=fixture", "-c", "maintenance.auto=false", "-c", "gc.auto=0", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: dir, windowsHide: true, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "Release 1.0.0");
    git("tag", "v1.0.0");
    git("tag", "v1.1.0");
  },
  /** A task was due yesterday. */
  "task-overdue": (ws) => writeTask(ws, 902, { title: "Send the numbers to the auditor", due: -1, project: "KITE" }),
  /** The definition of a pack can't be read. */
  "pack-breaks": (ws) => fs.writeFileSync(path.join(modulesOf(ws, "studio-tools"), "studio-tools", "dodd.module.yaml"), "name: [\n"),
};
export const NAMES = Object.keys(SCENARIOS);
export async function scenario(name, ws, now, options) {
  if (!SCENARIOS[name]) throw new Error(`no scenario called "${name}". There are ${NAMES.join(", ")}`);
  if (!fs.existsSync(configFile(ws))) throw new Error(`no workspace in ${ws}`);
  const context = await import("@dodd/project-context");
  at(now, () => SCENARIOS[name](ws, options, context));
}

/** Runs `write`, which must not wait for anything, with the clock at `now`. */
function at(now, write) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  try { return write(); } finally { globalThis.Date = Real; }
}
