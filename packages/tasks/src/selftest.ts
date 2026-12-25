// Self-test for @dodd/tasks against a throwaway workspace (never the real one).
//
//   pnpm --filter @dodd/tasks selftest

import fs, { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskFieldsSchema, type Task } from "./schema.ts";
import { stateDirOf } from "./activity.ts";
import { StoreBusyError, withStoreWrite } from "./write-lock.ts";
import { busyBriefInput, seedBusyWorkspace } from "./brief-fixture.ts";
import { setPresenceNote } from "@dodd/core-lib/presence";
import {
  TaskConflictError,
  TaskValidationError,
  briefOf,
  captureNote,
  captureParts,
  addComment,
  listComments,
  CommentInvalidError,
  TaskNotFoundError,
  readNote,
  updateNote,
  InboxNoteConflictError,
  InboxNoteInvalidError,
  checklistOf,
  compareTasks,
  compareFocus,
  focusStep,
  addDays,
  daysBetween,
  isCalendarDate,
  isDueToday,
  isOverdue,
  isReadyForAgent,
  listNotes,
  readNotes,
  localDate,
  openTaskStore,
  archiveNote,
  whyNotMoved,
  triageNote,
  projectChoices,
  projectResolver,
  inProject,
  projectKeyOfChoices,
  DEFAULT_SETTINGS,
  type LoadedSettings,
  labelChoices,
  linkChoices,
  loadTaskSettings,
  TaskSettingsInvalidError,
  slugsNamedBy,
  TaskSettingsConflictError,
  trashNote,
  readTrashedNotes,
  trashedNotes,
  restoreNote,
  unarchiveNote,
  isOpen,
  sessionTracking,
  sessionIdsIn,
  isTracked,
  dismissSession,
  undismissSession,
  InboxNoteNotFoundError,
  askDecision,
  answerDecision,
  answerAndDeliver,
  listDecisions,
  taskResolver,
  withdrawDecision,
  getDecision,
  readActivity,
  withActivityActor,
  buildBrief,
  activeMissions,
  BRIEF_MAX_CHARS,
  WORK_SCOPES,
  selectScope,
  workCounts,
  projectCounts,
  scopeHref,
  selectOpenQuestions,
  presenceNextActions,
  inScope,
} from "./index.ts";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail})` : ""}`);
}

const ws = mkdtempSync(join(tmpdir(), "dodd-tasks-"));
const contentDir = join(ws, "content");
const stateDir = join(ws, ".dodd");
const store = openTaskStore({ contentDir, stateDir });

