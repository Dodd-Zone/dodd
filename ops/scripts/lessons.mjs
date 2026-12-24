// Dodd lessons CLI: the lesson store, the queue, session logs and knowledge health.
//
// Lessons
//   validate                                exit 1 on any error
//   list
//   match --prompt "<text>" | --tool <name> --input "<text>" | (none: the session-start set)  [--cwd <dir>]
//   stats [--days 14]                       injections per lesson, from fired.jsonl
//   verify <id>                             set last_verified to today
//   export --portable --out <dir>           copy portable lessons for another workspace
// Queue (the lesson candidates that the dashboard's Review shows)
//   intake [--memory <dir>]                 what the lessons-intake job does, once
//   queue [--held|--all]                    pending candidates, and held back ones the user asks to change (--held: all the weekly budget holds back; --all: everything)
//   admit <cid>                             offer a held-back candidate now, over the weekly budget
//   accept <cid> [--id x] [--title t] [--summary s] [--category c] [--severity s] [--prompt "a,b"] [--portable]
//          [--draft-file <edits.json>]           edits as JSON (triggers.tools/input, detail, guard, ...)
//          [--use-suggestion]                    the draft edits of the candidate's suggestion
//   merge <cid> <lesson-id>
//   reject <cid>
//   suggest <cid> --action <accept|merge|reject|tool-fix|keep> [--target <lesson-id>] --note <why> [--by <who>]
//   suggest <cid> --clear
//   suggest --file <suggestions.json> [--by <who>]   [{ cid, action, target?, note, draft? }]: advice shown in Review
//   escalations                             recurring lessons and the proposed next rung
//   escalate <lesson-id> <4|5>              4: always on, 5: guard (ask)
//   pending                                 lesson changes waiting for approval (read-only)
//   approve [id] [--print]                  open the lesson changes in the dashboard's Review, where the
//                                           user approves; writes nothing (--print: only print the URL;
//                                           DODD_NO_BROWSER=1: print it too, never open a browser or
//                                           start a dashboard. Tests and agent shells set it.)
// Accept and escalate from here write the lesson file and leave the change pending: only a
// click on the dashboard approves it (docs/lessons.md, "Approving lesson changes").
// Migration (Slice 4: move old knowledge into lessons as it is touched)
//   migrate ki <KI-NNN>                     a known-issues row -> a candidate
//   migrate gotcha "<heading words>"        a gotchas section -> a candidate
//   migrate memory <file.md>                a memory file -> a candidate (accepting it moves the memory)
//   migrate coverage [--json]               which known-issues rows and gotchas no lesson covers yet
// Checks
//   logs [--all] [--file <log>]             session logs against their schema, v2 or v3 (exit 1 on errors)
//   facts [--days 30] [--json] [--session <id>]   session facts (.dodd/sessions/*/facts.jsonl): tools, skills, agents, recurring failures
//   health [--json]                         knowledge health (exit 1 when anything needs attention)
//   review [--json] [--days N] [--no-gh]    the monthly maintenance review: lessons, both queues, project
//                                           knowledge, stale content, cleanup candidates (read-only)
//   imports                                 exit 1 when the CLAUDE.md external @-imports are not approved
//   cite <content-path> [--lines a-b]       a sources: entry with a digest, ready to paste
//
// The workspace is --ws, else DODD_HOME, else the nearest one above the current folder.

