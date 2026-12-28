// @selftest react-server
// Self-test: what the Health page reads (lib/pages/health.ts), over a made-up workspace (e2e/fixtures/health.mjs).
//   - a check that found something has a row in its group, one that found nothing has none, and the items come with the open check only;
//   - each source is broken once (missing, damaged, not allowed) while the dashboard runs: only a missing one is empty, every other one
//     is named with the checks it concerns, the other rows stay, and the next read after the repair is right again;
//   - opening the page and a check writes nothing, and no full path leaves the server.
// Run: node --conditions=react-server --import tsx scripts/health-page.selftest.ts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { ATLAS, put, REPORT, WRONG, writeHealth, writeSound } from "../e2e/fixtures/health.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-health-page-")));
const ws = path.join(root, "ws");
process.env.DODD_HOME = ws;
process.env.DODD_SCHEDULER = "0";
delete process.env.DODD_WORKSPACE;
delete process.env.DODD_STAGING;
for (const name of ["HOME", "USERPROFILE", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"]) {
  process.env[name] = path.join(root, "homes", name);
  fs.mkdirSync(process.env[name]!, { recursive: true });
}
/** Rights that hold: not for root, and not on Windows. */
const RIGHTS = process.platform !== "win32" && process.getuid?.() !== 0;
// Node's watcher of a folder tree throws from an event of its own when a folder in it is locked. Next's server lives on, as this does.
process.on("uncaughtException", (err: NodeJS.ErrnoException) => {
  if (err.syscall === "lstat" && err.stack?.includes("recursive_watch")) return;
  console.error(err);
  process.exit(1);
});

const GROUPS: Record<string, string> = { "needs-you": "Needs you", agents: "Agents can fix", info: "For information" };
const at = (rel: string) => path.join(ws, rel);
/** Every file with its time and size, but for the cache of the parsed lessons (@dodd/lessons writes that on any read of them). */
const tree = () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory() && e.name !== "index.json").map((e) => {
  const file = path.join(e.parentPath, e.name);
  const { mtimeMs, size } = fs.lstatSync(file);
  return `${path.relative(root, file)} ${mtimeMs} ${size}`;
}).sort();
/** The watcher hears of a change a moment later. */
const heard = () => new Promise((resolve) => setTimeout(resolve, 80));