try {
  // --- create ---
  const a = store.create({ title: "Fix the flaky login test", project: "web-app", labels: ["ci"], priority: "p1", due: "2026-10-20" });
  check("first task gets T-0001", a.id === "T-0001");
  check("file named by id and slug", a.path === "tasks/T-0001-fix-the-flaky-login-test.md", a.path);
  const raw = readFileSync(join(contentDir, a.path), "utf8");
  check("file has frontmatter with the fields set", raw.startsWith("---\nid: T-0001\ntitle: Fix the flaky login test\nstatus: todo\nowner: me\npriority: p1\ndue: 2026-10-20\n"), raw.slice(0, 160));
  check("unset optional fields are not written", !/estimate|jira|waiting_on|sessions/.test(raw));
  check("defaults applied", a.status === "todo" && a.owner === "me");

  let invalid: TaskValidationError | null = null;
  try {
    store.create({ title: "", due: "next week", owner: "robot" });
  } catch (e) {
    invalid = e as TaskValidationError;
  }
  check("invalid input is rejected with field messages", invalid instanceof TaskValidationError && invalid.issues.some((i) => i.field === "due") && invalid.issues.some((i) => i.field === "owner"), String(invalid?.message));
  check("unknown fields are rejected", (() => { try { store.create({ title: "x", colour: "red" }); return false; } catch (e) { return e instanceof TaskValidationError; } })());
  // V60-46: Date.parse rolled 30 February over to 2 March, so the task kept a date it then showed as another.
  for (const day of ["2027-02-29", "2027-02-30", "2027-04-31", "2026-06-31"]) {
    const rejected = (() => { try { store.create({ title: "x", due: day }); return null; } catch (e) { return e; } })();
    check(`a day the calendar lacks (${day}) is rejected with a message`, rejected instanceof TaskValidationError && rejected.issues.some((i) => i.field === "due" && /not a real date/.test(i.message)), String(rejected));
    check(`an edit to ${day} is rejected too`, (() => { try { store.update("T-0001", { scheduled: day }); return false; } catch (e) { return e instanceof TaskValidationError; } })());
  }
  check("29 February in a leap year and month ends are real dates, kept as typed", ["2028-02-29", "2000-02-29", "2027-02-28", "2027-04-30", "2027-12-31"].every((d) => isCalendarDate(d) && TaskFieldsSchema.safeParse({ title: "x", due: d }).data?.due === d));
  check("29 February outside a leap year is not (1900 is not one, 2000 is)", !isCalendarDate("2027-02-29") && !isCalendarDate("1900-02-29") && !isCalendarDate("2027-13-01") && !isCalendarDate("2027-1-01"));
  check("a year below 1000 is refused as a typo, with its own message", !isCalendarDate("0026-12-15") && !isCalendarDate("0001-01-01") && !isCalendarDate("0999-12-31") && isCalendarDate("1000-01-01")
    && TaskFieldsSchema.safeParse({ title: "x", due: "0026-12-15" }).error?.issues[0]?.message === "no year 0026: use a four-digit year from 1000");
  check("each kind of bad date gets its own message", (() => {
    const message = (due: string) => TaskFieldsSchema.safeParse({ title: "x", due }).error?.issues.map((i) => i.message).join(" | ");
    return message("20270203") === "use YYYY-MM-DD" && message("") === "use YYYY-MM-DD" && message("2027-2-3") === "use YYYY-MM-DD"
      && message("2027-13-01") === "no month 13: use 01 to 12" && message("2027-00-10") === "no month 00: use 01 to 12"
      && message("2027-02-30") === "not a real date: February 2027 has no day 30" && message("2027-04-00") === "not a real date: April 2027 has no day 00";
  })());
  check("a rejected create does not use up an id", store.create({ title: "Second" }).id === "T-0002");

  // --- read back ---
  const back = store.get("T-0001");
  check("get reads the task back", back?.title === "Fix the flaky login test" && back.labels?.[0] === "ci" && back.due === "2026-10-20");
  check("list returns every task", store.list().length === 2);

  // --- update ---
  const u = store.update("T-0001", { status: "doing", due: null, body: "Notes.\n\n## Brief\nRun the suite 5 times and quarantine the flaky spec.\n\n- [x] reproduce\n- [ ] fix\n" });
  check("update changes fields and clears nulls", u.status === "doing" && u.due === undefined);
  check("updated moves forward", u.updated >= a.updated);
  const raw2 = readFileSync(join(contentDir, a.path), "utf8");
  check("cleared field is gone from the file", !/^due:/m.test(raw2));
  check("body is kept below the frontmatter", raw2.includes("## Brief\nRun the suite 5 times"));
  const done = store.update("T-0001", { status: "done" });
  check("done stamps done_at", Boolean(done.done_at));
  check("reopening clears done_at", store.update("T-0001", { status: "todo" }).done_at === undefined);
  check("a stale ifUpdated is a conflict, not an overwrite", (() => { try { store.update("T-0001", { title: "x" }, "2000-01-01T00:00:00.000Z"); return false; } catch (e) { return e instanceof TaskConflictError; } })());
  check("title edit keeps the file name (ids and links stay stable)", store.update("T-0001", { title: "Renamed" }).path === a.path);

  // --- hand edits survive ---
  const p2 = join(contentDir, "tasks", readdirSync(join(contentDir, "tasks")).find((f) => f.startsWith("T-0002"))!);
  writeFileSync(p2, readFileSync(p2, "utf8").replace("status: todo", "status: todo\nmy_note: keep me"));
  store.update("T-0002", { priority: "p2" });
  check("unknown frontmatter keys written by hand are kept", readFileSync(p2, "utf8").includes("my_note: keep me"));

  // --- concurrent ids ---
  mkdirSync(join(stateDir, "tasks", "ids"), { recursive: true });
  writeFileSync(join(stateDir, "tasks", "ids", "T-0003"), ""); // another writer reserved 3
  check("a reserved id is skipped", store.create({ title: "Third" }).id === "T-0004");
  // A file written by hand (or a wiped .dodd/) has no reservation: ids still continue past it.
  writeFileSync(join(contentDir, "tasks", "T-0009-by-hand.md"), "---\nid: T-0009\ntitle: By hand\n---\n");
  check("ids continue past a task file with no reservation", store.create({ title: "After hand" }).id === "T-0010");

  // --- focus order (deadline first, plan second) ---
  {
    const D = "2026-11-12";
    const t = (title: string, f: { due?: string; scheduled?: string; priority?: string }) => ({ title, status: "todo", owner: "me", body: "", updated: "2026-11-01T00:00:00Z", ...f }) as unknown as Task;
    const order = (...ts: Task[]) => ts.sort((a, b) => compareFocus(a, b, D)).map((x) => x.title).join(">");
    check("addDays crosses a month in plain dates", addDays("2026-11-28", 7) === "2026-12-05" && addDays(D, 7) === "2026-11-19");
    check("daysBetween", daysBetween("2026-10-30", D) === 13 && daysBetween(D, "2026-11-19") === 7);
    check("the earlier deadline wins over the sooner plan", order(t("A", { scheduled: D, due: "2026-11-20" }), t("B", { scheduled: "2026-11-18", due: "2026-11-16" })) === "B>A");
    check("same deadline: the sooner plan breaks the tie", order(t("B", { scheduled: "2026-11-18", due: "2026-11-20" }), t("A", { scheduled: D, due: "2026-11-20" })) === "A>B");
    check("no deadlines: the plan decides", order(t("B", { scheduled: "2026-11-19" }), t("A", { scheduled: D })) === "A>B");
    check("a far deadline loses to a plan for today", order(t("B", { due: "2026-12-03" }), t("A", { scheduled: D })) === "A>B");
    check("a deadline inside 7 days beats a plan for today", order(t("A", { scheduled: D }), t("B", { due: "2026-11-18" })) === "B>A");
    check("day 7 is still close, day 8 is not", focusStep(t("x", { due: "2026-11-19" }), D) === 1 && focusStep(t("y", { due: "2026-11-20" }), D) === 3);
    check("ties go to priority", order(t("low", { due: D, priority: "p3" }), t("high", { due: D, priority: "p1" })) === "high>low");
  }

  // --- a file that cannot be parsed is one broken task, not a failed list (its own workspace) ---
  {
    const own = mkdtempSync(join(tmpdir(), "dodd-broken-task-"));
    try {
      const at = { contentDir: join(own, "content"), stateDir: join(own, ".dodd") };
      mkdirSync(at.contentDir, { recursive: true });
      const st = openTaskStore(at);
      const other = st.create({ title: "Fine" });
      const bad = st.create({ title: "Conflicted" });
      const file = join(at.contentDir, bad.path);
      const good = readFileSync(file, "utf8");
      const conflict = good.replace(/^status: .*$/m, "key: ZZZ-7\n<<<<<<< HEAD\nstatus: doing\n=======\nstatus: done\n>>>>>>> other");
      const kept = () => readFileSync(file, "utf8") === conflict;
      writeFileSync(file, conflict);
      const shown = st.list().find((t) => t.id === bad.id);
      check("a broken task file leaves the other tasks in the list", st.list().length === 2 && st.list().some((t) => t.id === other.id && !t.broken));
      check("the broken file shows as an open task that names its file and says why", Boolean(shown?.broken) && shown!.title.includes(bad.path.slice("tasks/".length)) && shown!.category === "open" && shown!.body.includes(shown!.broken!));
      check("a broken task is found by its id and by the key in its text", Boolean(st.get(bad.id)?.broken) && st.get("ZZZ-7")?.id === bad.id);
      let refused: unknown;
      try { st.update(bad.id, { title: "Overwrite it" }); } catch (e) { refused = e; }
      check("an edit of a broken task is refused and leaves the file as it is", refused instanceof TaskValidationError && refused.message.includes(bad.path) && kept());
      check("a comment on a broken task is still kept", addComment(st, at.contentDir, at.stateDir, bad.id, { text: "Conflict here.", author: { kind: "me", name: "me" } }).text === listComments(at.contentDir, bad.id)[0]?.text);
      const scoped = openTaskStore({ ...at, scopedReads: true }).list();
      check("a scoped read skips the broken file and says nothing about it", scoped.length === 1 && scoped[0].id === other.id);
      const { statuses, priorities, projects } = st.settings();
      const saved = st.saveSettings({ projects, priorities, statuses: statuses.map((x) => (x.id === "todo" ? { ...x, id: "next" } : x)) }, undefined, { statuses: { todo: "next" } });
      check("saving settings that drop a status moves the other tasks and passes over the broken one", saved.moved === 1 && st.get(other.id)?.status === "next" && kept());
      st.trash(bad.id);
      check("a broken task in the trash hides neither the trash nor a new task", Boolean(st.trashed().find((t) => t.id === bad.id)?.broken) && st.create({ title: "After it" }).id === "T-0003");
      st.restore(bad.id);
      check("restoring it leaves the file as it was", kept());
      // Damage that parses without an error: a save would write over the file.
      for (const [what, text] of [
        ["empty", ""], ["cut off", "---\nid: T-0001\ntitle: Cut\nstatus: to"], ["in a Git conflict from its first line", "<<<<<<< HEAD\n---\ntitle: A\n---\n=======\n"],
        ["full of zero bytes", "\0".repeat(64)], ["with a list for frontmatter", "---\n- one\n- two\n---\nNotes.\n"],
      ]) {
        writeFileSync(file, text);
        let error: unknown;
        try { st.update(bad.id, { title: "Overwrite" }); } catch (e) { error = e; }
        check(`a file that is ${what} is broken and is not written over`, Boolean(st.get(bad.id)?.broken) && error instanceof TaskValidationError && readFileSync(file, "utf8") === text);
      }
      // A blank line first: no reader of a task file looks for the frontmatter below it, so the fields are lost.
      for (const [what, text] of [
        ["frontmatter below a blank line", `\n${good}`], ["frontmatter below CRLF blank lines", `\r\n \t\r\n${good.replace(/\r?\n/g, "\r\n")}`],
        ["a byte order mark, a blank line and frontmatter", `\uFEFF\n${good}`], ["a Git conflict below a blank line", "\n<<<<<<< HEAD\n---\ntitle: A\n---\n=======\n"],
        ["cut off below a blank line", "\n---\nid: T-0001\ntitle: Cut\nstatus: to"],
      ]) {
        writeFileSync(file, text);
        let error: unknown;
        try { st.update(bad.id, { title: "Overwrite" }); } catch (e) { error = e; }
        check(`a file with ${what} is broken and is not written over`, Boolean(st.get(bad.id)?.broken) && error instanceof TaskValidationError && readFileSync(file, "utf8") === text);
      }
      for (const [what, text] of [
        ["no frontmatter at all", "Just notes.\n"], ["a blank line and then notes", "\nJust notes.\n"],
        ["a blank line and then a diff header", "\n--- a/notes.txt\n+++ b/notes.txt\n"], ["a blank line and then a longer rule", "\n----\nNotes.\n"],
      ]) {
        writeFileSync(file, text);
        check(`a file with ${what} is still a task`, st.get(bad.id)?.broken === undefined && st.get(bad.id)?.body === text);
      }

      // It leads every list, and the brief names it: what it was due is lost, so the overdue count alone would look fine.
      const brief = buildBrief({ tasks: st.list(), decisions: [], missions: [], jobs: [], paused: false, untracked: { count: 0, labels: [] }, needsYou: [], source: "files only", maxChars: 700 });
      writeFileSync(file, "");
      const withBroken = buildBrief({ tasks: st.list(), decisions: [], missions: [], jobs: [], paused: false, untracked: { count: 0, labels: [] }, needsYou: [], source: "files only", maxChars: 700 });
      check("a broken task is first in every list", [...st.list()].sort(compareTasks)[0].id === bad.id);
      check("the brief names a broken task file, and only then", withBroken.includes(`Broken task files: 1 (${bad.id})`) && !brief.includes("Broken task files"), withBroken);

      // A file that can't be read for a moment: a list or note made from the stand-in would replace the real one.
      const session = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
      writeFileSync(file, ["---", `id: ${bad.id}`, "title: Kept", "status: next", "sessions:", `  - ${session(1)}`, "---", "", "The owner's notes.", ""].join("\n"));
      const realRead = fs.readFileSync;
      let reads = 0;
      fs.readFileSync = ((...args: Parameters<typeof realRead>) => {
        if (args[0] === file && !reads++) throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
        return realRead(...args);
      }) as typeof realRead;
      syncBuiltinESMExports();
      let linkedNow: Task;
      try { linkedNow = st.linkSession(bad.id, session(2)); } finally { fs.readFileSync = realRead; syncBuiltinESMExports(); }
      check("a session linked right after a failed read keeps the sessions and notes in the file", reads > 1 && linkedNow.sessions?.length === 2 && st.get(bad.id)?.body.trim() === "The owner's notes.", JSON.stringify(linkedNow));
      const addLine = (t: Task) => ({ body: `${t.body.trimEnd()}\nMore.\n` });
      check("a patch can be made from the task as it is under the lock", st.update(bad.id, addLine).body.trim() === "The owner's notes.\nMore.");
      writeFileSync(file, "");
      let made = 0;
      let notMade: unknown;
      try { st.update(bad.id, (t: Task) => { made++; return addLine(t); }); } catch (e) { notMade = e; }
      check("such a patch is never made from a broken task", notMade instanceof TaskValidationError && made === 0 && readFileSync(file, "utf8") === "");

      // Its key comes from the frontmatter, quoted or not, never from the notes.
      writeFileSync(file, '---\nkey: "QK-1"\ntitle: [\n---\nkey: ABC-1\n');
      check("a broken task answers to the key in its frontmatter only", st.get("QK-1")?.id === bad.id && st.get("ABC-1") === null);

      // A question is bound to its task for good, so a broken file must not turn into "no task".
      const ask = (ref: string) => askDecision(at.stateDir, { question: "Go?", options: ["yes", "no"], asked_by: { kind: "task", ref } }, { resolveTask: taskResolver(st) }).task_id;
      const failure = (fn: () => unknown) => { try { fn(); return null; } catch (e) { return e; } };
      check("a question binds to a broken task whose key or id is known", ask("QK-1") === bad.id && ask(bad.id) === bad.id);
      check("...and an older question about it waits for the repair", failure(() => taskResolver(st)("QK-1", new Date().toISOString())) instanceof TaskValidationError);
      check("a key that no task has is still nobody's", ask("NOPE-1") === null);
      writeFileSync(file, "");
      const asked = listDecisions(at.stateDir).length;
      check("while a broken file may hide a key, a question about an unknown key is refused and not saved", failure(() => ask("QK-1")) instanceof TaskValidationError && listDecisions(at.stateDir).length === asked);
      check("...and one about another task still works", ask(other.id) === other.id);

      // The stand-in's revision fits no file: an edit that started from it is a conflict after the repair.
      const seen = st.get(bad.id)!.updated;
      const conflicts = [good, good.replace(/^updated: .*\r?\n/m, ""), good.replace(/^updated: .*$/m, `updated: ${seen}`)].map((text) => {
        writeFileSync(file, text);
        const e = failure(() => st.update(bad.id, { body: "From the stand-in." }, seen));
        return e instanceof TaskConflictError && readFileSync(file, "utf8") === text;
      });
      check("an edit made from the stand-in never lands on the repaired file", Boolean(seen) && conflicts.every(Boolean), conflicts.join());
      const count = st.list().length;
      check("a new task with a zero byte in its notes is refused, and no file is written", failure(() => st.create({ title: "Zero" }, "a\0b")) instanceof TaskValidationError && st.list().length === count);
      writeFileSync(file, good);
      check("once repaired, the task is itself again", st.get(bad.id)?.title === "Conflicted" && st.get(bad.id)?.broken === undefined);
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  }

  // --- derived ---
  const today = localDate();
  const ai = store.create({ title: "Draft the migration notes", owner: "ai" }, "## Brief\nSummarise the three PRs.\n");
  check("brief is read from the body", briefOf(ai.body) === "Summarise the three PRs.");
  check("an AI task with a brief is ready for an agent", isReadyForAgent(ai));
  check("an AI task without a brief is not", !isReadyForAgent(store.create({ title: "No brief", owner: "ai" })));
  {
    const D = "2026-12-22";
    const on = (scheduled?: string) => ({ ...ai, scheduled });
    check("a task scheduled for a later day is not ready yet", !isReadyForAgent(on("2026-12-23"), D) && !inScope(on("2027-01-01"), "ready", D));
    check("a task scheduled for today, for an earlier day or for no day is ready", [D, "2026-12-01", undefined].every((s) => isReadyForAgent(on(s), D) && inScope(on(s), "ready", D)));
    check("overdue and ready follows the same day", !inScope({ ...on("2026-12-23"), due: "2026-12-20" }, "overdue-ready", D) && inScope({ ...on(D), due: "2026-12-20" }, "overdue-ready", D));
  }
  check("checklist progress", JSON.stringify(checklistOf("- [x] a\n- [ ] b\n```\n- [ ] in code\n```\n")) === '{"done":1,"total":2}');
  const od = store.create({ title: "Overdue", due: "2000-01-01" });
  const dt = store.create({ title: "Due today", due: today });
  check("overdue and due today", isOverdue(od, today) && isDueToday(dt, today) && !isOverdue(dt, today));
  check("a done task is never overdue", !isOverdue(store.update(od.id, { status: "done" }), today));
  check("sort puts the earliest due first", [dt, ai].sort(compareTasks)[0].id === dt.id);
  check("linkSession adds once", store.linkSession(ai.id, "sess-1").sessions?.length === 1 && store.linkSession(ai.id, "sess-1").sessions?.length === 1);

  // --- comments ---
  const c1 = addComment(store, contentDir, stateDir, ai.id, { text: "Started on this.", author: { kind: "me", name: "ignored" } });
  const c2 = addComment(store, contentDir, stateDir, ai.id, { text: "Draft is in the PR.\nTwo questions inline.", author: { kind: "agent", name: "claude" }, session: "0e8c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b" });
  const cs = listComments(contentDir, ai.id);
  check("comments are kept in order with their authors", cs.length === 2 && cs[0].id === c1.id && cs[0].author.name === "me" && cs[1].author.kind === "agent" && cs[1].author.name === "claude" && cs[1].text.includes("\n"), JSON.stringify(cs));
  check("an agent comment keeps its session", c2.session === "0e8c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b");
  check("comments live beside the tasks, not as a task file", readdirSync(join(contentDir, "tasks", "comments")).join() === `${ai.id}.jsonl` && store.list().every((t) => !t.path.includes("comments")));
  check("a comment on a missing task, an empty one or a bad session id is refused", [
    () => addComment(store, contentDir, stateDir, "T-9999", { text: "x", author: { kind: "me", name: "me" } }),
    () => addComment(store, contentDir, stateDir, ai.id, { text: "   ", author: { kind: "me", name: "me" } }),
    () => addComment(store, contentDir, stateDir, ai.id, { text: "x", author: { kind: "agent", name: "claude" }, session: "not-a-session" }),
  ].every((f) => { try { f(); return false; } catch (e) { return e instanceof TaskNotFoundError || e instanceof CommentInvalidError; } }));
  check("a comment is in the activity log under its author", readActivity(stateDir, { kinds: ["task.comment"] }).some((e) => e.ref === ai.id && e.actor === "claude"));

  // --- brain dump ---
  const n = captureNote(contentDir, "Call the vendor about the invoice\nThey owe us a credit note.");
  check("capture is named by date and the first 30 characters, cut at a word", n.id === `inbox/${today}-call-the-vendor-about-the.md`, n.id);
  check("a multi-line capture keeps every line in the body", readFileSync(join(contentDir, n.id), "utf8").includes("Call the vendor about the invoice\nThey owe us a credit note."));
  const n2 = captureNote(contentDir, "Call the vendor about the invoice");
  check("a same-named capture gets its own file", n2.id.endsWith("-2.md"), n2.id);
  check("listNotes returns both", listNotes(contentDir).length === 2);
  // B15: the order is the order of the captured dates (newest first), not the files' modification times: these two files are written last, so they are the newest files and the oldest captures.
  writeFileSync(join(contentDir, "inbox", "2021-03-04-older.md"), "---\ntitle: Older\ncaptured: 2021-03-04T09:00:00.000Z\n---\nOld.\n");
  writeFileSync(join(contentDir, "inbox", "2020-01-02-oldest.md"), "---\ntitle: Oldest\ncaptured: 2020-01-02T09:00:00.000Z\n---\nOlder.\n");
  const byDate = listNotes(contentDir).map((x) => x.id);
  check("notes run newest captured first, whatever the file times say", byDate.length === 4 && byDate[2] === "inbox/2021-03-04-older.md" && byDate[3] === "inbox/2020-01-02-oldest.md", JSON.stringify(byDate));
  check("two reads give the same order", JSON.stringify(listNotes(contentDir).map((x) => x.id)) === JSON.stringify(byDate));
  unlinkSync(join(contentDir, "inbox", "2021-03-04-older.md"));
  unlinkSync(join(contentDir, "inbox", "2020-01-02-oldest.md"));
  // A hand-written note with an unquoted colon in its title cannot be read; it is skipped on its own and named, never hiding the rest.
  writeFileSync(join(contentDir, "inbox", "2026-12-13-ledger.md"), "---\ntitle: Ledger: ask the accountant\n---\nAsk whether the VAT return is due.\n");
  const checked = readNotes(contentDir);
  check("an unreadable note is skipped per file and named; the others are listed", checked.notes.length === 2 && checked.skipped.length === 1 && checked.skipped[0].id === "inbox/2026-12-13-ledger.md" && listNotes(contentDir).length === 2, JSON.stringify(checked.skipped));
  unlinkSync(join(contentDir, "inbox", "2026-12-13-ledger.md"));
  {
    // A header has a limit of 100,000 characters when written out: no change leads a task or a note above it.
    const at = { contentDir: join(ws, "limit", "content"), stateDir: join(ws, "limit", ".dodd") };
    mkdirSync(join(at.contentDir, "inbox"), { recursive: true });
    const st = openTaskStore(at);
    const task = st.create({ title: "Nearly full" }, "Kept.\n");
    const fill = (file: string) => writeFileSync(file, readFileSync(file, "utf8").replace("\n---\n", `\nfill: ${"f".repeat(99_500)}\n---\n`));
    const note = captureNote(at.contentDir, "nearly full: kept");
    const said = (change: () => unknown) => { try { change(); return "written"; } catch (e) { return (e as Error).message; } };
    for (const [name, file, small, large] of [
      ["task", join(at.contentDir, task.path), () => st.update(task.id, { priority: "p1" }), () => st.update(task.id, { labels: Array.from({ length: 20 }, (_, i) => `${"l".repeat(30)}${i}`) })],
      ["note", join(at.contentDir, note.id), () => updateNote(at.contentDir, note.id, { fields: { a: "b" } }), () => updateNote(at.contentDir, note.id, { fields: { c: "d".repeat(500) } })],
    ] as const) {
      fill(file);
      check(`a change below the limit of a ${name}'s header is written`, said(small) === "written", said(small));
      const before = readFileSync(file, "utf8");
      const answer = said(large);
      check(`a change that leads a ${name}'s header above its limit is refused with the reason, and the file stays`, /too large.*100,000/.test(answer) && readFileSync(file, "utf8") === before, answer);
    }
    // A note that can't be archived for that: its task is made once, and the answer gives the reason and what to do.
    const full = captureNote(at.contentDir, "full: kept"), fullFile = join(at.contentDir, full.id);
    fill(fullFile);
    const room = 99_990 - JSON.stringify(readNote(at.contentDir, full.id).fields).length;
    const fullText = readFileSync(fullFile, "utf8").replace("\nfill: ", `\nfill: ${"r".repeat(room)}`);
    writeFileSync(fullFile, fullText);
    const left = triageNote(st, at.contentDir, full.id, [{ fields: { title: "From a full note" } }]);
    check("a processed note that can't leave the inbox for its size says so, and stays as it was", left.tasks.length === 1 && /too large.*100,000.*Shorten its header first/.test(left.warning ?? "") && readFileSync(fullFile, "utf8") === fullText, left.warning);

    // One file that can't be read hides no other note, in the trash and among the processed ones, and it is named.
    const large = `---\ntitle: Large\nfill: ${"f".repeat(100_000)}\n---\nText.\n`, damaged = "---\ntitle: Ledger: ask\n---\nText.\n";
    const gone = captureNote(at.contentDir, "gone: kept"), done = captureNote(at.contentDir, "done: kept");
    trashNote(at.contentDir, gone.id);
    const made = triageNote(st, at.contentDir, done.id, [{ fields: { title: "Done" } }]);
    const processed = join(at.contentDir, ...made.archivedAs.split("/").slice(0, -1));
    for (const dir of [join(at.contentDir, ".trash", "inbox"), processed]) {
      writeFileSync(join(dir, "0-large.md"), large);
      writeFileSync(join(dir, "0-damaged.md"), damaged);
    }
    const trash = readTrashedNotes(at.contentDir);
    check("the trash lists its notes and names the ones that can't be read", trash.notes.map((n) => n.title).join() === "gone" && trash.skipped.map((s) => s.id).sort().join() === "inbox/0-damaged.md,inbox/0-large.md" && trash.skipped.some((s) => /too large.*100,000/.test(s.reason)), JSON.stringify(trash));
    check("a processed note is found behind files that can't be read", triageNote(st, at.contentDir, done.id, [{ fields: { title: "Done" } }]).repeated === true);
    const unknown = said(() => triageNote(st, at.contentDir, "inbox/other.md", []));
    check("a note that is not found names the processed ones that can't be read", /no inbox note inbox\/other\.md.*inbox\/triaged\/\d{4}-\d{2}\/0-damaged\.md and 1 more/.test(unknown), unknown);
  }
  check("empty capture is refused", (() => { try { captureNote(contentDir, "   "); return false; } catch { return true; } })());
  // Naming rules: "name: rest", long single lines, special characters.
  const at = new Date(2026, 9, 22, 9, 5);
  const named = captureParts("test file: asasdasda", at);
  check("'name: rest' names the note by what comes before the colon", named.title === "test file" && named.slug === "test-file" && named.body === "asasdasda", JSON.stringify(named));
  check("'test: x' gives slug test", captureParts("test: asdasdasd", at).slug === "test");
  for (const t of ["https://example.com/a/b is broken", "C:\\Users\\me\\notes.txt needs a look", "10:30 standup moved"]) {
    const p = captureParts(t, at);
    check(`no split on a colon inside "${t.slice(0, 18)}"`, (p.body || p.title) === t && p.slug !== "https" && p.slug !== "c" && p.slug !== "10", JSON.stringify(p));
  }
  const longText = "Added stdio MCP server dodd with command: node C:\\Users\\me\\dodd-mcp.mjs and it connected fine on the first try";
  const lp = captureParts(longText, at);
  check("a colon in a long first clause still splits, and nothing is dropped", lp.title === "Added stdio MCP server dodd with command" && `${lp.title}: ${lp.body}` === longText, JSON.stringify(lp));
  const one = captureParts("This is one very long single line note that goes on well past eighty characters before it finally ends", at);
  check("a long single line keeps its whole text in the body", one.body.startsWith("This is one very long") && one.body.endsWith("finally ends") && one.title.endsWith("…") && one.title.length <= 81, JSON.stringify(one));
  check("its slug is the first 30 characters, cut at a word", one.slug === "this-is-one-very-long-single", one.slug);
  check("special characters are dropped from the slug", captureParts("Fix: ÄÖÜ & <script> / quotes \"x\"", at).slug === "fix" && captureParts("Ünïcödé café notes", at).slug === "unicode-cafe-notes", captureParts("Ünïcödé café notes", at).slug);
  check("a name with no Latin letters gets note-HHMM", captureParts("Բարև աշխարհ", at).slug === "note-0905" && captureParts("Բարև աշխարհ", at).title === "Բարև աշխարհ", JSON.stringify(captureParts("Բարև աշխարհ", at)));
  const colonNote = captureNote(contentDir, "groceries: milk, eggs");
  check("listNotes text gives triage the name and the rest", listNotes(contentDir).find((x) => x.id === colonNote.id)?.text === "groceries: milk, eggs" && colonNote.text === "groceries: milk, eggs");
  // Editing one note (the Library's inbox editor).
  const doc = readNote(contentDir, colonNote.id);
  check("readNote returns name, title, fields and body", doc.name.endsWith("groceries") && doc.title === "groceries" && doc.body === "milk, eggs" && doc.fields.type === "inbox", JSON.stringify(doc));
  const edited = updateNote(contentDir, colonNote.id, { title: "Weekly groceries", body: "milk, eggs\n\n- [[some-mission]]", fields: { source: "phone", owner_hint: "me" } }, doc.mtime);
  check("updateNote writes title, body and properties in place", edited.id === colonNote.id && edited.title === "Weekly groceries" && edited.body.includes("[[some-mission]]") && edited.fields.source === "phone");
  check("a stale mtime is a conflict, not an overwrite", (() => { try { updateNote(contentDir, colonNote.id, { body: "x" }, doc.mtime - 5000); return false; } catch (e) { return e instanceof InboxNoteConflictError; } })());
  check("title, type and captured cannot be set as properties", (() => { try { updateNote(contentDir, colonNote.id, { fields: { type: "mission" } }); return false; } catch (e) { return e instanceof InboxNoteInvalidError; } })());
  const renamed = updateNote(contentDir, colonNote.id, { name: "Weekly Groceries!", fields: { owner_hint: null } });
  check("rename slugifies, moves the file and drops the old one", renamed.id === "inbox/weekly-groceries.md" && !listNotes(contentDir).some((x) => x.id === colonNote.id) && !("owner_hint" in renamed.fields), JSON.stringify(renamed));
  check("rename onto an existing note is refused", (() => { try { updateNote(contentDir, n.id, { name: "weekly-groceries" }); return false; } catch (e) { return e instanceof InboxNoteInvalidError; } })());
  archiveNote(contentDir, renamed.id, { reason: "test" });

  // --- archive and triage ---
  const before = listNotes(contentDir).length;
  const dumped = captureNote(contentDir, "Renew the domain\nand check the DNS records", "test");
  const archived = archiveNote(contentDir, dumped.id, { reason: "done already" });
  check("archive moves the note to inbox/triaged/<month>/", /^inbox\/triaged\/\d{4}-\d{2}\//.test(archived) && listNotes(contentDir).length === before, archived);
  const archivedText = readFileSync(join(contentDir, ...archived.split("/")), "utf8");
  check("the archived note keeps its text and says why", archivedText.includes("check the DNS records") && archivedText.includes("triage_reason: done already"));
  check("an id outside the inbox is refused", (() => { try { archiveNote(contentDir, "tasks/../../x.md"); return false; } catch (e) { return e instanceof InboxNoteNotFoundError; } })());

  const idea = captureNote(contentDir, "Plan the offsite: book room, send agenda", "test");
  const bad = (() => { try { triageNote(store, contentDir, idea.id, [{ fields: { title: "Book a room" } }, { fields: { title: "Agenda", due: "next week" } }]); return null; } catch (e) { return e; } })();
  check("triage with one bad task creates nothing", bad instanceof TaskValidationError && bad.issues[0].field === "tasks[1].due" && listNotes(contentDir).some((n) => n.id === idea.id) && !store.list().some((t) => t.title === "Book a room"), String(bad));
  const tr = triageNote(store, contentDir, idea.id, [
    { fields: { title: "Book a room", project: "offsite" } },
    { fields: { title: "Draft the agenda", owner: "ai" }, body: "## Brief\nThree sessions, one hour each.\n" },
  ]);
  check("triage creates every task with the archived note as source", tr.tasks.length === 2 && tr.tasks.every((t) => t.source === tr.archivedAs));
  check("triage archives the note naming what it became", readFileSync(join(contentDir, ...tr.archivedAs.split("/")), "utf8").includes(`- ${tr.tasks[0].id}`) && !listNotes(contentDir).some((n) => n.id === idea.id));

  // Repeating a triage changes nothing and returns the tasks the note became (errata E5).
  const countBefore = store.list().length;
  const again = triageNote(store, contentDir, idea.id, [{ fields: { title: "Book a room (again)" } }]);
  check("triage again: the same tasks come back, flagged as repeated", again.repeated === true && again.archivedAs === tr.archivedAs && again.tasks.map((t) => t.id).join() === tr.tasks.map((t) => t.id).join(), JSON.stringify(again.tasks.map((t) => t.id)));
  check("triage again creates nothing and archives nothing more", store.list().length === countBefore && !store.list().some((t) => t.title === "Book a room (again)"));
  check("the first triage is not flagged as repeated", tr.repeated === undefined);
  check("the archived note records where it came from", readFileSync(join(contentDir, ...tr.archivedAs.split("/")), "utf8").includes(`triaged_from: ${idea.id}`));
  const neverTriaged = (() => { try { triageNote(store, contentDir, "inbox/never-existed.md", [{ fields: { title: "x" } }]); return null; } catch (e) { return e; } })();
  check("a note that was never triaged is still not found", neverTriaged instanceof InboxNoteNotFoundError);
  check("a note archived without a task is not a triage to repeat", (() => { try { triageNote(store, contentDir, dumped.id, [{ fields: { title: "x" } }]); return false; } catch (e) { return e instanceof InboxNoteNotFoundError; } })());

  // Triage takes the task write lock: while another process holds it the call fails and writes nothing
  // (so two processes cannot both pass the "not triaged yet" check), and it works again once the lock is free.
  const racer = captureNote(contentDir, "Racing note\nboth the dashboard and an agent triage it", "test");
  const stateDirForLock = stateDirOf(contentDir);
  const heldBusy = withStoreWrite(stateDirForLock, "task", () => { try { triageNote(store, contentDir, racer.id, [{ fields: { title: "Racing task" } }]); return null; } catch (e) { return e; } });
  check("triage while another process holds the task write lock fails busy and writes nothing", heldBusy instanceof StoreBusyError && listNotes(contentDir).some((n) => n.id === racer.id) && !store.list().some((t) => t.title === "Racing task"), String(heldBusy));
  check("the same triage succeeds once the lock is free", triageNote(store, contentDir, racer.id, [{ fields: { title: "Racing task" } }]).tasks.length === 1);

  // --- projects, settings, keys and labels ---
  mkdirSync(join(contentDir, "projects", "work", "billing"), { recursive: true });
  mkdirSync(join(contentDir, "missions", "2026-01-01-alpha"), { recursive: true });
  writeFileSync(join(contentDir, "missions", "2026-01-01-alpha", "README.md"), "---\nstatus: active\n---\n# Alpha\n");
  mkdirSync(join(contentDir, "missions", "2025-01-01-old"), { recursive: true });
  writeFileSync(join(contentDir, "missions", "2025-01-01-old", "README.md"), "---\nstatus: complete\n---\n# Old\n");
  const links = linkChoices(contentDir);
  mkdirSync(join(contentDir, "projects", "sample"), { recursive: true });
  writeFileSync(join(contentDir, "projects", "sample", "README.md"), "# Sample\n");
  check("link choices include projects in the unified layout", linkChoices(contentDir).some((item) => item.value === "projects/sample" && item.group === "project"));
  check("link choices: project folders and active missions", links.some((l) => l.value === "projects/work/billing" && l.group === "work") && links.some((l) => l.value === "missions/2026-01-01-alpha") && !links.some((l) => l.value.includes("2025-01-01-old")), JSON.stringify(links));
  check("no settings file: the built-in statuses", loadTaskSettings(contentDir).statuses.map((s) => s.id).join(",") === "todo,doing,blocked,waiting,done,dropped" && loadTaskSettings(contentDir).mtime === 0);
  const billing = store.addProject({ key: "BIL", name: "Billing", link: "projects/work/billing" });
  check("add a project", billing.key === "BIL" && store.settings().projects.length === 1);
  let dupKey: unknown = null;
  try { store.addProject({ key: "BIL", name: "Other" }); } catch (e) { dupKey = e; }
  check("a project key is used once", dupKey instanceof TaskSettingsInvalidError, String(dupKey));
  let badKey: unknown = null;
  try { store.addProject({ key: "b-1", name: "Lower" }); } catch (e) { badKey = e; }
  check("a project key is capitals and digits", badKey instanceof TaskSettingsInvalidError);
  const k1 = store.create({ title: "Invoice run", project: "billing" });
  const k2 = store.create({ title: "Refunds", project: "@BIL" });
  check("a project by name or key is stored as its key, with a key per task", k1.project === "BIL" && k1.key === "BIL-1" && k2.key === "BIL-2", `${k1.project} ${k1.key} ${k2.key}`);
  check("the key is in the file", readFileSync(join(contentDir, k1.path), "utf8").includes("\nkey: BIL-1\n"));
  const moved = store.update(k1.id, { project: "offsite" });
  check("moving out of a settings project drops the key", moved.key === undefined && moved.project === "offsite");
  const reKeyed = store.update(k1.id, { project: "BIL" });
  check("moving reKeyed takes a new key, never a used one", reKeyed.key === "BIL-3", reKeyed.key);
  const choices = projectChoices(contentDir, store.list());
  const groupOf = (v: string) => choices.find((c) => c.value === v)?.group;
  check("project choices: settings projects first, then names only on tasks", choices[0].value === "BIL" && choices[0].name === "Billing" && groupOf("offsite") === "used", JSON.stringify(choices));
  check("labels most used first", labelChoices(store.list())[0] === "ci");

  // --- the default project ---
  const sd = store.settings();
  const plain = { projects: sd.projects, statuses: sd.statuses, priorities: sd.priorities };
  store.saveSettings({ ...plain, defaultProject: "BIL" });
  const unfiled = store.create({ title: "Nobody said where" });
  check("a task that names no project goes to the default project, with a key", unfiled.project === "BIL" && unfiled.key === "BIL-4", `${unfiled.project} ${unfiled.key}`);
  const elsewhere = store.create({ title: "Said where", project: "offsite" });
  check("a named project wins over the default", elsewhere.project === "offsite" && elsewhere.key === undefined);
  store.addProject({ key: "OPSX", name: "Ops extra" });
  check("adding a project keeps the default project", store.settings().defaultProject === "BIL");
  let badDefault: unknown = null;
  try { store.saveSettings({ ...plain, defaultProject: "NOPE" }); } catch (e) { badDefault = e; }
  check("a default project that is not a project is refused", badDefault instanceof TaskSettingsInvalidError && (badDefault as TaskSettingsInvalidError).issues[0].field === "defaultProject");
  const settingsFile = join(contentDir, "tasks", "settings.yaml");
  writeFileSync(settingsFile, readFileSync(settingsFile, "utf8").replace("defaultProject: BIL", "defaultProject: GONE"));
  check("a hand-edited default project that names no project is dropped, not an error", !store.settings().error && store.settings().defaultProject === undefined && store.settings().projects.length === 2, store.settings().error);
  const s1 = store.settings();
  store.saveSettings({ projects: s1.projects.filter((p) => p.key !== "OPSX"), statuses: s1.statuses, priorities: s1.priorities });
  check("without a default project an unfiled task has none", store.create({ title: "Unfiled again" }).project === undefined);

  // --- the folders a task names (the Missions map) ---
  const namedSlugs = slugsNamedBy({ project: "2026-01-01-alpha", links: ["[[2026-02-02-beta]]", "[[gamma|Gamma]]", "[[missions/2026-03-03-delta]]", "[[missions/2026-04-04-eps/README#plan]]", "not a link"] });
  check("folders a task names: its project and its links", [...namedSlugs].sort().join(",") === "2026-01-01-alpha,2026-02-02-beta,2026-03-03-delta,2026-04-04-eps,gamma", [...namedSlugs].join(","));

  // custom statuses and priorities
  const base = (({ mtime: _m, error: _e, ...s }) => s)(store.settings() as ReturnType<typeof loadTaskSettings>);
  store.saveSettings({
    ...base,
    statuses: [...base.statuses.slice(0, 2), { id: "review", label: "In review", category: "active" }, ...base.statuses.slice(2)],
    priorities: [{ id: "high", label: "High" }, ...base.priorities],
  });
  const rv = store.update(k2.id, { status: "review", priority: "high" });
  check("a custom status takes its category", rv.status === "review" && rv.category === "active" && isOpen(rv) && rv.priority_rank === 0);
  let unknownStatus: unknown = null;
  try { store.update(k2.id, { status: "nope" }); } catch (e) { unknownStatus = e; }
  check("a status the settings do not have is refused", unknownStatus instanceof TaskValidationError && (unknownStatus as TaskValidationError).issues[0].field === "status");
  const doneByCategory = store.update(k1.id, { status: "dropped" });
  check("a closed-category status sets done_at", Boolean(doneByCategory.done_at) && !isOpen(doneByCategory));
  const s2 = store.settings();
  const r = store.saveSettings(
    { projects: [], statuses: s2.statuses.filter((s) => s.id !== "review"), priorities: s2.priorities.filter((p) => p.id !== "high") },
    undefined,
    { statuses: { review: "doing" } },
  );
  const remapped = store.get(k2.id)!;
  check("removing a status, a priority and a project moves their tasks", r.moved >= 1 && remapped.status === "doing" && remapped.priority === undefined && remapped.project === undefined && remapped.key === undefined, JSON.stringify({ moved: r.moved, s: remapped.status, p: remapped.priority, pr: remapped.project, k: remapped.key }));
  check("a free-text project survives a settings save", store.get(k1.id)?.project === "BIL" || store.get(k1.id)?.project === undefined);
  let staleSettings: unknown = null;
  try { store.saveSettings(base, 1); } catch (e) { staleSettings = e; }
  check("saving settings over a newer file is a conflict", staleSettings instanceof TaskSettingsConflictError);

  // a value the settings do not know is kept, never rewritten by another edit
  const s3 = store.settings();
  const clean = { projects: s3.projects, statuses: s3.statuses, priorities: s3.priorities };
  store.saveSettings({ ...clean, statuses: [...clean.statuses, { id: "qa", label: "QA", category: "active" }] });
  const qa = store.create({ title: "Check the release", status: "qa" });
  writeFileSync(join(contentDir, "tasks", "settings.yaml"), "statuses: [this is: not valid");
  check("a broken settings file is ignored with a reason", Boolean(store.settings().error) && store.settings().statuses.length === 6);
  store.update(qa.id, { labels: ["release"] });
  check("an edit under broken settings keeps a status they do not know", readFileSync(join(contentDir, qa.path), "utf8").includes("\nstatus: qa\n") && store.get(qa.id)?.category === "open");
  check("a save over a broken settings file is refused", (() => { try { store.saveSettings(clean); return false; } catch (e) { return e instanceof TaskSettingsInvalidError; } })());
  unlinkSync(join(contentDir, "tasks", "settings.yaml")); // repaired by hand
  store.saveSettings(clean);
  store.update(qa.id, { status: "todo" });

  // a free-text project that a settings project matches later
  const ops = store.create({ title: "Rotate the keys", project: "Ops" });
  store.addProject({ key: "OPS", name: "Ops" });
  const opsNow = store.update(ops.id, { labels: ["security"] });
  check("a later settings project takes over a free-text one, with a key", opsNow.project === "OPS" && opsNow.key === "OPS-1", `${opsNow.project} ${opsNow.key}`);
  check("a task is found by its key", store.get("ops-1")?.id === ops.id && store.idOf("OPS-1") === ops.id);

  // file references and project directories
  const withRefs = store.update(ops.id, { refs: ["C:\\work\\repo", "/home/me/notes.md"] });
  check("references are stored as given", JSON.stringify(withRefs.refs) === JSON.stringify(["C:\\work\\repo", "/home/me/notes.md"]) && readFileSync(join(contentDir, withRefs.path), "utf8").includes("refs:"));
  check("clearing the references removes the field", store.update(ops.id, { refs: null }).refs === undefined && !readFileSync(join(contentDir, withRefs.path), "utf8").includes("refs:"));
  const s4 = store.settings();
  store.saveSettings({ projects: s4.projects.map((p) => (p.key === "OPS" ? { ...p, dir: "C:\\work\\ops", dirs: ["C:\\work\\ops-docs"] } : p)), statuses: s4.statuses, priorities: s4.priorities });
  const opsProject = store.settings().projects.find((p) => p.key === "OPS");
  check("a project keeps its working directory and other directories", opsProject?.dir === "C:\\work\\ops" && opsProject?.dirs?.[0] === "C:\\work\\ops-docs");
  check("project choices carry the working directory", projectChoices(contentDir, store.list()).find((c) => c.value === "OPS")?.dir === "C:\\work\\ops");
  store.saveSettings({ projects: store.settings().projects.map((p) => (p.key === "OPS" ? { ...p, dirs: [] } : p)), statuses: s4.statuses, priorities: s4.priorities });
  check("an empty directory list is left out of the file", !/dirs:/.test(readFileSync(join(contentDir, "tasks", "settings.yaml"), "utf8")));

  // trash
  const gone = store.create({ title: "Throwaway" });
  store.trash(gone.id);
  check("a trashed task leaves the list, is in the trash, keeps its id", !store.get(gone.id) && store.trashed().some((t) => t.id === gone.id) && store.create({ title: "Next" }).id !== gone.id);
  const restored = store.restore(gone.id);
  check("restore brings it reKeyed", restored.id === gone.id && store.get(gone.id)?.title === "Throwaway" && !store.trashed().some((t) => t.id === gone.id));
  const scrap = captureNote(contentDir, "scrap: delete me");
  const trashedAs = trashNote(contentDir, scrap.id);
  check("a deleted note moves to the trash", !listNotes(contentDir).some((n) => n.id === scrap.id) && trashedNotes(contentDir).some((n) => n.id === trashedAs));
  const noteBack = restoreNote(contentDir, trashedAs);
  check("a trashed note can be restored", listNotes(contentDir).some((n) => n.id === noteBack) && !trashedNotes(contentDir).some((n) => n.id === trashedAs));

  // the way back out of the archive
  const textOf = (id: string) => readFileSync(join(contentDir, ...id.split("/")), "utf8");
  const refused = (go: () => unknown, kind: new (...args: never[]) => Error) => { try { go(); return false; } catch (e) { return e instanceof kind; } };
  const asWritten = textOf(noteBack);
  const put = archiveNote(contentDir, noteBack, { reason: "a mistake" });
  check("an archived note comes back as it was, under its old name", unarchiveNote(contentDir, put) === noteBack && textOf(noteBack) === asWritten && refused(() => textOf(put), Error));
  check("a second press finds nothing to bring back", refused(() => unarchiveNote(contentDir, put), InboxNoteNotFoundError));
  const putAgain = archiveNote(contentDir, noteBack, { reason: "a mistake" });
  writeFileSync(join(contentDir, ...noteBack.split("/")), "---\ntitle: Another one\n---\n");
  const beside = unarchiveNote(contentDir, putAgain);
  check("another note that has the name by then stays", beside === noteBack.replace(/\.md$/, "-2.md") && textOf(noteBack).includes("Another one") && textOf(beside) === asWritten, beside);
  const away = archiveNote(contentDir, beside, { reason: "done already" });
  const archivedText2 = textOf(away);
  const trashedArchived = trashNote(contentDir, away);
  check("an archived note can be deleted, and is restored to the archive", trashedNotes(contentDir).some((n) => n.id === trashedArchived) && restoreNote(contentDir, trashedArchived) === away && textOf(away) === archivedText2);
  const tasked = captureNote(contentDir, "becomes a task");
  const record = triageNote(store, contentDir, tasked.id, [{ fields: { title: "From a note" } }]).archivedAs;
  check("a note that became a task is neither brought back nor deleted", refused(() => unarchiveNote(contentDir, record), InboxNoteInvalidError) && refused(() => trashNote(contentDir, record), InboxNoteInvalidError) && textOf(record).includes("became"));
  const learned = captureNote(contentDir, "becomes a learning");
  const filedNote = archiveNote(contentDir, learned.id, { filed: { as: "vault/learnings/x/README.md", kind: "learning" }, reason: "Filed as Learning" });
  check("nor is one that was filed as another kind", refused(() => unarchiveNote(contentDir, filedNote), InboxNoteInvalidError) && refused(() => trashNote(contentDir, filedNote), InboxNoteInvalidError) && textOf(filedNote).includes("filed_as: vault/learnings/x/README.md"));

  // A note that can't be taken out of its folder (open in another program, write-protected).
  const unlink = fs.unlinkSync;
  const heldFast = <T>(id: string, go: () => T): T => {
    fs.unlinkSync = (file) => {
      if (String(file) === join(contentDir, ...id.split("/"))) throw Object.assign(new Error("EPERM: not permitted"), { code: "EPERM" });
      unlink(file);
    };
    syncBuiltinESMExports();
    try { return go(); } finally { fs.unlinkSync = unlink; syncBuiltinESMExports(); }
  };
  const notesNow = () => readdirSync(join(contentDir, "inbox"), { recursive: true }).map(String).sort().join();
  const stuck = captureNote(contentDir, "a note that is held");
  const there = notesNow();
  check("archiving a note that can't be removed fails and leaves one note", heldFast(stuck.id, () => refused(() => archiveNote(contentDir, stuck.id), Error)) && notesNow() === there);
  check("so does renaming it", heldFast(stuck.id, () => refused(() => updateNote(contentDir, stuck.id, { name: "another-name" }), Error)) && notesNow() === there);
  const putAway = archiveNote(contentDir, captureNote(contentDir, "held in the archive").id);
  const thereToo = notesNow();
  check("and bringing it back", heldFast(putAway, () => refused(() => unarchiveNote(contentDir, putAway), Error)) && notesNow() === thereToo);

  // Somebody else moved the note between its copy and this step: the copy may be the only one, and stays.
  const raced = captureNote(contentDir, "archived twice at once");
  fs.unlinkSync = (file) => { unlink(file); if (String(file) === join(contentDir, ...raced.id.split("/"))) unlink(file); };
  syncBuiltinESMExports();
  let racedTo = "";
  try { racedTo = archiveNote(contentDir, raced.id); } finally { fs.unlinkSync = unlink; syncBuiltinESMExports(); }
  check("a note whose old file is gone by itself keeps its copy", textOf(racedTo).includes("archived twice at once"));

  const alone = captureNote(contentDir, "moved by one at a time");
  const thereYet = notesNow();
  const whileHeld = withStoreWrite(stateDirOf(contentDir), "task", () => [
    () => archiveNote(contentDir, alone.id), () => updateNote(contentDir, alone.id, { name: "another" }), () => unarchiveNote(contentDir, racedTo),
  ].map((go) => refused(go, StoreBusyError)));
  check("a note is archived, renamed and brought back by one process at a time", whileHeld.every(Boolean) && notesNow() === thereYet);

  const two = [{ fields: { title: "First of the held note" } }, { fields: { title: "Second of the held note" } }];
  const tasksBefore = store.list().length;
  const firstTry = heldFast(stuck.id, () => triageNote(store, contentDir, stuck.id, two));
  check("a note that can't be removed: its tasks are made, and the answer says that it is still there", firstTry.tasks.length === 2 && /still in the Inbox.*EPERM/.test(firstTry.warning ?? "") && listNotes(contentDir).some((n) => n.id === stuck.id), JSON.stringify(firstTry.warning));
  const secondTry = heldFast(stuck.id, () => triageNote(store, contentDir, stuck.id, two));
  check("a second try makes no second tasks", store.list().length === tasksBefore + 2 && secondTry.repeated === true && Boolean(secondTry.warning), String(store.list().length - tasksBefore));
  unlink(join(contentDir, "tasks", readdirSync(join(contentDir, "tasks")).find((f) => f.startsWith(`${firstTry.tasks[1].id}-`) || f === `${firstTry.tasks[1].id}.md`)!));
  const lastTry = triageNote(store, contentDir, stuck.id, two);
  check("a later try makes only the task that is missing, and the note leaves naming both", !lastTry.warning && !lastTry.repeated && lastTry.tasks.length === 2 && store.list().length === tasksBefore + 2 && lastTry.tasks.every((t) => textOf(lastTry.archivedAs).includes(`- ${t.id}`)), JSON.stringify(lastTry.tasks.map((t) => t.title)));
  writeFileSync(join(contentDir, ...stuck.id.split("/")), `---\ntitle: a note that is held\ncaptured: ${new Date(Date.now() + 1000).toISOString()}\n---\n`);
  check("a later note with the same name gets a task of its own", triageNote(store, contentDir, stuck.id, [two[0]!]).tasks[0]!.id !== lastTry.tasks[0]!.id && store.list().length === tasksBefore + 3);
  const unfinished = join(stateDirOf(contentDir), "triage-unfinished.json");
  check("nothing is written down about a note that has left", !fs.existsSync(unfinished));
  // A task may name another source than its note, and two notes may have names like two copies of one.
  const own = captureNote(contentDir, "Call about the rates");
  const sourced = [{ fields: { title: "With a source of its own", source: "session 42" } }];
  const once = heldFast(own.id, () => triageNote(store, contentDir, own.id, sourced));
  const countOnce = store.list().length;
  check("a task with a source of its own is known, too", heldFast(own.id, () => triageNote(store, contentDir, own.id, sourced)).tasks[0]!.id === once.tasks[0]!.id && store.list().length === countOnce);
  const like = own.id.replace(/\.md$/, "-2.md");
  writeFileSync(join(contentDir, ...like.split("/")), "---\ntitle: Call about something else\n---\n");
  const ofLike = heldFast(like, () => triageNote(store, contentDir, like, [{ fields: { title: "Of the other note" } }]));
  const ofOwn = triageNote(store, contentDir, own.id, sourced);
  check("the task of a note with a similar name is not taken", ofOwn.tasks.map((t) => t.id).join() === once.tasks[0]!.id && !ofOwn.warning);
  check("and that note still knows its own", triageNote(store, contentDir, like, [{ fields: { title: "Of the other note" } }]).tasks[0]!.id === ofLike.tasks[0]!.id && !fs.existsSync(unfinished));

  // The tasks of a note that could not leave are known wherever it goes, and a later note of its name, here one without a time, has its own.
  const byHand = (id: string) => writeFileSync(join(contentDir, ...id.split("/")), "---\ntitle: Written by hand\n---\n");
  const ofHand = [{ fields: { title: "Of the note by hand" } }];
  const halfDone = (id: string) => { byHand(id); return heldFast(id, () => triageNote(store, contentDir, id, ofHand)).tasks[0]!.id; };
  const processed = (id: string) => triageNote(store, contentDir, id, ofHand).tasks[0]!.id;
  const beforeName = halfDone("inbox/old-name.md");
  updateNote(contentDir, "inbox/old-name.md", { name: "new-name" });
  byHand("inbox/old-name.md");
  check("a note that got another name still knows its task", processed("inbox/new-name.md") === beforeName);
  check("and a later note with its old name has its own", processed("inbox/old-name.md") !== beforeName);
  const beforeArchive = halfDone("inbox/put-away.md");
  const awayWith = archiveNote(contentDir, "inbox/put-away.md", { reason: "Done" });
  check("a note that is archived after its task was made names it, and stays with the processed ones", textOf(awayWith).includes(`- ${beforeArchive}`) && refused(() => unarchiveNote(contentDir, awayWith), InboxNoteInvalidError));
  byHand("inbox/put-away.md");
  check("a later note with the name of an archived one has its own task", processed("inbox/put-away.md") !== beforeArchive);
  const beforeTrash = halfDone("inbox/thrown-away.md");
  const thrown = trashNote(contentDir, "inbox/thrown-away.md");
  byHand("inbox/thrown-away.md");
  check("a later note with the name of a deleted one has its own task", processed("inbox/thrown-away.md") !== beforeTrash);
  check("the deleted one is restored with the task it had", processed(restoreNote(contentDir, thrown)) === beforeTrash && !fs.existsSync(unfinished));
  byHand("inbox/one-at-a-time.md");
  const inTrash = trashNote(contentDir, "inbox/one-at-a-time.md");
  byHand("inbox/one-at-a-time.md");
  check("a note is deleted and restored by one process at a time, too", withStoreWrite(stateDirOf(contentDir), "task", () => [() => trashNote(contentDir, "inbox/one-at-a-time.md"), () => restoreNote(contentDir, inTrash)].every((go) => refused(go, StoreBusyError))) && fs.existsSync(join(contentDir, "inbox", "one-at-a-time.md")));
  check("a note that waits for another write says so", whyNotMoved(new StoreBusyError("task")) === "The note is still in the Inbox, because another program is writing tasks or notes now.", whyNotMoved(new StoreBusyError("task")));
  check("only a file of the archive can be brought back", ["inbox/x.md", "inbox/triaged/2026-12/../../../tasks/x.md", "inbox/triaged/../x.md", "tasks/x.md", ""].every((id) => refused(() => unarchiveNote(contentDir, id), InboxNoteNotFoundError)));

  // --- session tracking ---
  const sid = "11111111-2222-3333-4444-555555555555";
  const logged = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  check("session ids from frontmatter: scalar, inline list, block list", JSON.stringify(sessionIdsIn("---\nsession_id: abcdefgh1\n---\n")) === '["abcdefgh1"]' && sessionIdsIn("---\nsession_ids: [abcdefgh1, 'abcdefgh2']\n---\n").length === 2 && sessionIdsIn("---\nsession_ids:\n  - abcdefgh1\n  - abcdefgh2\ntitle: x\n---\n").length === 2);
  check("a trailing comment on session_id is ignored", sessionIdsIn("---\nsession_id: abcdefgh1   # from CLAUDE_CODE_SESSION_ID\n---\n")[0] === "abcdefgh1");
  store.linkSession(tr.tasks[1].id, sid);
  check("linking a session twice keeps one entry", store.linkSession(tr.tasks[1].id, sid).sessions?.length === 1);
  mkdirSync(join(contentDir, "missions", "2026-01-01-alpha", "sessions", "2026-01-02-kickoff"), { recursive: true });
  writeFileSync(join(contentDir, "missions", "2026-01-01-alpha", "sessions", "2026-01-02-kickoff", "summary.md"), `---\ntype: session\nsession_id: ${logged}\n---\n# Kickoff\n`);
  let tracking = sessionTracking(contentDir, stateDir, store.list());
  check("a session on a task is tracked, with the task", isTracked(tracking, sid) && tracking.tasks.get(sid)?.[0].id === tr.tasks[1].id);
  check("a session in a mission log is tracked, with the mission", isTracked(tracking, logged) && tracking.missions.get(logged)?.[0].id === "2026-01-01-alpha");
  // Older logs: the id only as claude_session, in interaction-log.md (no session_id in summary.md).
  const oldKey = "9f9f9f9f-bbbb-cccc-dddd-eeeeeeeeeeee";
  mkdirSync(join(contentDir, "missions", "2026-01-01-alpha", "sessions", "2026-01-06-oldkey"), { recursive: true });
  writeFileSync(join(contentDir, "missions", "2026-01-01-alpha", "sessions", "2026-01-06-oldkey", "summary.md"), "---\ntype: session\n---\n# Old key\n");
  writeFileSync(join(contentDir, "missions", "2026-01-01-alpha", "sessions", "2026-01-06-oldkey", "interaction-log.md"), `---\ntype: interaction-log\nschema: 2\nclaude_session: ${oldKey}\n---\n`);
  check("a session recorded only as claude_session in interaction-log.md is tracked", isTracked(sessionTracking(contentDir, stateDir, store.list()), oldKey));
  check("codex_session and antigravity_session are read too", sessionIdsIn(`---\ncodex_session: ${oldKey}\n---\n`)[0] === oldKey && sessionIdsIn(`---\nantigravity_session: ${oldKey}\n---\n`)[0] === oldKey);
  // A second mission's sessions, and a _template that is not a session.
  const otherLogged = "cdcdcdcd-bbbb-cccc-dddd-eeeeeeeeeeee";
  mkdirSync(join(contentDir, "missions", "2026-01-01-alpha", "sessions", "_template"), { recursive: true });
  writeFileSync(join(contentDir, "missions", "2026-01-01-alpha", "sessions", "_template", "summary.md"), "---\nsession_id: efefefef-bbbb-cccc-dddd-eeeeeeeeeeee\n---\n");
  mkdirSync(join(contentDir, "missions", "2026-01-04-beta", "sessions", "2026-01-05-build"), { recursive: true });
  writeFileSync(join(contentDir, "missions", "2026-01-04-beta", "README.md"), "---\ntype: mission\nstatus: active\n---\n# Beta\n");
  writeFileSync(join(contentDir, "missions", "2026-01-04-beta", "sessions", "2026-01-05-build", "summary.md"), `---\nsession_id: ${otherLogged}\n---\n# Build\n`);
  tracking = sessionTracking(contentDir, stateDir, store.list());
  const otherRef = tracking.missions.get(otherLogged)?.[0];
  check("a second mission's session log is tracked, with that mission", otherRef?.id === "2026-01-04-beta" && otherRef.path === "missions/2026-01-04-beta/sessions/2026-01-05-build", JSON.stringify(otherRef));
  check("a _template session is not a session", !isTracked(tracking, "efefefef-bbbb-cccc-dddd-eeeeeeeeeeee"));
  const links2 = linkChoices(contentDir);
  check("link choices: active missions", links2.find((c) => c.value === "missions/2026-01-04-beta")?.group === "mission", JSON.stringify(links2));
  const am = activeMissions(contentDir);
  check("active missions are listed", am.some((m) => m.slug === "2026-01-01-alpha") && am.some((m) => m.slug === "2026-01-04-beta"));
  const loose = "99999999-8888-7777-6666-555555555555";
  check("any other session is untracked", !isTracked(tracking, loose));
  dismissSession(stateDir, loose, "just a question");
  check("a dismissed session is tracked", isTracked(sessionTracking(contentDir, stateDir, store.list()), loose));
  undismissSession(stateDir, loose);
  check("undismiss puts it back", !isTracked(sessionTracking(contentDir, stateDir, store.list()), loose));
  check("a path is not a session id", (() => { try { dismissSession(stateDir, "../../evil"); return false; } catch { return true; } })());
  // --- decisions queue ---
  const asked = askDecision(stateDir, { question: "Which region first?", options: ["EU", "US"], allow_other: false, asked_by: { kind: "task", ref: tr.tasks[0].id } });
  check("a question is stored with an id and is open", /^Q-/.test(asked.id) && listDecisions(stateDir, { open: true }).some((q) => q.id === asked.id));
  check("a question needs two options", (() => { try { askDecision(stateDir, { question: "Yes?", options: ["only"], asked_by: { kind: "job", ref: "x" } }); return false; } catch (e) { return e instanceof TaskValidationError; } })());
  check("an answer outside the options is refused when other is not allowed", (() => { try { answerDecision(stateDir, asked.id, "APAC"); return false; } catch (e) { return e instanceof TaskValidationError; } })());
  const bodyBefore = store.get(tr.tasks[0].id)!.body;
  const zone = process.env.TZ;
  process.env.TZ = new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Pacific/Pago_Pago"; // a zone whose day is not UTC's now
  const delivered = answerAndDeliver(store, stateDir, asked.id, "EU", "start small");
  const answeredOn = localDate(new Date(delivered.answer!.at));
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  const after = store.get(tr.tasks[0].id)!.body;
  check("answering a task's question writes the answer into its notes", after.startsWith(bodyBefore.trimEnd()) && after.includes("Which region first? -> EU (start small)"), after);
  check("...dated by the local day", answeredOn !== delivered.answer!.at.slice(0, 10) && after.includes(`**Answered ${answeredOn} (`), after);
  check("and marks it delivered", !!delivered.delivered_at && listDecisions(stateDir, { open: true }).every((q) => q.id !== asked.id));
  const free = askDecision(stateDir, { question: "Any notes for the release?", options: ["none", "later"], asked_by: { kind: "session", ref: "abcdefgh-1" } });
  check("free text is accepted when other is allowed", answerDecision(stateDir, free.id, "mention the migration").answer?.choice === "mention the migration");
  check("filters: answered and undelivered, by asker", listDecisions(stateDir, { undelivered: true, asked_by: { kind: "session" } }).map((q) => q.id).join() === free.id);
  const stale = askDecision(stateDir, { question: "Still needed?", options: ["yes", "no"], asked_by: { kind: "job", ref: "x" } });
  withdrawDecision(stateDir, stale.id, "asker moved on");
  check("a withdrawn question leaves the open list", !listDecisions(stateDir, { open: true }).some((q) => q.id === stale.id) && getDecision(stateDir, stale.id)?.answer?.choice === "(asker moved on)");
  check("an unknown or path-like id is not found", getDecision(stateDir, "Q-zzzzzzzz") === null && (() => { try { getDecision(stateDir, "../x"); return false; } catch { return true; } })());
  // --- activity timeline ---
  const acts = readActivity(stateDir, { since: "2000-01-01T00:00:00Z" });
  const kinds = new Set(acts.map((e) => e.kind));
  check("every writer left a line", ["task.created", "task.status", "task.edited", "task.session", "inbox.captured", "inbox.triaged", "inbox.archived", "decision.asked", "decision.answered", "session.dismissed"].every((k) => kinds.has(k)), [...kinds].join(","));
  check("newest first", acts.every((e, i) => i === 0 || acts[i - 1].at >= e.at));
  const ed = store.create({ title: "Collapse me" });
  store.update(ed.id, { priority: "p2" });
  store.update(ed.id, { labels: ["x"] });
  store.update(ed.id, { body: "notes" });
  const edits = readActivity(stateDir, { kinds: ["task.edited"] }).filter((e) => e.ref === ed.id);
  check("a burst of edits to one task reads as one line naming every field", edits.length === 1 && ["priority", "labels", "notes"].every((f) => edits[0].detail?.includes(f)), JSON.stringify(edits));
  const dated = store.create({ title: "Move me", due: "2026-12-20" });
  store.update(dated.id, { due: "2026-12-22" });
  store.update(dated.id, { due: "2026-12-24", body: "why" });
  store.update(dated.id, { priority: "p2" });
  const undated = store.create({ title: "No longer due", due: "2026-12-20" });
  store.update(undated.id, { due: null });
  // Typed into the file by hand.
  const [soon, later] = ["Due soon", "Due later"].map((title) => store.create({ title, due: "2026-12-20" }));
  const soonFile = join(contentDir, soon.path);
  writeFileSync(soonFile, readFileSync(soonFile, "utf8").replace("due: 2026-12-20", "due: soon"));
  store.update(soon.id, { due: "2026-12-28" });
  const month = join(stateDir, "activity", `${new Date().toISOString().slice(0, 7)}.jsonl`);
  const line = (from: unknown, to: unknown) => `${JSON.stringify({ at: new Date().toISOString(), kind: "task.edited", ref: later.id, detail: "due", due: { from, to } })}\n`;
  writeFileSync(month, line("2026-12-20", "2026-02-30"), { flag: "a" });
  // Two edits of one millisecond: the later line is the newer one.
  const twice = store.create({ title: "Moved twice at once", due: "2026-12-20" }), moment = new Date().toISOString();
  for (const [from, to] of [["2026-12-20", "2026-12-22"], ["2026-12-22", "2026-12-24"]]) writeFileSync(month, `${JSON.stringify({ at: moment, kind: "task.edited", ref: twice.id, detail: "due", due: { from, to } })}\n`, { flag: "a" });
  const moves = readActivity(stateDir, { kinds: ["task.edited"] });
  const dueOf = (ref: string) => JSON.stringify(moves.find((e) => e.ref === ref)?.due);
  check("a line says where a due date moved, over a burst from the first to the last", dueOf(dated.id) === '{"from":"2026-12-20","to":"2026-12-24"}' && dueOf(undated.id) === '{"from":"2026-12-20","to":null}', `${dueOf(dated.id)} ${dueOf(undated.id)}`);
  check("two edits of one moment are joined in the order of their lines", dueOf(twice.id) === '{"from":"2026-12-20","to":"2026-12-24"}', dueOf(twice.id));
  check("a line of an edit that left the due date alone says nothing of it", !("due" in edits[0]));
  check("a due date that is no day is not in a line, nor read from one", !readFileSync(month, "utf8").includes('"soon"') && [soon, later].every(({ id }) => { const e = moves.find((m) => m.ref === id); return e?.detail === "due" && !("due" in e); }), `${dueOf(soon.id)} ${dueOf(later.id)}`);
  writeFileSync(join(stateDir, "activity", `${new Date().toISOString().slice(0, 7)}.jsonl`), "not json\n", { flag: "a" });
  check("a torn line is skipped, not fatal", readActivity(stateDir).length > 0);
  check("kind filter", readActivity(stateDir, { kinds: ["decision."] }).every((e) => e.kind.startsWith("decision.")));
  await Promise.all([
    withActivityActor("codex", async () => {
      await new Promise((r) => setTimeout(r, 15));
      store.create({ title: "Scoped codex task" });
    }),
    withActivityActor("antigravity", async () => {
      await new Promise((r) => setTimeout(r, 5));
      store.create({ title: "Scoped agy task" });
    }),
  ]);
  const scopedActs = readActivity(stateDir, { kinds: ["task.created"] });
  check(
    "withActivityActor isolates concurrent async actors",
    scopedActs.find((e) => e.title.includes("Scoped codex task"))?.actor === "codex" &&
      scopedActs.find((e) => e.title.includes("Scoped agy task"))?.actor === "antigravity",
    JSON.stringify(scopedActs.slice(0, 4)),
  );
  // --- snapshot brief ---
  for (let i = 0; i < 40; i++) store.create({ title: `Bulk task number ${i} with a fairly long title to fill the brief`, due: "2000-01-01" });
  const bigBrief = buildBrief({ tasks: store.list(), decisions: listDecisions(stateDir, { open: true }), missions: activeMissions(contentDir), jobs: null, paused: null, untracked: null, needsYou: null, source: "files only" });
  check("the brief stays within about 600 tokens", bigBrief.length <= BRIEF_MAX_CHARS, String(bigBrief.length));
  check("what could not be read is named, not left out", bigBrief.includes("Health unknown") && bigBrief.includes("Other items: unknown"));
  check("overdue tasks lead, capped with a count of the rest", bigBrief.indexOf("Overdue:") < bigBrief.indexOf("## Needs you") && /and \d+ more/.test(bigBrief));
  const fullBrief = buildBrief({ tasks: [], decisions: [], missions: activeMissions(contentDir), jobs: [{ name: "ci-sync", enabled: true, failing: 3, late: false, lastStatus: "failed" }], paused: true, untracked: { count: 2, labels: ["fix the build"] }, needsYou: [], source: "dashboard" });
  check("jobs, pause, sessions and missions show when known", fullBrief.includes("PAUSED") && fullBrief.includes("ci-sync: failed 3 runs in a row") && fullBrief.includes("2 untracked") && fullBrief.includes("[2026-01-01-alpha]") && fullBrief.includes("[2026-01-04-beta]"), fullBrief);
  // --- busy day: every section survives and the whole stays inside the budget ---
  const busyWs = mkdtempSync(join(tmpdir(), "dodd-brief-busy-"));
  try {
    const bc = join(busyWs, "content");
    const bs = join(busyWs, ".dodd");
    seedBusyWorkspace(bc, bs);
    const footerLast = (t: string, from: string) => new RegExp(`\\n\\(${from}[^\\n]*\\)$`).test(t);
    const dash = buildBrief(busyBriefInput(bc, bs, "dashboard"));
    check("a multiline decision option stays on its own row", dash.split("\n").filter((l) => l === "## Jobs").length === 1 && dash.includes("Keep ## Jobs"), dash);
    check("busy day, dashboard: within the 3000 budget with the footer last", dash.length <= BRIEF_MAX_CHARS && footerLast(dash, "from the dashboard"), String(dash.length));
    check("busy day, dashboard: jobs, sessions and missions survive 40 overdue tasks", dash.includes("sync-job-3: failed 4 runs in a row") && dash.includes("sync-job-5: late") && dash.includes("6 untracked this week") && dash.includes("## Active missions (7)") && /- Mission \d: /.test(dash), dash);
    const room = BRIEF_MAX_CHARS - 200; // a caller's tighter budget
    const extras = ["Roadmaps: 3 active, 2 waiting on you -> /roadmaps", `Pack: ${"x".repeat(300)}`];
    const tight = buildBrief({ ...busyBriefInput(bc, bs, "dashboard"), extras, maxChars: room });
    check("busy day with optional summaries: inside the budget, a long summary clipped", tight.length <= room && tight.includes("Roadmaps: 3 active, 2 waiting on you -> /roadmaps") && tight.includes("Pack: ") && !tight.includes("x".repeat(160)), String(tight.length));
    check("busy day with optional summaries: jobs, sessions and missions still show", tight.includes("sync-job-3: failed 4 runs in a row") && tight.includes("6 untracked") && tight.includes("## Active missions (7)") && tight.indexOf("Roadmaps:") < tight.lastIndexOf("(from the dashboard"), tight);
    const files = buildBrief({ ...busyBriefInput(bc, bs, "files"), extras: ["Pack: 2 need attention -> /packs/example"] });
    check("busy day, files only: inside the budget, names what is unknown, keeps missions and the summary line", files.length <= BRIEF_MAX_CHARS && files.includes("Health unknown") && files.includes("Other items: unknown") && files.includes("## Sessions\nUnknown: the dashboard could not be reached") && files.includes("## Active missions (7)") && files.includes("\nPack: 2 need attention") && footerLast(files, "from the workspace files; the dashboard could not be reached"), files);
    const unreadBrief = buildBrief({ ...busyBriefInput(bc, bs, "dashboard"), tasks: [], decisions: [], unread: ["tasks", "decisions"], source: "from the dashboard; could not read: tasks" });
    check("tasks and questions that could not be read are unknown, not 'nothing'", unreadBrief.includes("Tasks unknown") && unreadBrief.includes("Questions waiting for an answer: unknown") && !unreadBrief.includes("Nothing open"), unreadBrief);
    const unreadDashboard = buildBrief({ ...busyBriefInput(bc, bs, "dashboard"), jobs: null, untracked: null });
    check("dashboard read failures are not reported as an unreachable dashboard", unreadDashboard.includes("job data could not be read") && unreadDashboard.includes("untracked sessions could not be read") && !unreadDashboard.includes("dashboard could not be reached"), unreadDashboard);
    check("a budget smaller than the footer stays within the cap", buildBrief({ ...busyBriefInput(bc, bs, "dashboard"), source: "x".repeat(400), maxChars: 80 }).length <= 80);
    const tiny = buildBrief({ ...busyBriefInput(bc, bs, "dashboard"), maxChars: 700 });
    check("a very small budget holds: counts only, inside it, footer kept", tiny.length <= 700 && tiny.includes("Overdue: 40") && footerLast(tiny, "from the dashboard"), tiny);
  } finally {
    rmSync(busyWs, { recursive: true, force: true });
  }
  // --- shared count selectors: a count is the records its scope lists, on every surface ---
  {
    const day = "2026-12-06";
    let n = 0;
    const mk = (f: Partial<Task> & { title: string }): Task =>
      ({ id: `T-${String(9000 + ++n)}`, status: "todo", owner: "me", body: "", created: "2026-12-01T00:00:00Z", updated: "2026-12-01T00:00:00Z", ...f }) as unknown as Task;
    // The cases the old code paths counted differently: a late task that is waiting (Today left it out, the brief
    // counted it), a late task in progress (the brief listed it only as overdue, so "in progress" missed it), a
    // task in progress and due today, a blocked task, an AI task with a brief, a project with a finished task.
    const lateWaiting = mk({ title: "late waiting", status: "waiting", category: "waiting", due: "2026-12-01", waiting_on: "legal", project: "OPS" });
    const lateDoing = mk({ title: "late doing", status: "doing", category: "active", due: "2026-12-02", project: "OPS" });
    const doingToday = mk({ title: "doing today", status: "doing", category: "active", due: day, project: "WEB" });
    const blockedSoon = mk({ title: "blocked soon", status: "blocked", category: "blocked", due: "2026-12-08", project: "WEB" });
    const readyAi = mk({ title: "ready ai", owner: "ai", body: "## Brief\nDo it.", due: "2026-12-04", project: "WEB" });
    const plain = mk({ title: "plain", scheduled: "2026-12-05" });
    const doneOps = mk({ title: "finished", status: "done", category: "closed", due: "2026-11-01", project: "OPS" });
    const fx = [lateWaiting, lateDoing, doingToday, blockedSoon, readyAi, plain, doneOps];
    const ids = (ts: Task[]) => ts.map((t) => t.title).sort().join(",");
    check("selectors: overdue counts every open late task, workable leaves out waiting and blocked", ids(selectScope(fx, "overdue", day)) === "late doing,late waiting,ready ai" && ids(selectScope(fx, "overdue-workable", day)) === "late doing,ready ai");
    check("selectors: in progress is every started task, late or due today included", ids(selectScope(fx, "in-progress", day)) === "doing today,late doing");
    check("selectors: due this week leaves out waiting and blocked and what is late", ids(selectScope(fx, "due-week", day)) === "doing today");
    check("selectors: due today, waiting, blocked, planned, ready", ids(selectScope(fx, "due-today", day)) === "doing today" && ids(selectScope(fx, "waiting", day)) === "late waiting" && ids(selectScope(fx, "blocked", day)) === "blocked soon" && ids(selectScope(fx, "planned", day)) === "plain" && ids(selectScope(fx, "ready", day)) === "ready ai");
    check("selectors: overdue and ready overlap", ids(selectScope(fx, "overdue-ready", day)) === "ready ai");
    check("selectors: a closed task is in no scope", WORK_SCOPES.every((sc) => !selectScope(fx, sc, day).includes(doneOps)));
    const counts = workCounts(fx, day);
    check("selectors: every workCounts number is its scope's count", counts.open === 6 && counts.overdue === 3 && counts.overdueWorkable === 2 && counts.dueToday === 1 && counts.dueWeek === 1 && counts.inProgress === 2 && counts.waiting === 1 && counts.blocked === 1 && counts.planned === 1 && counts.ready === 1, JSON.stringify(counts));
    check("selectors: open per project counts open tasks only, no project last as null", JSON.stringify(projectCounts(fx, "open", day)) === JSON.stringify([{ project: "WEB", count: 3 }, { project: "OPS", count: 2 }, { project: null, count: 1 }]), JSON.stringify(projectCounts(fx, "open", day)));
    {
      // One project resolver for every count and filter: a label APP absorbed as an alias (OLDAPP) counts and
      // lists under APP; a project literally named "none" is not the unfiled tasks; a broken identity merges nothing.
      const appSettings = { ...DEFAULT_SETTINGS, projects: [{ key: "APP", name: "App", aliases: ["OLDAPP"] }] } as unknown as LoadedSettings;
      const px = [mk({ title: "app", project: "APP" }), mk({ title: "old app", project: "OLDAPP" }), mk({ title: "named none", project: "none" }), mk({ title: "unfiled" })];
      const resolve = projectResolver(appSettings);
      const rows = (of?: (s: string | null | undefined) => string | null) => JSON.stringify(projectCounts(px, "open", day, of));
      check("project counts: an alias counts under its project's key", rows(resolve) === JSON.stringify([{ project: "APP", count: 2 }, { project: "none", count: 1 }, { project: null, count: 1 }]), rows(resolve));
      check("project filter: APP lists the alias's tasks too, and the alias name finds the same set", ids(px.filter((t) => inProject(t, { project: "APP" }, resolve))) === "app,old app" && ids(px.filter((t) => inProject(t, { project: "oldapp" }, resolve))) === "app,old app");
      check("project filter: unfiled is only the tasks with no project; a project named none is a project", ids(px.filter((t) => inProject(t, { unfiled: true }, resolve))) === "unfiled" && ids(px.filter((t) => inProject(t, { project: "none" }, resolve))) === "named none");
      check("project links: unfiled is its own parameter", scopeHref("open", { unfiled: true }) === "/tasks?view=list&scope=open&unfiled=1" && scopeHref("open", { project: "none" }) === "/tasks?view=list&scope=open&project=none");
      const choices = projectChoices(contentDir, px as Task[], appSettings);
      check("project choices: the alias is folded into its project, with its open count", JSON.stringify(choices.map((c) => [c.value, c.open, c.labels ?? []])) === JSON.stringify([["APP", 2, ["OLDAPP"]], ["none", 1, []]]), JSON.stringify(choices));
      check("project choices give the browser the same resolver", rows(projectKeyOfChoices(choices)) === rows(resolve));
      const broken = { ...appSettings, manifestIssues: { invalid: [{ file: "projects/app/project.yaml", keys: ["APP"], names: [], aliases: ["OLDAPP"], identityIncomplete: false }], canonicalKeys: [], stableKeys: [] } } as unknown as LoadedSettings;
      check("project counts: a label whose project identity is broken stays as stored", rows(projectResolver(broken)) === JSON.stringify([{ project: "APP", count: 1 }, { project: "none", count: 1 }, { project: "OLDAPP", count: 1 }, { project: null, count: 1 }]), rows(projectResolver(broken)));
      const pb = buildBrief({ now: new Date(2026, 11, 6, 12), tasks: px as Task[], decisions: [], missions: [], jobs: null, paused: null, untracked: null, needsYou: null, source: "test", projectOf: resolve });
      check("the brief's open-by-project line keeps a project named none apart from the unfiled tasks", /Open by project: APP 2, none 1, \(no project\) 1/.test(pb), pb);
    }
    check("selectors: a scope's link opens the list that holds exactly its records", scopeHref("in-progress") === "/tasks?view=list&scope=in-progress" && scopeHref("open", { project: "OPS", owner: "ai" }) === "/tasks?view=list&scope=open&project=OPS&owner=ai");
    check("selectors: an answered question is not open", selectOpenQuestions([{ answer: undefined }, { answer: { choice: "x", at: "t" } }]).length === 1);
    // The brief states the same numbers, group by group.
    const text = buildBrief({ now: new Date(2026, 11, 6, 12), tasks: fx, decisions: [], missions: [], jobs: null, paused: null, untracked: null, needsYou: null, source: "test" });
    const stated = (label: string) => Number(new RegExp(`(^|; )${label}: ([0-9]+)`, "m").exec(text)?.[2] ?? NaN);
    check("the brief's counts are the scopes' counts", stated("Overdue") === counts.overdue && stated("Due today") === counts.dueToday && stated("In progress") === counts.inProgress && stated("Planned for today") === counts.planned && stated("Ready for an agent") === counts.ready && stated("Waiting") === counts.waiting && stated("Blocked") === counts.blocked, text);
    check("the brief shows a task in two scopes once and says so", /In progress: 2 \(2 listed above\)/.test(text) && text.split("late doing").length === 2, text);
    {
      // Only a waiting task is planned today: nothing you can work on is, so the brief still suggests what is next.
      const quiet = [mk({ title: "planned waiting", status: "waiting", category: "waiting", scheduled: day, waiting_on: "legal" }), mk({ title: "next up" })];
      const qb = buildBrief({ now: new Date(2026, 11, 6, 12), tasks: quiet, decisions: [], missions: [], jobs: null, paused: null, untracked: null, needsYou: null, source: "test" });
      check("a waiting task planned today does not hide Up next", qb.includes("Planned for today: 1") && /Up next:\n- .*next up/.test(qb), qb);
    }
    // A handoff names the next action: the session's presence note, surfaced in the brief.
    const presState = join(busyWs, "presence-state");
    mkdirSync(presState, { recursive: true });
    const sidA = "11111111-2222-3333-4444-555555555555";
    const sidB = "66666666-7777-8888-9999-000000000000";
    setPresenceNote(presState, sidA, { doing: "Wiring the roadmap page", next: "Run the roadmap selftest, then open the PR", task: "T-0042" });
    setPresenceNote(presState, sidB, { doing: "Reading" }, { harness: "codex" }); // no next action: not listed
    // A hand-edited or foreign record whose next line is a number: skipped, never a crash of the whole brief.
    const sidC = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    setPresenceNote(presState, sidC, { doing: "Odd record", next: "placeholder" });
    const cFile = join(presState, "presence", `${sidC}.json`);
    const cRec = JSON.parse(readFileSync(cFile, "utf8"));
    writeFileSync(cFile, JSON.stringify({ ...cRec, note: { ...cRec.note, next: 42 } }));
    let nextActions: ReturnType<typeof presenceNextActions> = [];
    let threw = "";
    try {
      nextActions = presenceNextActions(presState);
    } catch (e) {
      threw = String(e);
    }
    check("a presence record with a numeric next line is skipped, not thrown", !threw && !nextActions.some((n) => n.session === "aaaaaaaa"), threw);
    check("presence next actions list only sessions that left one, with their task", nextActions.length === 1 && nextActions[0].session === "11111111" && nextActions[0].task === "T-0042" && nextActions[0].next.startsWith("Run the roadmap selftest"), JSON.stringify(nextActions));
    const withNext = buildBrief({ now: new Date(2026, 11, 6, 12), tasks: fx, decisions: [], missions: [], jobs: null, paused: null, untracked: null, needsYou: null, nextActions, source: "test" });
    check("the brief names the next action, its task and session", withNext.includes("## Next actions (1)") && withNext.includes("- T-0042 Run the roadmap selftest, then open the PR (session 11111111,"), withNext);
    check("the brief has no next-actions section when none was left", !text.includes("Next actions"));
    const tinyNext = buildBrief({ now: new Date(2026, 11, 6, 12), tasks: fx, decisions: [], missions: [], jobs: null, paused: null, untracked: null, needsYou: null, nextActions, maxChars: 330, source: "t" });
    check("a tiny budget keeps the next-actions count, inside the budget", tinyNext.length <= 330 && tinyNext.includes("## Next actions (1)"), tinyNext);
    check("the brief names open tasks per project", /Open by project: WEB 3, OPS 2, \(no project\) 1/.test(text), text);
  }
  check("no temp files left behind", ![...readdirSync(join(contentDir, "tasks")), ...readdirSync(join(contentDir, "inbox"))].some((f) => f.endsWith(".tmp")));
} finally {
  rmSync(ws, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} tasks checks passed`);
process.exit(pass === total ? 0 : 1);