import fs from "node:fs";
import path from "node:path";
import {
  CAPS,
  LESSONS_DIR,
  RUNGS,
  acceptCandidate,
  addCandidate,
  admitCandidate,
  changesAskedOf,
  heldOrder,
  alwaysSet,
  applyEscalation,
  citeEntry,
  aggregateFacts,
  escalationReport,
  listFacts,
  externalImportsUnapproved,
  findWorkspace,
  formatLessons,
  healthProblemCount,
  knowledgeHealth,
  listLogs,
  listMemoryCandidates,
  loadLessons,
  maintenanceReview,
  migrationCoverage,
  readProposals,
  renderMaintenanceReview,
  matchPrompt,
  matchTool,
  memoryDirFor,
  memoryToDraft,
  mergeCandidate,
  parseKnownIssues,
  readFireLog,
  readLog,
  readQueue,
  rejectCandidate,
  rejectionOutcomeOf,
  runIntake,
  splitFrontmatter,
  suggestCandidate,
  suggestCandidates,
  verifyLesson,
  writeFileAtomic,
  yamlLib,
} from "../../packages/lessons/src/index.mjs";
import { localDate } from "../../packages/core-lib/src/local-date.mjs";
import { publishOutcome } from "../../packages/core-lib/src/outcomes.mjs";
import { pendingApprovals, readActivationState } from "../../packages/lessons/src/activation.mjs";
import { spawnSync, wholeEnv } from "../../packages/core-lib/src/child-process.mjs";
import { fileURLToPath } from "node:url";
import { projectContextDetail, proposalIssueStates, reviewSettings, workspaceConfig } from "./lib/maintenance-inputs.mjs";

const argv = process.argv.slice(2);
const cmd = argv[0];
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (name) => argv.includes(name);
const positional = argv.slice(1).filter((a, i, all) => !a.startsWith("--") && !(i > 0 && all[i - 1].startsWith("--") && !["--all", "--json", "--portable", "--clear", "--use-suggestion", "--no-gh"].includes(all[i - 1])));
const fail = (msg, code = 1) => {
  console.error(msg);
  process.exit(code);
};

const ws = arg("--ws") ? path.resolve(arg("--ws")) : findWorkspace(process.cwd());
if (!ws) fail("No Dodd workspace found: pass --ws <folder>, set DODD_HOME, or run inside one.", 2);
const content = path.join(ws, "content");
const table = (rows) => {
  const widths = rows.reduce((w, r) => r.map((c, i) => Math.max(w[i] ?? 0, String(c).length)), []);
  for (const r of rows) console.log(r.map((c, i) => String(c).padEnd(widths[i])).join("  ").trimEnd());
};
const run = (fn) => {
  try {
    return fn();
  } catch (e) {
    fail(`error: ${e.message}`);
  }
};

/** After a CLI write: say the change waits for a dashboard click, when it does. */
function pendingNote(id) {
  if (readActivationState(ws).status !== "ok") return;
  if (pendingApprovals(ws).some((p) => p.id === id)) console.log(`${id}: waiting for approval on the dashboard (Review); until then ${"the last approved version is used, or nothing for a new lesson"}. lessons.mjs approve --print gives the link.`);
}