async function main() {
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  writeHealth(ws, path.join(root, "outside"));
  const { loadHealthPage, loadHealthProblem } = await import("../lib/pages/health");
  const { bumpContentGeneration, closeContentWatchers } = await import("../lib/content-watch");
  const { getContentHealth } = await import("../lib/data/content-health");
  let passed = 0;
  const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`OK   ${name}`); };
  const load = async () => {
    const view = await loadHealthPage();
    assert.equal(view.error, undefined);
    assert.ok(!JSON.stringify(view).includes(path.basename(root)), "no full path");
    return view;
  };
  /** "3", "3+" (there may be more), "–" (it could not run), by the check. */
  const said = ({ rows }: Awaited<ReturnType<typeof load>>) => Object.fromEntries(rows.map((r) => [r.id, `${r.count ?? "–"}${r.incomplete ? "+" : ""}`]));

  const before = tree();
  const first = await load();
  const sound = said(first);
  await check("a check that found something has a row in its group, with the number", () => {
    assert.deepEqual(first.rows.map((r) => [GROUPS[r.group], r.title, r.count]), WRONG);
    assert.deepEqual([first.partial, first.rows.filter((r) => r.incomplete)], [[], []]);
    assert.ok(!("items" in first.rows[0]!), "the list sends no items");
  });

  await check("the open check says what it means, who fixes it and what is affected", async () => {
    const reports = await loadHealthProblem("reports-unread");
    assert.deepEqual([reports.count, reports.more, reports.items.map((i) => i.title)], [3, 0, ["Backup report", "Daily brief for NOVA", "Weekly review of ATLAS"]], "the oldest first");
    assert.match(reports.fixes, /^You /);
    const types = await Promise.all(["reports-unread", "lessons", "mission-status", "inbox-old", "roadmaps", "project-files"].map(async (id) => (await loadHealthProblem(id)).items[0]!.type));
    assert.deepEqual(types, ["Report", "Lesson", "Mission", "Note", "Roadmap", "Project"], "each says what kind of record it is");
    assert.ok(reports.items.every((i) => i.href?.startsWith("/library?item=ops-runs") && i.since));
    assert.deepEqual((await loadHealthProblem("wiki-links")).items.map((i) => i.detail), ["[[orbit-plan]] names no page", "[[helix-plan]] names no page"]);
    for (const { id, count } of first.rows) assert.equal((await loadHealthProblem(id)).items.length, count, id);
    for (const none of ["", "nothing", "constructor"]) assert.equal((await loadHealthProblem(none)).missing, true, `"${none}" is no check`);
  });

  await check("opening the page and a check writes nothing", () => assert.deepEqual(tree(), before));

  /** Breaks one source, reads, repairs it, reads again. `rows`: what changes; undefined is a row that goes. `named`: the source in the alert. */
  async function broken(name: string, breaks: () => void, repair: () => void, rows: Record<string, string | undefined>, named: RegExp | null) {
    await check(name, async () => {
      breaks();
      try {
        await heard();
        const view = await load();
        const expected = Object.fromEntries(Object.entries({ ...sound, ...rows }).filter(([, v]) => v !== undefined));
        const got = said(view);
        assert.deepEqual(Object.fromEntries(Object.entries(got).sort()), Object.fromEntries(Object.entries(expected).sort()), JSON.stringify(view.partial));
        if (!named) assert.deepEqual(view.partial, [], "what is missing is no fault");
        else {
          assert.ok(view.partial.length && view.partial.every((p) => named.test(`${p.name}: ${p.reason}`)), JSON.stringify(view.partial));
          // Each row that says so is named with it, and the open check says why.
          for (const row of view.rows.filter((r) => r.count === null || r.incomplete)) {
            assert.ok(view.partial.some((p) => new RegExp(`${row.count === null ? "Could not run" : "May be incomplete"}: [^.]*${row.title}`).test(p.reason)), row.title);
            const open = await loadHealthProblem(row.id);
            assert.ok(open.partial.length && open.count === row.count && open.incomplete === row.incomplete, row.title);
          }
        }
      } finally {
        repair();
      }
      await heard();
      const after = await load();
      assert.deepEqual([said(after), after.partial], [sound, []], "right again after the repair");
    });
  }
  const written = (rel: string, text: string) => {
    const was = fs.existsSync(at(rel)) ? fs.readFileSync(at(rel), "utf8") : null;
    return [() => put(ws, rel, text), () => (was === null ? fs.rmSync(at(rel)) : fs.writeFileSync(at(rel), was))] as const;
  };
  const moved = (rel: string) => [() => fs.renameSync(at(rel), path.join(root, "away")), () => fs.renameSync(path.join(root, "away"), at(rel))] as const;
  const locked = (rel: string, mode: number) => {
    const was = fs.statSync(at(rel)).mode;
    return [() => fs.chmodSync(at(rel), mode), () => fs.chmodSync(at(rel), was)] as const;
  };
  /** A file where the folder belongs. */
  const replaced = (rel: string) => {
    const [away, back] = moved(rel);
    return [() => { away(); fs.writeFileSync(at(rel), "a file\n"); }, () => { fs.rmSync(at(rel)); back(); }] as const;
  };

  // The folders. `gone`: the rows without it. `own`: the checks that can't run when it can't be read, besides the two for links.
  const links = { "wiki-links": "–", "file-links": "–" };
  const none = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, "–"]));
  // An approved lesson is served from its approval, so its age is still known without the file.
  const FOLDERS: [folder: string, gone: Record<string, string | undefined>, own: Record<string, string>][] = [
    ["missions", { "wiki-links": undefined, "file-links": undefined, "mission-status": undefined, "session-logs": undefined }, none("mission-status", "session-logs")],
    ["vault", { "vault-sources": undefined, "known-issues": undefined, lessons: undefined }, none("vault-sources", "known-issues", "lessons-unverified", "lessons")],
    ["ops-runs", { "reports-unread": undefined }, none("reports-unread")],
    ["inbox", { "inbox-old": undefined }, none("inbox-old")],
    ["roadmaps", { roadmaps: undefined }, none("roadmaps")],
    ["tasks", {}, none("roadmaps")],
    ["projects", { "project-files": undefined }, { ...none("project-files"), activation: "1+" }],
  ];
  for (const [folder, gone, own] of FOLDERS) {
    const rel = `content/${folder}`;
    await broken(`${folder}: missing`, ...moved(rel), gone, null);
    await broken(`${folder}: a file in its place`, ...replaced(rel), { ...links, ...own }, new RegExp(`content/(${folder}|vault)\\b`));
    if (RIGHTS) await broken(`${folder}: not allowed`, ...locked(rel, 0), { ...links, ...own }, new RegExp(`content/(${folder}|vault)\\b`));
  }

  await check("another folder in the place of one is seen at once, also on a drive whose file numbers need all 64 bits", async () => {
    const numbers = new Map<bigint, bigint>(), disk = fs as unknown as { statSync: (file: fs.PathLike, o?: { bigint?: boolean }) => { ino: bigint | number } | undefined }, real = disk.statSync;
    disk.statSync = (file, o) => {
      const stat = real(file, o);
      if (!stat) return stat;
      const ino = real(file, { ...o, bigint: true })!.ino as bigint;
      if (!numbers.has(ino)) numbers.set(ino, 2n ** 62n + BigInt(numbers.size)); // as plain numbers they are all the same
      // The change date stands still: off Windows it is in the key too, and would tell the two folders apart by itself.
      return Object.assign(stat, { ino: o?.bigint ? numbers.get(ino) : Number(numbers.get(ino)) }, o?.bigint ? { ctimeNs: 0n } : { ctimeMs: 0 });
    };
    const [away, back] = moved("content/inbox");
    // The watcher says nothing: it follows a folder that is moved.
    const watched = fs as unknown as { watch: unknown }, watch = watched.watch;
    closeContentWatchers();
    watched.watch = () => Object.assign(new EventEmitter(), { close() {} });
    try {
      assert.deepEqual(said(await load()), sound);
      away();
      fs.mkdirSync(at("content/inbox"));
      assert.equal(said(await load())["inbox-old"], undefined, "the empty folder's answer");
    } finally {
      disk.statSync = real;
      if (fs.existsSync(path.join(root, "away"))) { fs.rmdirSync(at("content/inbox")); back(); }
      closeContentWatchers();
      watched.watch = watch;
    }
    await heard();
    assert.deepEqual(said(await load()), sound);
  });

  // A folder whose names can be listed while its files can't be reached: no check that reads it says "all is well" or a whole number.
  if (RIGHTS) for (const [folder, , own] of FOLDERS) {
    await check(`${folder}: its files can't be reached`, async () => {
      const [lock, open] = locked(`content/${folder}`, 0o444);
      lock();
      try {
        await heard();
        const view = await load();
        const got = said(view);
        assert.ok(view.partial.length, "it is named");
        for (const id of Object.keys(own)) assert.match(got[id] ?? "no row", /^(–|\d+\+)$/, id);
        for (const id of Object.keys(sound)) if (!(id in own) && !(id in links)) assert.equal(got[id], sound[id], id);
      } finally {
        open();
      }
      await heard();
      const after = await load();
      assert.deepEqual([said(after), after.partial], [sound, []], "right again after the repair");
    });
  }

  // One deeper down: Retry finds it (POST /api/library/events), and that it can be read again is seen without that.
  if (RIGHTS) await check("the folder of one mission: not allowed", async () => {
    const [lock, open] = locked(path.posix.dirname(ATLAS), 0);
    lock();
    try {
      bumpContentGeneration();
      await heard();
      assert.match((await load()).partial.map((p) => `${p.name}: ${p.reason}`).join(), /^atlas-payments: content\/missions\/atlas-payments: This folder can't be read\./);
    } finally {
      open();
    }
    await heard();
    const after = await load();
    assert.deepEqual([said(after), after.partial], [sound, []], "right again after the repair");
  });

  // What the checks find is kept for later requests: half from before and half from after would stay on the page without a word.
  if (RIGHTS) await check("a folder that opens while the checks run: they are all from one moment", async () => {
    const [lock, open] = locked("content/missions", 0);
    let reading: ReturnType<typeof getContentHealth> | undefined;
    lock();
    try {
      bumpContentGeneration();
      await heard();
      reading = getContentHealth();
    } finally {
      open();
    }
    const { missionProblems, sessionGaps } = await reading;
    assert.deepEqual([missionProblems.length, sessionGaps.length], [0, 0], "nothing of the missions, as it was when they began");
    const after = await load();
    assert.deepEqual([said(after), after.partial], [sound, []], "right again on the next read");
  });

  await check("a session with a damaged summary is counted in the sentence, and its folder is in the fold", async () => {
    const rel = "content/missions/nova-search/sessions/2026-01-05-search-index/summary.md";
    put(ws, rel, "---\ntitle: [\n---\nText, and [[verge-plan]].\n");
    await heard();
    try {
      const { partial } = await load();
      assert.deepEqual(partial.map((p) => [p.name, p.said]), [["2026-01-05-search-index", "1 session log"]]);
      assert.match(partial[0]!.reason, /^content\/missions\/nova-search\/sessions\/2026-01-05-search-index: The front matter of this file is damaged\./);
      assert.ok((await loadHealthProblem("wiki-links")).items.some((i) => i.title === "2026-01-05-search-index"));
    } finally {
      fs.rmSync(path.dirname(at(rel)), { recursive: true });
    }
    await heard();
    assert.deepEqual(said(await load()), sound);
  });

  await check("several session logs are counted together, a log is read again when only its text changed, and what lies outside content/ has a word", async () => {
    const logs = ["2026-01-06-one", "2026-01-07-two"].map((name) => `content/missions/nova-search/sessions/${name}/summary.md`);
    for (const rel of logs) put(ws, rel, "---\ntitle: [\n---\nText.\n");
    await heard();
    const { partial } = await load();
    assert.deepEqual([...new Set(partial.map((p) => p.said))], ["2 session logs"]);
    assert.deepEqual(partial.map((p) => p.reason.split(" front matter")[0]), logs.map((rel) => `${path.posix.dirname(rel)}: The`), "each has a line of its own in the fold");
    // The same length and the same date.
    const log = at(logs[0]!), lean = (title: string) => `---\nschema: 3\ntitle: ${title}\n---\n`;
    const wrong = async () => (await loadHealthProblem("session-logs")).items.map((i) => i.detail).join();
    put(ws, logs[0]!, `${lean("One")}\n\`\`\`yaml\na: [\n\`\`\`\n`);
    await heard();
    const was = fs.statSync(log);
    assert.match(await wrong(), /does not parse/);
    fs.writeFileSync(log, fs.readFileSync(log, "utf8").replace("a: [", "a: 1"));
    fs.utimesSync(log, was.atime, was.mtime);
    await heard();
    assert.doesNotMatch(await wrong(), /does not parse/);
    for (const rel of logs) fs.rmSync(path.dirname(at(rel)), { recursive: true });
    // A file where the folder with the skills belongs.
    fs.rmSync(at(".agents"), { recursive: true, force: true });
    put(ws, ".agents/skills", "a file\n");
    await heard();
    assert.deepEqual((await load()).partial.map((p) => [p.name, p.reason.split(". ")[0]]), [["Skills of .agents", ".agents/skills: This folder can't be read"]]);
    fs.rmSync(at(".agents"), { recursive: true });
    await heard();
    assert.deepEqual(said(await load()), sound);
  });

  if (RIGHTS) await check("the README.md of the workspace has a name", async () => {
    const rel = "content/missions/nova-search/beside.md";
    put(ws, rel, "[How it began](../../../README.md#start)\n");
    put(ws, "README.md", "# The workspace\n");
    fs.chmodSync(at("README.md"), 0);
    await heard();
    try {
      assert.deepEqual((await load()).partial.map((p) => [p.name, p.reason.split(". ")[0]]), [["README", "README.md: This file can't be read"]]);
    } finally {
      fs.rmSync(at("README.md"));
      fs.rmSync(at(rel));
    }
    await heard();
    assert.deepEqual(said(await load()), sound);
  });

  if (RIGHTS) await check("a folder beside content/ that a link leads to: its name in the sentence, its place in the fold", async () => {
    const rel = "content/missions/nova-search/beside.md";
    put(ws, rel, "[A plan](../../../private/plans/a.md)\n");
    put(ws, "private/plans/a.md", "# A plan\n");
    fs.chmodSync(at("private/plans"), 0);
    await heard();
    try {
      const { partial } = await load();
      assert.deepEqual(partial.map((p) => [p.name, p.reason.split(". ")[0]]), [["plans", "private/plans: This folder can't be read"]]);
    } finally {
      fs.chmodSync(at("private/plans"), 0o755);
      fs.rmSync(at("private"), { recursive: true });
      fs.rmSync(at(rel));
    }
    await heard();
    assert.deepEqual(said(await load()), sound);
  });

  await check("the event stream says that something changed, also a file that is no document, and not that one was only read", async () => {
    const { GET } = await import("../app/api/health/events/route");
    const { folderEvents } = await import("../lib/folder-events");
    // On Linux and macOS also when the watcher of the scans has stopped.
    if (process.platform !== "win32") closeContentWatchers();
    const stop = new AbortController();
    const request = new Request("http://localhost/api/health/events", { signal: stop.signal });
    const reader = (stream: Response) => stream.body!.getReader();
    const next = async (from: ReturnType<typeof reader>) => new TextDecoder().decode((await from.read()).value);
    // What Windows does when a file is read: an event, and nothing that moved.
    const [events, still] = [reader(GET(request)), reader(folderEvents(request, [at("content")], { moved: () => 1 }))];
    for (const from of [events, still]) assert.match(await next(from), /connected/);
    const quiet = next(still);
    const file = at("content/projects/orbit/project.yaml");
    fs.writeFileSync(file, fs.readFileSync(file));
    assert.match(await next(events), /^data: \d+\n\n$/);
    assert.equal(await Promise.race([quiet, new Promise((resolve) => setTimeout(resolve, 600, "nothing"))]), "nothing");
    stop.abort();
    await quiet;
  });

  // Single files. With a file that is damaged or locked a check has more to say, or can't say that all is well.
  const some = "2+"; // the two links of ATLAS, and maybe more
  const one = "1+"; // its link to a file; what a file says that nobody may read any more isn't told from before
  const FILES: [name: string, file: string, damaged: Record<string, string>, denied: Record<string, string>, named: RegExp][] = [
    ["a mission", ATLAS, { "mission-status": some }, { "mission-status": "1+", "wiki-links": "–", "file-links": "–" }, /atlas-payments: /],
    ["a report", REPORT, { "reports-unread": "3+" }, { "reports-unread": "2+", "wiki-links": some, "file-links": one }, /-daily(\.md)?: /],
    ["a page of the vault", "content/vault/learnings/exports/README.md", { "vault-sources": "–" }, { "vault-sources": "–", "wiki-links": some, "file-links": one }, /exports: /],
    ["an inbox note", "content/inbox/2026-01-03-idea.md", { "inbox-old": "1+" }, { "inbox-old": "–", "wiki-links": some, "file-links": one }, /2026-01-03-idea(\.md)?: /],
    ["a roadmap", "content/roadmaps/orbit/README.md", { roadmaps: "1+" }, { roadmaps: "1+", "wiki-links": some, "file-links": one }, /orbit: /],
    ["a task", "content/tasks/T-0001-ship.md", { roadmaps: "1+" }, { roadmaps: "1+", "wiki-links": some, "file-links": one }, /T-0001-ship(\.md)?: /],
    ["the known issues", "content/vault/learnings/known-issues/README.md", { "known-issues": "1+", "vault-sources": "1+" }, { "known-issues": "–", "vault-sources": "1+", "wiki-links": some, "file-links": one }, /known-issues: /],
    // A project file that doesn't load is what its check is for: a row more.
    ["a project", "content/projects/orbit/project.yaml", { "project-files": "2" }, { "project-files": "2", activation: "1+" }, /projects\/orbit: /],
    ["content.yaml", "content.yaml", { "mission-status": "–" }, { "mission-status": "–" }, /^content\.yaml: /],
    ["the approvals of lessons", ".dodd/lessons/activations.json", { "lessons-unverified": "–", lessons: some }, { "lessons-unverified": "–", lessons: some }, /^Lessons: The record of approved lessons/],
    ["the activation", ".dodd/activation/state.json", { activation: "–" }, { activation: "–" }, /^Approved skills: /],
    ["CLAUDE.md", "CLAUDE.md", {}, { "loaded-size": "–" }, /^CLAUDE\.md: /],
  ];
  for (const [name, file, damaged, denied, named] of FILES) {
    if (Object.keys(damaged).length) {
      const text = file.endsWith(".md") ? fs.readFileSync(at(file), "utf8").replace("title:", "title: [") : "{ not";
      const hurt = file.includes("known-issues") ? `---\ntitle: [\n---\n${text}` : text;
      await broken(`${name}: damaged`, ...written(file, hurt), damaged, name === "a project" ? null : named);
    }
    if (!RIGHTS) continue;
    const [lock, open] = [() => fs.chmodSync(at(file), 0), () => fs.chmodSync(at(file), 0o644)];
    // One that this workspace doesn't have is put there and locked.
    if (fs.existsSync(at(file))) await broken(`${name}: not allowed`, lock, open, denied, named);
    else await broken(`${name}: not allowed`, () => { put(ws, file, "{}"); lock(); }, () => fs.rmSync(at(file)), denied, named);
  }

  await check("checks that stop are an error in words, without the path the system names", async () => {
    const read = fs.readdirSync;
    const fault = { get code() { throw Object.assign(new Error(`EIO: i/o error, scandir '${ws}'`), { code: "EIO" }); } };
    fs.readdirSync = ((...args: Parameters<typeof read>) => { if (String(args[0]).endsWith("skills")) throw fault; return read(...args); }) as typeof read;
    try {
      const view = await loadHealthPage();
      assert.deepEqual([view.rows, view.error?.reason], [[], "The checks stopped (EIO). Retry, or start Dodd again."]);
    } finally {
      fs.readdirSync = read;
    }
    assert.deepEqual(said(await load()), sound);
  });

  await check("a workspace in which nothing is wrong has no rows, and an open check that finds nothing says so", async () => {
    for (const folder of ["content", ".claude", ".dodd"]) fs.rmSync(at(folder), { recursive: true });
    writeSound(ws);
    await heard();
    const view = await load();
    assert.deepEqual([view.rows, view.partial], [[], []]);
    const reports = await loadHealthProblem("reports-unread");
    assert.deepEqual([reports.group, reports.count, reports.items], ["passing", 0, []]);
  });

  console.log(`health-page.selftest: ${passed} checks passed`);
}

main().then(() => 0, (err) => { console.error(err); return 1; }).then((code) => {
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(code);
});
