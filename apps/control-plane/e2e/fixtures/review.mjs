// A made-up workspace in which something of every kind waits on the Review page, for scripts/review-page.selftest.ts and
// e2e/specs/38-review-list.spec.mjs, and one in which everything is decided for 38-review-history.spec.mjs. As a program it needs tsx: node --import tsx e2e/fixtures/review.mjs <workspace>
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const HOUR = 3600_000;
export const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString();
const sha = (text) => createHash("sha256").update(text).digest("hex");
export const fileOf = (ws, rel) => path.join(ws, ...rel.split("/"));
export const put = (ws, rel, text) => {
  fs.mkdirSync(path.dirname(fileOf(ws, rel)), { recursive: true });
  fs.writeFileSync(fileOf(ws, rel), typeof text === "string" || Buffer.isBuffer(text) ? text : JSON.stringify(text, null, 1));
};
const LOG = "missions/general/sessions/2026-12-02-ports/summary.md";
const REPORT = "ops-runs/dodd-improve/2026-12/2026-12-01-dodd-improve.md";
const queueFile = { candidate: ".dodd/lessons/queue.json", idea: ".dodd/proposals/queue.json" };
/** Changes one of the two queues as an agent would. */
export function editQueue(ws, which, change) {
  const file = fileOf(ws, queueFile[which]), queue = JSON.parse(fs.readFileSync(file, "utf8"));
  change(queue.items);
  fs.writeFileSync(file, JSON.stringify(queue, null, 1));
}

/** Each of these adds one item, and returns its id in the address. */
export function addQuestion(ws, name, question, { options = ["Yes", "No"], hours = 1, by = { kind: "session", ref: "session-42" }, context, references, sessions } = {}) {
  const id = `Q-${name.padEnd(6, "0")}`;
  put(ws, `.dodd/decisions/${id}.json`, { id, question, options, allow_other: true, context, references, sessions, asked_by: by, created: ago(hours) });
  return `question:${id}`;
}
export function addCandidate(ws, cid, title, { hours = 1, ...more } = {}) {
  editQueue(ws, "candidate", (items) => items.push({ cid, status: "pending", source: { kind: "log", path: LOG, session: "2026-12-02-ports", date: "2026-12-02" }, draft: { title, summary: `${title}, always.`, category: "action", triggers: { prompt: ["port"] } }, why: "", created: ago(hours), ...more }));
  return `candidate:${cid}`;
}
export function addIdea(ws, cid, title, { hours = 1, summary = `${title}.`, ...more } = {}) {
  editQueue(ws, "idea", (items) => items.push({ cid, status: "pending", source: { kind: "report", path: REPORT, date: "2026-12-01" }, draft: { title, summary, layer: "core", evidence: [] }, mentions: [], created: ago(hours), ...more }));
  return `proposal:${cid}`;
}
export const feedbackId = (happened) => `F-${sha(happened).slice(0, 12)}`;
/** As an agent sends it; its id comes from its text. `fields`: of the stored report. */
export function addFeedback(ws, happened, { hours = 1, ...fields } = {}) {
  const id = feedbackId(happened);
  put(ws, `.dodd/feedback/${id}/report.json`, { schema: 1, id, at: ago(hours), kind: "looks-wrong", happened, expected: null, by: { who: "agent", label: "codex", session: null }, state: "waiting", keptAt: null, delivery: { state: "kept" }, page: null, record: null, details: null, image: null, task: null, ...fields });
  return `feedback:${id}`;
}
export function writeLesson(ws, id, { extra = "", body = "Quote every path.", summary = `Summary of ${id}.`, hours = 1 } = {}) {
  const rel = `content/vault/lessons/${id}/README.md`;
  put(ws, rel, `---\ntype: lesson\nid: ${id}\ntitle: Title of ${id}\nsummary: ${summary}\ncategory: action\nstatus: active\nseverity: medium\ntriggers:\n  tools: ["^Bash$"]\n  input: ["deploy"]\ncreated: 2026-10-01\nlast_verified: 2026-10-23\n${extra}---\n\n${body}\n`);
  fs.utimesSync(fileOf(ws, rel), new Date(ago(hours)), new Date(ago(hours)));
  return `lesson:${id}`;
}
export function writeSkill(ws, name, text, more = {}) {
  put(ws, `.claude/skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Use it.\n---\n\n${text}\n`);
  for (const [file, body] of Object.entries(more)) put(ws, `.claude/skills/${name}/${file}`, body);
  return `activation:skill:claude/${name}`;
}