const commands = {
  validate() {
    const { lessons, problems } = loadLessons(ws, { useCache: false });
    const errors = problems.filter((p) => p.errors.length);
    for (const p of problems) {
      for (const e of p.errors) console.log(`ERROR  ${p.id}: ${e}`);
      for (const w of p.warnings) console.log(`warn   ${p.id}: ${w}`);
    }
    const ids = new Set(lessons.map((l) => l.id));
    const dangling = lessons.filter((l) => l.status === "superseded" && !ids.has(l.superseded_by));
    for (const l of dangling) console.log(`ERROR  ${l.id}: superseded_by "${l.superseded_by}" is not a lesson`);
    console.log(`${lessons.length} lesson(s) usable, ${errors.length} with errors, ${problems.length - errors.length} with warnings only (${ws})`);
    process.exit(errors.length || dangling.length ? 1 : 0);
  },

  list() {
    const { lessons } = loadLessons(ws, { useCache: false });
    table(lessons.map((l) => [l.id, l.status, l.category, l.severity, l.always ? "always" : "", l.guard ? `guard:${l.guard}` : "", l.portable ? "portable" : "", l.last_verified]));
    console.log(`${lessons.length} lesson(s)`);
  },

  match() {
    const { lessons } = loadLessons(ws);
    const cwd = arg("--cwd") ?? ws;
    let hits;
    let cap = CAPS["session-start"];
    if (arg("--prompt") !== undefined) {
      hits = matchPrompt(lessons, arg("--prompt"), cwd);
      cap = CAPS.prompt;
    } else if (arg("--tool")) {
      hits = matchTool(lessons, arg("--tool"), { command: arg("--input") ?? "" }, cwd);
      cap = CAPS.tool;
      for (const g of hits.filter((l) => l.guard)) console.log(`(guard: ${g.guard}) ${g.id}`);
      hits = hits.filter((l) => !l.guard);
    } else hits = alwaysSet(lessons, cwd);
    console.log(formatLessons(hits, cap).text || "(nothing would be injected)");
  },

  stats() {
    const days = Number(arg("--days") ?? 14);
    const { lessons } = loadLessons(ws);
    const counts = new Map();
    const sessions = new Set();
    for (const e of readFireLog(ws, { sinceMs: Date.now() - days * 86_400_000 })) {
      const k = `${e.lesson}\t${e.event}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      if (e.session) sessions.add(e.session);
    }
    const rows = [...counts].sort((a, b) => b[1] - a[1]);
    for (const [k, n] of rows) console.log(`${String(n).padStart(4)}  ${k.replace("\t", "  ")}`);
    const fired = new Set([...counts.keys()].map((k) => k.split("\t")[0]));
    const never = lessons.filter((l) => l.status === "active" && !fired.has(l.id));
    console.log(`${rows.reduce((s, [, n]) => s + n, 0)} injection(s) in ${sessions.size} session(s) over ${days} day(s); never fired: ${never.map((l) => l.id).join(", ") || "none"}`);
  },

  verify() {
    const id = positional[0] ?? fail("usage: lessons.mjs verify <id>", 2);
    run(() => verifyLesson(ws, id));
    console.log(`${id}: last_verified set to today`);
  },

  export() {
    // Portable lessons only: active, portable: true, no errors. Their sources point at
    // this workspace's sessions, which the other workspace does not have, so they are
    // replaced by a note; recurrences start empty there. The body is copied as is:
    // run the leak scan over the output before it leaves the machine.
    const out = arg("--out");
    if (!flag("--portable") || !out) fail("usage: lessons.mjs export --portable --out <dir>", 2);
    const yaml = yamlLib();
    const { lessons } = loadLessons(ws, { useCache: false });
    const picked = lessons.filter((l) => l.status === "active" && l.portable);
    for (const l of picked) {
      const parts = splitFrontmatter(fs.readFileSync(path.join(ws, LESSONS_DIR, l.id, "README.md"), "utf8"));
      const fm = yaml.parse(parts.yaml);
      fm.sources = [`exported ${localDate()} from another Dodd workspace; its sources stay there`];
      fm.recurrences = [];
      writeFileAtomic(path.join(path.resolve(out), l.id, "README.md"), `---\n${yaml.stringify(fm, { lineWidth: 0 })}---\n${parts.body.startsWith("\n") ? "" : "\n"}${parts.body}`);
    }
    console.log(`${picked.length} portable lesson(s) written to ${path.resolve(out)}: ${picked.map((l) => l.id).join(", ")}`);
  },

  intake() {
    const memDir = arg("--memory") ?? memoryDirFor(ws);
    const c = runIntake(ws, { memDir });
    console.log(`read ${c.logsRead} log(s)/report(s): ${c.candidates} new candidate(s), ${c.recurrences} recurrence(s), ${c.memories} memory candidate(s)${c.facts ? ` (${c.facts} of the candidates from session facts)` : ""}${c.unknownLessons ? `, ${c.unknownLessons} recurrence(s) of unknown lessons skipped` : ""}`);
    for (const e of c.errors) console.error(`${e.path}: ${e.error}`);
    if (c.errors.length) process.exitCode = 1;
  },

  queue() {
    const q = readQueue(ws);
    const askedOf = (i) => (["pending", "deferred"].includes(i.status) ? changesAskedOf("candidate", i) : null);
    // A held back one with a note of the user is listed too: whoever reads the queue answers the notes.
    const items = flag("--held") ? heldOrder(q.items) : q.items.filter((i) => flag("--all") || i.status === "pending" || askedOf(i));
    for (const i of items) {
      console.log(`${i.status.padEnd(8)} ${i.cid}`);
      console.log(`         ${i.draft.title}: ${i.draft.summary}`);
      // The full path, so the source can be opened (a memory file lives outside the workspace).
      const where = i.source.memFile ?? (i.source.kind === "memory" ? i.source.path : path.join(content, i.source.path));
      console.log(`         from ${where}${i.lesson ? ` -> ${i.lesson}` : ""}`);
      if (i.suggestion) console.log(`         suggested: ${i.suggestion.action}${i.suggestion.target ? ` -> ${i.suggestion.target}` : ""}: ${i.suggestion.note}`);
      const asked = askedOf(i);
      if (asked) console.log(`         the user asks for changes (${asked.at.slice(0, 10)}): ${asked.note.replace(/\s+/g, " ")}`);
    }
    console.log(`${q.items.filter((i) => i.status === "pending").length} pending, ${heldOrder(q.items).length} held back, ${q.items.length} in all`);
  },

  admit() {
    const cid = positional[0] ?? fail("usage: lessons.mjs admit <cid>   (a held-back candidate; see queue --held)", 2);
    run(() => admitCandidate(ws, cid));
    console.log(`offered ${cid}: it is pending now, over the weekly budget, and counts in the window`);
  },

  accept() {
    const cid = positional[0] ?? fail("usage: lessons.mjs accept <cid> [--id x] [--title t] [--summary s] [--category c] [--severity s] [--prompt 'a,b'] [--portable] [--draft-file f.json] [--use-suggestion]", 2);
    let edits = {};
    if (flag("--use-suggestion")) {
      const item = readQueue(ws).items.find((i) => i.cid === cid);
      if (!item?.suggestion?.draft) fail(`error: ${cid} has no suggestion with draft edits`);
      edits = { ...item.suggestion.draft };
    }
    if (arg("--draft-file")) edits = { ...edits, ...run(() => JSON.parse(fs.readFileSync(path.resolve(arg("--draft-file")), "utf8"))) };
    for (const k of ["id", "title", "summary", "category", "severity"]) if (arg(`--${k}`)) edits[k] = arg(`--${k}`);
    if (arg("--prompt")) edits.triggers = { ...(edits.triggers ?? {}), prompt: arg("--prompt").split(",").map((s) => s.trim()).filter(Boolean) };
    if (flag("--portable")) edits.portable = true;
    const r = run(() => acceptCandidate(ws, cid, edits));
    console.log(`accepted: content/vault/lessons/${r.lesson}/README.md${r.memoryError ? ` (memory not moved: ${r.memoryError})` : ""}`);
    pendingNote(r.lesson);
  },

  suggest() {
    const usage = "usage: lessons.mjs suggest <cid> --action <accept|merge|reject|tool-fix|keep> [--target <lesson-id>] --note <why> [--by <who>] | suggest <cid> --clear | suggest --file <f.json> [--by <who>]";
    if (arg("--file")) {
      const entries = run(() => JSON.parse(fs.readFileSync(path.resolve(arg("--file")), "utf8")));
      const r = suggestCandidates(ws, entries, { by: arg("--by") });
      console.log(`${r.applied} suggestion(s) recorded${r.errors.length ? `, ${r.errors.length} refused:` : "."}`);
      for (const e of r.errors) console.log(`  ${e.cid}: ${e.error}`);
      if (r.errors.length) process.exitCode = 1;
      return;
    }
    const cid = positional[0] ?? fail(usage, 2);
    if (flag("--clear")) {
      run(() => suggestCandidate(ws, cid, null));
      return console.log(`suggestion cleared for ${cid}`);
    }
    const r = run(() => suggestCandidate(ws, cid, { action: arg("--action"), target: arg("--target"), note: arg("--note") ?? "", by: arg("--by") }));
    console.log(`suggested ${r.suggestion.action}${r.suggestion.target ? ` -> ${r.suggestion.target}` : ""} for ${cid}`);
  },

  merge() {
    const [cid, into] = positional;
    if (!cid || !into) fail("usage: lessons.mjs merge <cid> <lesson-id>", 2);
    const r = run(() => mergeCandidate(ws, cid, into));
    console.log(`merged into ${r.lesson}${r.memoryError ? ` (memory not moved: ${r.memoryError})` : ""}`);
  },

  reject() {
    const cid = positional[0] ?? fail("usage: lessons.mjs reject <cid>", 2);
    run(() => rejectCandidate(ws, cid));
    // The private rejection is saved; a repeat of this command publishes the tracked outcome if the first try could not.
    let note = "";
    try {
      const outcome = rejectionOutcomeOf(ws, cid);
      const r = outcome ? publishOutcome(ws, outcome) : null;
      if (r && r.status !== "same") note = `\noutcome ${r.status}: ${r.path}`;
    } catch (e) {
      note = `\noutcome failed: ${String(e?.message ?? e).split("\n")[0]}`;
    }
    console.log(`rejected ${cid}${note}`);
  },

  escalations() {
    const rows = escalationReport(ws);
    if (!rows.length) return console.log("no lesson has recurred since its last escalation");
    for (const r of rows) {
      console.log(`${r.lesson}: rung ${r.rung} (${RUNGS[r.rung]}); ${r.recurrences} recurrence(s), ${r.afterFire} after injection, last ${r.last ?? "?"}`);
      if (r.proposal) console.log(`   -> rung ${r.proposal.next} (${RUNGS[r.proposal.next]}): ${r.proposal.reason}${r.proposal.auto ? `  [apply: lessons.mjs escalate ${r.lesson} ${r.proposal.next}]` : ""}`);
    }
  },

  escalate() {
    const [id, rung] = positional;
    if (!id || !rung) fail("usage: lessons.mjs escalate <lesson-id> <4|5>", 2);
    const r = run(() => applyEscalation(ws, id, Number(rung)));
    console.log(`${r.lesson}: now rung ${r.rung} (${RUNGS[r.rung]}) in the file`);
    pendingNote(r.lesson);
  },

  pending() {
    const state = readActivationState(ws);
    if (state.status === "none") return console.log("lessons are paused on this machine: no lesson is injected until the user approves the current set once on the dashboard (Review, \"Approve current set\"); lessons.mjs approve --print gives the link");
    if (state.status === "corrupt") fail(`the lesson approval state is damaged (${state.error}): no lesson is injected; keep .dodd/lessons/activations.json for review`);
    const rows = pendingApprovals(ws);
    for (const p of rows) console.log(`${p.id}  ${p.kind}${p.changed.length ? `  (${p.changed.join(", ")})` : ""}${p.errors.length ? "  [does not validate]" : ""}`);
    console.log(`${rows.length} lesson change(s) waiting for approval${rows.length ? ": lessons.mjs approve opens the page" : ""}`);
  },

  approve() {
    // Approval is a person's click in the browser: this command only opens the page.
    const id = positional[0];
    if (id !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(id)) fail("usage: lessons.mjs approve [lesson-id] [--print]   (opens lesson approval under Review in the browser; --print or DODD_NO_BROWSER=1 only prints it)", 2);
    // Lesson approval is under Review (v0.53, Q84); ?lesson= selects the named change.
    const page = id ? `/review/lessons?lesson=${id}` : "/review/lessons";
    const rows = readActivationState(ws).status === "ok" ? pendingApprovals(ws) : [];
    if (id && !rows.some((p) => p.id === id)) console.log(`${id} has no change waiting for approval`);
    if (flag("--print")) return console.log(page);
    const dodd = path.join(path.dirname(fileURLToPath(import.meta.url)), "dodd.mjs");
    const r = spawnSync(process.execPath, [dodd, "open", "--ws", ws, "--path", page], { env: wholeEnv(), stdio: "inherit" });
    process.exitCode = r.status ?? 1;
  },

  migrate() {
    const [kind, ...rest] = positional;
    const what = rest.join(" ");
    if (kind === "coverage") {
      // Which rows and sections no lesson covers yet: the known-issues and
      // gotchas READMEs can be generated from lessons only when that is none.
      const read = (...p) => {
        const f = path.join(content, "vault", "learnings", ...p);
        return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
      };
      const cov = migrationCoverage({ knownIssues: read("known-issues", "README.md"), gotchas: read("mcp-integration-gotchas", "README.md"), lessons: loadLessons(ws).lessons });
      if (argv.includes("--json")) return console.log(JSON.stringify(cov, null, 2));
      for (const [name, part, how] of [["known-issues", cov.knownIssues, "migrate ki <KI-NNN>"], ["gotchas", cov.gotchas, 'migrate gotcha "<heading words>"']]) {
        const pct = part.total ? Math.round((part.covered.length / part.total) * 100) : 100;
        console.log(`${name}: ${part.covered.length} of ${part.total} covered by a lesson (${pct}%)`);
        if (part.uncovered.length) console.log(`  not yet (${how}): ${part.uncovered.slice(0, 12).join(" | ")}${part.uncovered.length > 12 ? ` | and ${part.uncovered.length - 12} more` : ""}`);
      }
      console.log(cov.readyToGenerate ? "Every row has a lesson: the two READMEs can now be generated from lessons." : "Not ready to generate the READMEs from lessons: a generated file would drop the rows above.");
      return;
    }
    if (!kind || !what) fail('usage: lessons.mjs migrate ki <KI-NNN> | gotcha "<heading words>" | memory <file.md> | coverage [--json]', 2);
    const cut = (s, n = 240) => {
      const t = String(s).replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
      return t.length > n ? `${t.slice(0, n - 3)}...` : t;
    };
    let item;
    if (kind === "ki") {
      const file = path.join(content, "vault", "learnings", "known-issues", "README.md");
      const row = parseKnownIssues(fs.readFileSync(file, "utf8")).find((r) => r.id.toUpperCase() === what.toUpperCase());
      if (!row) fail(`no ${what} in known-issues`);
      const severity = ["high", "medium", "low"].includes(row.severity) ? row.severity : "medium";
      item = run(() =>
        addCandidate(ws, {
          source: { kind: "migration", path: `vault/learnings/known-issues/README.md (${row.id})` },
          draft: { title: cut(row.title, 120), summary: cut(row.workaround ? `${row.title}: ${row.workaround}` : row.description), category: "topic", severity, detail: `${row.description}\n\n**Workaround:** ${row.workaround}` },
          why: `Migrated from ${row.id} (${row.status}, last seen ${row.lastSeen}).`,
        }),
      );
    } else if (kind === "gotcha") {
      const file = path.join(content, "vault", "learnings", "mcp-integration-gotchas", "README.md");
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      const start = lines.findIndex((l) => /^###\s/.test(l) && l.toLowerCase().includes(what.toLowerCase()));
      if (start < 0) fail(`no gotcha heading matching "${what}"`);
      let end = lines.slice(start + 1).findIndex((l) => /^#{2,3}\s/.test(l));
      end = end < 0 ? lines.length : start + 1 + end;
      const heading = lines[start].replace(/^###\s+/, "").trim();
      const section = lines.slice(start + 1, end).join("\n").trim();
      const workaround = /\*\*Workaround:?\*\*:?\s*(.+)/i.exec(section)?.[1] ?? section.split("\n").find((l) => l.trim()) ?? heading;
      item = run(() =>
        addCandidate(ws, {
          source: { kind: "migration", path: `vault/learnings/mcp-integration-gotchas/README.md (${heading})` },
          draft: { title: cut(heading, 120), summary: cut(workaround), category: "action", severity: "medium", detail: section },
          why: "Migrated from the gotchas registry.",
        }),
      );
    } else if (kind === "memory") {
      const memDir = arg("--memory") ?? memoryDirFor(ws);
      const m = listMemoryCandidates(memDir).find((x) => path.basename(x.file) === what || path.basename(x.file) === `${what}.md`);
      if (!m) fail(`no feedback/reference memory "${what}" in ${memDir} (or it was moved already)`);
      item = run(() => addCandidate(ws, { source: { kind: "memory", path: `memory: ${path.basename(m.file)}`, memFile: m.file }, draft: memoryToDraft(m), why: "" }));
    } else fail(`unknown migrate kind "${kind}" (ki, gotcha, memory)`, 2);
    if (item.status === "deferred") console.log(`queued ${item.cid}: "${item.draft.title}". The weekly budget is used up, so it is held back (Review, Held back). Offer it now with: lessons.mjs admit ${item.cid}`);
    else console.log(`queued ${item.cid}: "${item.draft.title}". Decide it in the dashboard's Review, or: lessons.mjs accept ${item.cid} (with --summary or --prompt for other texts)`);
  },

  // Session facts (packages/lessons/src/facts.mjs): what sessions did, from the hooks'
  // mechanical extraction. dodd:improve reads this instead of raw transcripts.
  facts() {
    const days = Number(arg("--days") ?? 30);
    const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
    let list = listFacts(ws, { sinceIso });
    if (arg("--session")) list = list.filter((s) => s.session.startsWith(arg("--session")));
    const agg = aggregateFacts(list);
    if (flag("--json")) {
      console.log(JSON.stringify({ days, ...agg }, null, 2));
      return;
    }
    const top = (o, n = 10) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
    console.log(`${agg.sessions} session(s) with facts in the last ${days} days; ${agg.compactions} compaction(s), ${agg.retries} repeated call(s)`);
    console.log(`skills: ${top(agg.skills)}`);
    console.log(`agents: ${top(agg.agents)}`);
    console.log(`tools: ${top(agg.tools)}`);
    console.log(`lessons fired: ${top(agg.lessons)}`);
    for (const [label, rows] of [["failures", agg.errors], ["denied", agg.denied]]) {
      console.log(`${label} (most sessions first):`);
      if (!rows.length) console.log("  none");
      for (const x of rows.slice(0, 15)) console.log(`  ${String(x.sessions).padStart(3)} session(s), ${String(x.n).padStart(3)}x  ${x.tool}: ${x.sig}`);
    }
  },

  logs() {
    const ids = new Set(loadLessons(ws).lessons.map((l) => l.id));
    if (arg("--file")) {
      const file = path.resolve(arg("--file"));
      const r = run(() => readLog(file, ids));
      for (const e of r.errors) console.log(`ERROR  ${e}`);
      for (const w of r.warnings) console.log(`warn   ${w}`);
      // A lean log is a summary.md with schema: 3; a full log is an interaction-log.md with schema: 2.
      const held = r.schema >= 2;
      console.log(held ? (r.errors.length ? `${r.errors.length} error(s)` : `ok: valid schema v${r.schema} log`) : "not a schema v2 or v3 log (a summary.md takes schema: 3, an interaction-log.md schema: 2)");
      process.exit(held && !r.errors.length ? 0 : 1);
    }
    let v1 = 0;
    let v3 = 0;
    let bad = 0;
    for (const log of listLogs(ws)) {
      const r = readLog(log.file, ids);
      if (r.schema === 1) {
        v1++;
        if (flag("--all")) for (const w of r.warnings) console.log(`v1     ${log.rel}: ${w}`);
        continue;
      }
      if (r.schema === 3) v3++;
      for (const e of r.errors) console.log(`ERROR  ${log.rel}: ${e}`);
      for (const w of r.warnings) console.log(`warn   ${log.rel}: ${w}`);
      if (r.errors.length) bad++;
    }
    const total = listLogs(ws).length;
    console.log(`${total} log(s): ${v3} lean summaries on schema v3, ${total - v1 - v3} interaction logs on schema v2 (${bad} with errors in all), ${v1} older (not held to a schema)`);
    process.exit(bad ? 1 : 0);
  },

  review() {
    const cfg = workspaceConfig(ws);
    const settings = reviewSettings(cfg);
    const pc = projectContextDetail(ws);
    const issueStates = flag("--no-gh") ? {} : proposalIssueStates(readProposals(ws).items, cfg);
    const r = maintenanceReview(ws, { days: arg("--days") ? Number(arg("--days")) : settings.days, staleMarkers: settings.staleMarkers, projectDetail: pc.detail, issueStates });
    if (pc.error) r.projects.error = pc.error;
    console.log(flag("--json") ? JSON.stringify(r, null, 1) : renderMaintenanceReview(r));
  },

  health() {
    const r = knowledgeHealth(ws);
    if (flag("--json")) {
      console.log(JSON.stringify(r, null, 1));
      process.exit(healthProblemCount(r) ? 1 : 0);
    }
    const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
    const sec = (title, rows) => {
      console.log(`\n${title} (${rows.length})`);
      for (const x of rows.slice(0, 25)) console.log(`  ${x}`);
      if (rows.length > 25) console.log(`  ... ${rows.length - 25} more`);
    };
    sec("Lesson errors", r.lessons.problems.filter((p) => p.errors.length).map((p) => `${p.id}: ${p.errors.join("; ")}`));
    sec(`Lessons not verified for ${r.staleDays} days`, r.lessons.stale.map((s) => `${s.id}: last verified ${s.last_verified} (${s.days} days)`));
    sec("Lesson sources that do not resolve", r.lessons.deadSources.map((s) => `${s.id}: ${s.detail ?? s.source}`));
    sec("Superseded lessons pointing nowhere", r.lessons.dangling.map((d) => `${d.id} -> ${d.superseded_by}`));
    sec("Duplicate lesson titles", r.lessons.duplicates.map((d) => d.join(", ")));
    sec(`Known issues open but not seen for ${r.staleDays} days`, r.knownIssues.staleOpen.map((k) => `${k.id} ${k.title} (last seen ${k.lastSeen}, ${k.days} days)`));
    sec("Session logs failing schema v2", r.logs.invalidV2.map((l) => `${l.rel}: ${l.errors[0]}${l.errors.length > 1 ? ` (+${l.errors.length - 1})` : ""}`));
    sec("Vault sources that do not resolve", r.vaultSources.map((s) => `${s.item}: ${s.detail ?? s.source}`));
    const ins = r.instructions;
    console.log("\nInstructions loaded into every session");
    for (const f of ins.files) console.log(`  ${"  ".repeat(f.depth)}${f.missing ? "MISSING " : ""}${f.file} (${kb(f.bytes)})`);
    console.log(`  external imports: ${ins.importsUnapproved ? "NOT approved" : "ok"}`);
    if (ins.memoryIndex) console.log(`  MEMORY.md: ${ins.memoryIndex.lines} lines, ${kb(ins.memoryIndex.bytes)}${ins.memoryIndex.overLimit ? "  OVER the 200-line / 25 KB load limit" : ""} (${ins.memoryIndex.file})`);
    console.log(`  always loaded: about ${kb(ins.alwaysLoadedBytes)} (~${Math.round(ins.alwaysLoadedBytes / 4 / 1000)}K tokens)`);
    console.log(`\nlogs: ${r.logs.v2} on schema v2, ${r.logs.v1} older; ${r.lessons.count} lesson(s)`);
    const n = healthProblemCount(r);
    console.log(n ? `${n} thing(s) need attention` : "nothing needs attention");
    process.exit(n ? 1 : 0);
  },

  imports() {
    // The same check the session-start hook warns with.
    if (externalImportsUnapproved(ws)) {
      fail("NOT approved: the workspace CLAUDE.md imports files from outside it, and Claude Code has not been allowed to load them. Start `claude` interactively in the workspace, accept the prompt, and check with /memory.");
    }
    console.log("ok: no external imports, or they are approved");
  },

  cite() {
    const rel = positional[0] ?? fail("usage: lessons.mjs cite <content-path> [--lines a-b]", 2);
    const e = run(() => citeEntry(content, rel, arg("--lines") ?? null));
    console.log(yamlLib().stringify([e]).trimEnd());
  },
};

if (!commands[cmd]) fail("usage: lessons.mjs <validate|list|match|stats|verify|export|intake|queue|admit|accept|merge|reject|suggest|escalations|escalate|pending|approve|migrate|facts|logs|health|review|imports|cite> [--ws <workspace>] (see the header of this file)", 2);
commands[cmd]();