const GUIDE = `# Guide\n\n${Array.from({ length: 12 }, (_, i) => `Rule ${i + 1} of the guide.`).join("\n")}\n`;
export const SOURCES = ["guide", "runbook", "ports", "hosts", "moved", "renamed"];

/** The workspace. `kinds: false`: without the items, but with every store, so that a test puts in what it needs. */
export async function seedReview(ws, { kinds = true } = {}) {
  put(ws, "dodd.config.yaml", "moduleRoots: [mods]\nidentity:\n  name: Avery Lane\nmodules:\n  dodd-improve:\n    config:\n      proposalsRepo: acme/orbit\n");
  put(ws, "mods/feed/dodd.module.yaml", "name: feed\ncontributes:\n  inbound:\n    - { id: feed, label: The feed, reader: rows-file, renderer: github, cache: feed.json }\n");
  put(ws, ".dodd/cache/feed.json", { fetchedAt: ago(0), rows: kinds ? [
    { source: "feed", srcLabel: "The feed", type: "deploy", key: "deploy-1", title: "Approve the ORBIT deploy", url: "https://example.org/deploy/1", age_iso: ago(20), decision: { kind: "approval", label: "Approval asked" } },
    { source: "feed", srcLabel: "The feed", type: "pr", key: "acme/orbit#17", title: "Move the preview", url: "https://github.com/acme/orbit/pull/17", age_iso: ago(18), decision: { kind: "approval", label: "Review requested" } },
    { source: "feed", srcLabel: "The feed", type: "mail", key: "mail-1", title: "Just mail", age_iso: ago(19) },
  ] : [] });
  put(ws, "content/tasks/settings.yaml", "projects:\n  - { key: ORBIT, name: Orbit app }\n  - { key: ATLAS, name: Atlas reporting }\n");
  put(ws, "content/tasks/T-0001-port.md", "---\nid: T-0001\ntitle: Choose the preview port\nstatus: doing\nowner: me\nproject: ORBIT\ncreated: 2026-10-01T09:00:00.000Z\n---\n");
  put(ws, `content/${LOG}`, "---\nsession_id: 11111111-2222-4333-8444-555555555555\nharness: claude-code\nstatus: completed\n---\n\n# The ports session\n");
  put(ws, queueFile.candidate, { version: 1, seen: {}, recurrences: {}, escalations: {}, memoryBaseline: null, items: [] });
  put(ws, queueFile.idea, { version: 1, seen: {}, backfilled: null, items: [] });

  for (const id of ["quote-paths", "read-first"]) writeLesson(ws, id);
  const lessons = await import("@dodd/lessons");
  lessons.createBaseline(ws, (id) => fs.readFileSync(fileOf(ws, `content/vault/lessons/${id}/README.md`), "utf8"));

  put(ws, "project-context.yaml", { version: 1, sources: SOURCES.map((id) => ({ id, path: `projects/orbit/${id}.md`, owner: "ORBIT" })), projects: {}, discover: { frontmatter: false } });
  for (const id of SOURCES) put(ws, `content/projects/orbit/${id}.md`, GUIDE);

  for (const name of ["release", "notes"]) writeSkill(ws, name, "First.");
  const activation = await import("@dodd/activation");
  activation.approveCurrentGroups(ws, { expected: Object.fromEntries(activation.currentSetPreview(ws).approve.map((g) => [g.group, g.digest])) });
  if (!kinds) return;

  addQuestion(ws, "port", "Which port does the ORBIT preview use?", {
    options: ["Port 4100", "Port 4200"], hours: 50, by: { kind: "task", ref: "T-0001" },
    context: "The mail sandbox took port 4100 on 3 of the last 10 starts. The preview then stopped without a message.\n\nPort 4200 is free on every machine, but two bookmarks and the guide still name 4100.",
    references: ["projects/orbit/ports.md", "exports/port-use-2026-12-20.csv"], sessions: ["11111111-2222-4333-8444-555555555555", "session-42"],
  });
  addCandidate(ws, "c-port", "Check the port first", { hours: 40 });
  addCandidate(ws, "c-quote", "Quote each path", { hours: 38, draft: { title: "Quote each path", summary: "Quote each path again.", id: "quote-paths", category: "action", triggers: { prompt: ["path"] } } });
  addCandidate(ws, "c-held", "Read the log twice", { hours: 37, status: "deferred" });
  writeLesson(ws, "read-first", { extra: "always: true\n", hours: 36 });
  writeLesson(ws, "name-the-port", { hours: 35 });
  addIdea(ws, "p-cache", "Cache the brief", { hours: 30, suggestion: { action: "merge", target: "p-ports", note: "Both are about the start." } });
  addIdea(ws, "p-ports", "Name the ports", { hours: 29 });
  addIdea(ws, "p-mail", "Ask before a deploy", { hours: 28, summary: `Ask ${["someone", "corp-mail.net"].join("@")} first.` });

  addFeedback(ws, "The Save button is cut off\nIt happens on **every** wide screen.", {
    hours: 25, expected: "All of it can be seen.", page: "Tasks", record: "/tasks?task=T-0001", details: "TypeError: made up\n    at save (tasks.js:7)", by: { who: "agent", label: "claude", session: "claude:11111111-2222-4333-8444-555555555555" },
  });

  const context = (await import("@dodd/project-context")).createProjectContextService({ workspaceRoot: ws });
  const update = (sourceId, text, reason) => context.proposeUpdate({ project: "ORBIT", sourceId, expectedDigest: sha(GUIDE), text, reason });
  update("guide", GUIDE.replace("Rule 3 of the guide.", "Rule 3 of the guide, with the new port."), "Record the new port");
  for (const [id, why] of [["moved", "Record the old host"], ["renamed", "Record the old name"]]) {
    update(id, `${GUIDE}\nOne more.\n`, why);
    put(ws, `content/projects/orbit/${id}.md`, "# Guide\n\nChanged elsewhere.\n");
  }
  context.proposeRelatedUpdate({ project: "ORBIT", reason: "Name the hosts in both notes", files: ["runbook", "hosts"].map((sourceId) => ({ sourceId, expectedDigest: sha(GUIDE), text: GUIDE.replace("Rule 5", "Rule five") })) });

  writeSkill(ws, "release", "Second.", { "steps.md": "One.\nTwo.\n" });
  // A letter in an old encoding: bytes, but no text that could be shown.
  writeSkill(ws, "notes", "Second.", { "old.md": Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x0a]) });
  activation.observeCheck(ws, { key: "check:ATLAS/main", commands: [{ label: "verify", command: "pnpm test" }] });
  put(ws, "content/roadmaps/orbit-launch/roadmap.json", { title: "Orbit launch", project: "ORBIT", owner_actions: [{ title: "Sign the store agreement", why: "The launch waits for it" }] });
}

/** More updates that can only be declined: the file of each has changed since. */
export async function addLeftovers(ws, sources = ["ports", "hosts", "runbook"]) {
  const context = (await import("@dodd/project-context")).createProjectContextService({ workspaceRoot: ws });
  for (const id of sources) {
    const file = fileOf(ws, `content/projects/orbit/${id}.md`), was = fs.readFileSync(file, "utf8");
    context.proposeUpdate({ project: "ORBIT", sourceId: id, expectedDigest: sha(was), text: `${was}\nMore.\n`, reason: `Leftover of ${id}` });
    fs.writeFileSync(file, `${was}\nChanged elsewhere.\n`);
  }
}

/** Everything decided: one of each kind and way, and `older` questions before them. */
export async function addDecided(ws, { older = 60 } = {}) {
  const answered = (name, question, hours, more) => put(ws, `.dodd/decisions/Q-${name}.json`, { id: `Q-${name}`, question, options: ["Before", "After"], allow_other: true, asked_by: { kind: "session", ref: "session-42" }, created: ago(hours + 5), ...more });
  answered("rate01", "Ship the ORBIT rate table before or after the freeze?", 3, { asked_by: { kind: "task", ref: "T-0001" }, task_id: "T-0001", context: "The freeze begins on **Friday**.", answer: { choice: "After", note: "Only once the preview is green.\nTell the team.", at: ago(3) } });
  answered("pause1", "Pause the ATLAS sync over the holidays?", 120, { withdrawn: { at: ago(120), reason: "The sync was stopped" } });
  for (let i = 1; i <= older; i++) answered(`old${String(i).padStart(3, "0")}`, `Older question ${i}?`, 900 + i, { answer: { choice: "Before", at: ago(900 + i) } });
  const why = `It repeats what the guide says. ${"The guide has it in its third rule, with an example. ".repeat(12)}End of the reason.`;
  addCandidate(ws, "c-rerun", "Always rerun the full suite after a rebase", { hours: 60, status: "rejected", decidedAt: ago(50), decidedBy: "me", decisionNote: why });
  addCandidate(ws, "c-merged", "Quote the path twice", { hours: 80, status: "merged", lesson: "quote-paths", decidedAt: ago(70), decidedBy: "me" });
  addIdea(ws, "p-split", "Split the checkout into two repositories", { hours: 250, status: "rejected", decided: ago(240), decidedBy: "me", outcome: { note: "Not this year." } });
  addIdea(ws, "p-flaky", "Report the flaky date parser", { hours: 150, status: "issue", decided: ago(144), decidedBy: "me", outcome: { ref: "https://github.com/acme/orbit/issues/7" } });
  addIdea(ws, "p-names", "Name the ports in the runbook", { hours: 152, status: "issue", decided: ago(146), decidedBy: "me", outcome: { ref: "https://github.com/acme/orbit/issues/9" }, suggestion: { action: "done", note: "The runbook names them since #12.", at: ago(20) } });
  addFeedback(ws, "Board columns are cut off on narrow windows\nThe last one can't be reached.", { hours: 80, state: "kept", keptAt: ago(75), expected: "All of them can be reached.", page: "Tasks", record: "/tasks?view=board", details: "width: 640" });
  const context = (await import("@dodd/project-context")).createProjectContextService({ workspaceRoot: ws });
  const propose = (sourceId, reason, line) => context.proposeUpdate({ project: "ORBIT", sourceId, expectedDigest: sha(GUIDE), text: GUIDE.replace("Rule 4 of the guide.", line), reason });
  const applied = propose("guide", "ORBIT retry policy: backoff limits", "Deliveries retry up to 6 times.");
  context.applyUpdate({ project: "ORBIT", proposalId: applied.id, reviewedDigest: applied.nextDigest, confirmed: true });
  const declined = propose("ports", "Record another port", "Port 4300.");
  context.declineUpdate({ project: "ORBIT", proposalId: declined.id, expected: declined.nextDigest, reason: "The port stays.", decidedBy: "me" });
  return applied.id;
}

const PROGRAMS = { leftovers: addLeftovers, decided: async (ws) => { await seedReview(ws, { kinds: false }); console.log(await addDecided(ws)); } };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await (Object.hasOwn(PROGRAMS, process.argv[3] ?? "") ? PROGRAMS[process.argv[3]](process.argv[2]) : seedReview(process.argv[2], { kinds: process.argv[3] !== "stores" }));
