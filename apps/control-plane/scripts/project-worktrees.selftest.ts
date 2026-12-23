// @selftest react-server
// Self-test: the worktrees of one project (lib/project-worktrees.ts and lib/data/project-worktrees.ts), on a made-up
// workspace with a made-up pack whose provider answers from a file. "Not allowed" is made in a child process with
// ops/scripts/lib/fault-preload.mjs.
// Run: node --conditions=react-server --import tsx scripts/project-worktrees.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const child = process.env.WORKTREES_TEST_CHILD;
const root = child ?? fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-worktrees-"));
process.env.DODD_HOME = root;
delete process.env.DODD_WORKSPACE;

const at = (...parts: string[]) => path.join(root, ...parts);
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(at(file)), { recursive: true });
  fs.writeFileSync(at(file), text);
};
const CONFIG = "dodd.config.yaml";
const SCAN = "scan.json";
const SETTINGS = "content/tasks/settings.yaml";
const MANIFEST = "content/projects/beta/project.yaml";
const TASK = "content/tasks/T-0001-first.md";
const session = (name: string) => `.dodd/presence/${name}.json`;

// What the made-up pack does with its scan file, as a real one must: only a missing file is "no scan yet".
const PROVIDER = `
const fs = require("node:fs"), path = require("node:path");
exports.version = 1;
exports.createDashboardProvider = ({ workspace }) => {
  const result = () => {
    let given;
    try {
      given = JSON.parse(fs.readFileSync(path.join(workspace, "scan.json"), "utf8"));
    } catch (e) {
      const unread = e.code === "ENOENT" ? [] : [e.code ? "The scan file could not be opened." : "The scan file is damaged."];
      return { rows: [], cached: true, error: "No scan yet.", worktreeFacts: { unread } };
    }
    if (given.throws) throw new Error("boom in " + workspace);
    return given;
  };
  return { readSource: async () => result(), cachedSource: () => result() };
};
`;

const fact = (branch: string, more: Record<string, unknown> = {}) => ({
  repo: "app", project: "AA", branch, path: `/made-up/wt/${branch}`, changed: 0, unpushed: 0, merged: false, removable: false,
  missing: false, task: null, session: null, changedAt: null, ...more,
});
const row = (worktree: ReturnType<typeof fact> | Record<string, unknown>, i: number) => ({ key: `row-${i}`, type: "worktree", worktree });
const scan = (facts: Record<string, unknown>[], more: Record<string, unknown> = {}) =>
  JSON.stringify({ rows: facts.map(row), cached: true, fetchedAt: "2026-12-20T10:00:00.000Z", stale: false, worktreeFacts: { unread: [] }, ...more });

const now = new Date().toISOString();
const dayOld = new Date(Date.now() - 26 * 3_600_000).toISOString();
const presence = (name: string, more: Record<string, unknown>) =>
  put(session(name), JSON.stringify({ session: name, harness: "claude-code", lastSeen: now, lastEvent: "tool", ...more }));

const FACTS = [
  fact("in-use", { session: "session-maker", task: "T-0001", changedAt: "2026-12-10T10:00:00.000Z" }),
  fact("changed", { changed: 2, changedAt: "2026-12-11T10:00:00.000Z" }),
  fact("by-alias", { project: "old-alpha", changedAt: "2026-12-19T10:00:00.000Z", task: "AA-2" }),
  fact("by-name", { project: "Alpha", session: "session-idle" }),
  fact("merged", { merged: true, removable: true, changedAt: "2026-12-20T09:00:00.000Z", session: "session-old" }),
  fact("pushed-from", {}),
  fact("made-by", { session: "session-root" }),
  fact("unlisted-repo", { repo: "elsewhere", project: null }),
  fact("unknown-project", { project: "nobody" }),
  fact("beta-one", { repo: "other", project: "BB" }),
];

const fixture = () => {
  put(CONFIG, "moduleRoots:\n  - ./pack/modules\n");
  put("pack/package.json", JSON.stringify({ name: "made-up-pack", version: "1.0.0" }));
  put("pack/provider.cjs", PROVIDER);
  put("pack/modules/trees/dodd.module.yaml", [
    "name: trees", "description: A made-up register.", "dashboardProvider: { version: 1, entry: ../../provider.cjs }",
    "contributes:", "  inbound:", "    - { id: worktrees, label: Made-up scan, reader: provider, renderer: provider }",
    "  pages:", "    - { id: trees, label: Register, sources: [worktrees] }", "",
  ].join("\n"));
  put(SETTINGS, "projects:\n  - { key: AA, name: Alpha, aliases: [old-alpha] }\n  - { key: CC, name: Gamma }\ndefaultProject: AA\n");
  put(MANIFEST, "version: 1\nkey: BB\nname: Beta\n");
  put(TASK, "---\nid: T-0001\ntitle: First task\nstatus: todo\nowner: me\nproject: AA\ncreated: 2026-12-01T10:00:00.000Z\nupdated: 2026-12-01T10:00:00.000Z\n---\n");
  put("content/tasks/T-0002-second.md", "---\nid: T-0002\nkey: AA-2\ntitle: Second task\nstatus: todo\nowner: me\nproject: AA\ncreated: 2026-12-01T10:00:00.000Z\nupdated: 2026-12-01T10:00:00.000Z\n---\n");
  put(SCAN, scan(FACTS));
  presence("session-user", { worktree: "/made-up/wt/in-use" });
  presence("session-push", { worktree: "/made-up/workspace", targets: [{ worktree: "/made-up/wt/pushed-from" }] });
  presence("session-root", { worktree: "/made-up/workspace" });
  presence("session-idle", { worktree: "/made-up/workspace", lastEvent: "stop" });
  presence("session-old", { worktree: "/made-up/wt/merged", lastSeen: dayOld });
};

void (async () => {
  const { loadProjectWorktrees } = await import("../lib/data/project-worktrees");
  const load = (key: string, limit = 100) => {
    const answer = loadProjectWorktrees(key, limit);
    assert(answer, `project ${key}`);
    return answer;
  };
  if (child) {
    console.log(JSON.stringify(load("AA")));
    return;
  }
  const { recheckContributions } = await import("../lib/data/contributions");
  const { buildProjectWorktrees, worktreeFact } = await import("../lib/project-worktrees");
  const { GET } = await import("../app/api/projects/[key]/worktrees/route");
  let passed = 0;
  const test = async (name: string, run: () => void | Promise<void>) => {
    await run();
    passed++;
    console.log(`ok: ${name}`);
  };
  const branches = (key: string) => load(key).rows.map((r) => r.branch);
  const reasons = (answer: ReturnType<typeof load>) => answer.unread.map((u) => `${u.source}: ${u.reason}`);
  const noPath = (answer: ReturnType<typeof load>) => {
    const text = JSON.stringify(answer.unread);
    assert(!text.includes(path.basename(root)) && !/[\\/]/.test(text), `no path in ${text}`);
  };
  /** The answer of a fresh process in which one node:fs call is refused for matching paths. */
  const refused = (op: string, match: string) => {
    const faults = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../ops/scripts/lib/fault-preload.mjs");
    const log = at("faults.log");
    fs.rmSync(log, { force: true });
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", pathToFileURL(faults).href, "--import", "tsx", fileURLToPath(import.meta.url)], {
      env: { ...process.env, WORKTREES_TEST_CHILD: root, DODD_FAULT_LOG: log, DODD_FAULTS: JSON.stringify([{ op, match, code: "EACCES", times: 99 }]) },
      encoding: "utf8", windowsHide: true,
    });
    const what = `${op} ${match}`;
    assert.equal(run.status, 0, `${what}: ${run.stderr}`);
    assert(fs.existsSync(log), `${what}: the fault fired`);
    const answer = JSON.parse(run.stdout.trim().split("\n").at(-1)!) as ReturnType<typeof load>;
    noPath(answer);
    return answer;
  };
  /** Runs while something else stands at a made-up path; what was there is put back. */
  const instead = (file: string, make: "nothing" | "file" | "folder" | { text: string }, run: () => void) => {
    fs.renameSync(at(file), at(`${file}.aside`));
    try {
      if (make === "file") put(file, "a file");
      else if (make === "folder") fs.mkdirSync(at(file));
      else if (make !== "nothing") put(file, make.text);
      recheckContributions();
      run();
    } finally {
      fs.rmSync(at(file), { recursive: true, force: true });
      fs.renameSync(at(`${file}.aside`), at(file));
      recheckContributions();
    }
  };

  try {
    fixture();
    await test("a project's own rows: by key, name and alias; an unknown or unlisted one belongs to none", () => {
      const answer = load("AA");
      assert.equal(answer.state, "ok");
      assert.equal(answer.total, 7);
      assert.deepEqual(answer.unread, []);
      assert.deepEqual([...branches("AA")].sort(), ["by-alias", "by-name", "changed", "in-use", "made-by", "merged", "pushed-from"]);
      assert.deepEqual(branches("BB"), ["beta-one"]);
      assert.deepEqual(load("CC"), { ...load("CC"), state: "ok", rows: [], total: 0, unread: [] });
      assert.equal(answer.scannedAt, "2026-12-20T10:00:00.000Z");
      assert.equal(answer.stale, false);
      assert.match(answer.more?.href ?? "", /^\/packs\/[a-z0-9-]+\/trees$/);
    });
    await test("who uses it: only a session that works now; a stopped one and a day-old record are nobody", () => {
      const user = Object.fromEntries(load("AA").rows.map((r) => [r.branch, r.usedBy?.session ?? null]));
      assert.deepEqual(user, { "in-use": "session-user", "pushed-from": "session-push", "made-by": "session-root", changed: null, "by-alias": null, "by-name": null, merged: null });
      const used = load("AA").rows.find((r) => r.branch === "in-use")!.usedBy!;
      assert.deepEqual(used, { session: "session-user", where: "claude-code", href: "/sessions?session=claude-code:session-user" });
    });
    await test("order: in use, with changed files, by the last change, removable last; the limit keeps the total", () => {
      assert.deepEqual(branches("AA"), ["in-use", "made-by", "pushed-from", "changed", "by-alias", "by-name", "merged"]);
      const five = load("AA", 5);
      assert.equal(five.rows.length, 5);
      assert.equal(five.total, 7);
    });
    await test("a row's shape, its task by id and by key, and nothing but the known keys", () => {
      put(SCAN, scan([{ ...FACTS[0], remote: "https://user:pass@host/x.git", log: "secret" }, FACTS[2]]));
      const [first, second] = load("AA").rows;
      assert.deepEqual(Object.keys(first).sort(), ["branch", "changed", "changedAt", "merged", "missing", "path", "removable", "repo", "task", "unpushed", "usedBy"]);
      assert.deepEqual(first.task, { id: "T-0001", key: null, title: "First task", href: "/tasks?task=T-0001" });
      assert.deepEqual(second.task, { id: "T-0002", key: "AA-2", title: "Second task", href: "/tasks?task=T-0002" });
      put(SCAN, scan(FACTS));
    });
    await test("a row with a value of the wrong kind is left out and counted; the others stay", () => {
      const wrong: Record<string, unknown>[] = [
        { repo: 7 }, { repo: "" }, { project: 1 }, { branch: false }, { path: null }, { changed: "2" }, { changed: -1 }, { unpushed: 1.5 },
        { merged: "yes" }, { removable: 0 }, { missing: null }, { task: 1 }, { session: {} }, { changedAt: "yesterday" }, { changedAt: undefined },
      ];
      for (const change of wrong) assert.equal(worktreeFact({ ...FACTS[0], ...change }), null, JSON.stringify(change));
      assert.equal(worktreeFact(null), null);
      put(SCAN, scan([{ ...FACTS[1], changed: "2" }, FACTS[0]]));
      const answer = load("AA");
      assert.deepEqual([answer.rows.map((r) => r.branch), answer.total], [["in-use"], 1]);
      assert.deepEqual(reasons(answer), ["Made-up scan: 1 row does not fit and is left out."]);
      put(SCAN, scan(FACTS));
    });
    await test("no scan yet is waiting; a damaged scan, a folder in its place and a failing provider are named; then fine again", () => {
      fs.rmSync(at(SCAN));
      assert.deepEqual(load("AA"), { state: "waiting", rows: [], total: 0, scannedAt: null, stale: false, more: load("AA").more, unread: [] });
      for (const [damage, reason] of [
        [() => put(SCAN, "{ half"), "Made-up scan: The scan file is damaged."],
        [() => fs.mkdirSync(at(SCAN)), "Made-up scan: The scan file could not be opened."],
        [() => put(SCAN, JSON.stringify({ throws: true })), "Made-up scan: The pack's dashboard provider could not answer."],
        [() => put(SCAN, scan([], { fetchedAt: undefined, worktreeFacts: { unread: [`broke at ${root}`] } })), "Made-up scan: Part of the scan could not be read."],
      ] as const) {
        fs.rmSync(at(SCAN), { recursive: true, force: true });
        damage();
        const answer = load("AA");
        assert.deepEqual([answer.state, answer.rows, reasons(answer)], ["ok", [], [reason]]);
        noPath(answer);
      }
      fs.rmSync(at(SCAN), { recursive: true, force: true });
      put(SCAN, scan(FACTS));
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("a stale scan is said and its rows stay; a pack without the facts is old", () => {
      put(SCAN, scan(FACTS, { stale: true }));
      assert.deepEqual([load("AA").state, load("AA").stale, load("AA").total], ["ok", true, 7]);
      put(SCAN, JSON.stringify({ rows: [{ key: "a", type: "worktree" }], cached: true, fetchedAt: now }));
      assert.deepEqual([load("AA").state, load("AA").rows, load("AA").unread], ["old", [], []]);
      put(SCAN, JSON.stringify({ rows: [], cached: true, error: "No scan yet." }));
      assert.equal(load("AA").state, "old");
      put(SCAN, scan(FACTS));
    });
    await test("tasks, presence, the settings and a project file: missing is empty, damaged is named, then fine again", () => {
      const without = (file: string, run: () => void) => {
        const kept = fs.readFileSync(at(file), "utf8");
        try {
          fs.rmSync(at(file));
          run();
        } finally {
          put(file, kept);
        }
      };
      const damaged = (file: string, content: string, run: () => void) => {
        const kept = fs.readFileSync(at(file), "utf8");
        try {
          put(file, content);
          run();
        } finally {
          put(file, kept);
        }
      };
      without(TASK, () => assert.deepEqual([load("AA").rows[0].task, load("AA").unread], [null, []]));
      damaged(TASK, "---\nid: [\n---\n", () => {
        assert.equal(load("AA").rows[0].task, null);
        assert.deepEqual(reasons(load("AA")), ["tasks: The task T-0001 can't be read."]);
      });
      without(session("session-user"), () => assert.deepEqual([load("AA").rows.find((r) => r.branch === "in-use")!.usedBy, load("AA").unread], [null, []]));
      damaged(session("session-user"), "{ half", () => assert.deepEqual(reasons(load("AA")), ["presence: 1 record of working agents can't be read."]));
      without(SETTINGS, () => assert.deepEqual([branches("BB"), load("BB").unread], [["beta-one"], []]));
      damaged(SETTINGS, "projects: [", () => {
        const answer = load("AA");
        assert.equal(answer.total, 5, "only the rows that name the key itself");
        assert.equal(answer.unread[0].source, "project");
        noPath(answer);
      });
      damaged(MANIFEST, "key: [", () => {
        assert.equal(load("AA").unread[0].source, "project");
        noPath(load("AA"));
      });
      assert.deepEqual([load("AA").total, load("AA").unread, load("AA").rows[0].task?.id], [7, [], "T-0001"]);
    });
    await test("a file in place of a listed folder is damage and named; no folder at all is empty; then fine again", () => {
      for (const [dir, source] of [["content/tasks", "tasks"], ["content/projects", "project"], [".dodd/presence", "presence"]]) {
        fs.renameSync(at(dir), at(`${dir}-kept`));
        try {
          if (dir !== "content/tasks") assert.deepEqual(load("AA").unread, [], `no ${dir}`);
          put(dir, "a file");
          const answer = load("AA");
          assert(answer.unread.some((u) => u.source === source), `${dir}: ${JSON.stringify(answer.unread)}`);
          assert(answer.total >= 5, `${dir}: the other sources stay`);
          noPath(answer);
        } finally {
          fs.rmSync(at(dir), { force: true });
          fs.renameSync(at(`${dir}-kept`), at(dir));
        }
      }
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("not allowed, a file and a folder, for every source: named, the rest stays, then fine again", () => {
      for (const [op, match, source] of [
        ["readFileSync", "scan.json", "Made-up scan"],
        ["readFileSync", "content/tasks/settings.yaml", "project"],
        ["statSync", "content/tasks/settings.yaml", "project"],
        ["readdirSync", "content/projects", "project"],
        ["readFileSync", "content/projects/beta/project.yaml", "project"],
        ["readdirSync", "content/tasks", "tasks"],
        ["readFileSync", "T-0001-first.md", "tasks"],
        ["readdirSync", ".dodd/presence", "presence"],
        ["readFileSync", ".dodd/presence/session-user.json", "presence"],
      ]) {
        const what = `${op} ${match}`, answer = refused(op!, match!);
        assert(answer.unread.some((u) => u.source === source), `${what}: ${JSON.stringify(answer.unread)}`);
        if (source !== "Made-up scan") assert(answer.total >= 5, `${what}: the other sources stay (${answer.total})`);
      }
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("the route: a read with its limit; 400 for a bad one, 404 for an unknown project", async () => {
      const get = async (key: string, query = "") => {
        const res = await GET(new Request(`http://localhost/api/projects/${key}/worktrees${query}`), { params: Promise.resolve({ key }) });
        return [res.status, await res.json()] as const;
      };
      const [status, body] = await get("AA");
      assert.deepEqual([status, body.rows.length, body.total], [200, 5, 7]);
      assert.equal((await get("AA", "?limit=2"))[1].rows.length, 2);
      for (const query of ["?limit=0", "?limit=101", "?limit=two"]) assert.equal((await get("AA", query))[0], 400, query);
      assert.equal((await get("no key"))[0], 400);
      assert.equal((await get("ZZ"))[0], 404);
    });
    const PACKS = "packs: Not every pack could be read, so a list of worktrees may be missing.";
    const MANIFEST_OF_PACK = "pack/modules/trees/dodd.module.yaml";
    await test("a setup that can't be read is not \"no pack\": the config, a manifest and a module folder are named; then fine again", () => {
      const off = (label: string) => {
        const answer = load("AA");
        assert.deepEqual([answer.state, answer.rows, reasons(answer)], ["off", [], [PACKS]], label);
        noPath(answer);
      };
      instead(CONFIG, { text: "moduleRoots: [" }, () => off("a damaged config"));
      instead(CONFIG, "folder", () => off("a folder in the config's place"));
      instead(MANIFEST_OF_PACK, { text: "name: [" }, () => off("a damaged manifest"));
      instead(MANIFEST_OF_PACK, "folder", () => off("a folder in the manifest's place"));
      instead("pack/modules", "file", () => off("a file in the module folder's place"));
      // Missing is empty: no config names no pack, and a folder that is not there holds none.
      instead(CONFIG, "nothing", () => assert.deepEqual([load("AA").state, load("AA").unread], ["off", []]));
      instead("pack/modules", "nothing", () => assert.deepEqual([load("AA").state, load("AA").unread], ["off", []]));
      const notAllowed = (op: string, match: string) => {
        const answer = refused(op, match);
        assert.deepEqual([answer.state, reasons(answer)], ["off", [PACKS]], `not allowed: ${op} ${match}`);
      };
      for (const [op, match] of [["readFileSync", "dodd.config.yaml"], ["readFileSync", "trees/dodd.module.yaml"], ["readdirSync", "pack/modules"]]) notAllowed(op!, match!);
      // To the loader a file it may not even look at is no file, so nothing of it fails there: the list looks itself.
      put("quiet/modules/calm/dodd.module.yaml", "name: calm\ndescription: A made-up module without a list.\n");
      instead(CONFIG, { text: "moduleRoots:\n  - ./quiet/modules\n" }, () => {
        assert.deepEqual([load("AA").state, load("AA").unread], ["off", []]);
        notAllowed("statSync", "dodd.config.yaml");
        notAllowed("statSync", "calm/dodd.module.yaml");
      });
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("several sources: a failed one is named whatever its id; old, waiting and unfit rows beside facts are said", () => {
      put("other/package.json", JSON.stringify({ name: "other-pack", version: "1.0.0" }));
      put("other/provider.cjs", PROVIDER.replace('"scan.json"', '"other.json"'));
      put("other/modules/more/dodd.module.yaml", [
        "name: more", "description: A second made-up list.", "dashboardProvider: { version: 1, entry: ../../provider.cjs }",
        "contributes:", "  inbound:", "    - { id: more-list, label: Other list, reader: provider, renderer: provider }", "",
      ].join("\n"));
      const both = "moduleRoots:\n  - ./pack/modules\n  - ./other/modules\n";
      const gives = (json: string) => put("other.json", json);
      const said = (given: string) => {
        gives(given);
        const answer = load("AA");
        noPath(answer);
        return [answer.state, answer.total, reasons(answer)];
      };
      const throws = JSON.stringify({ throws: true });
      const silent = "Other list: Other list didn't answer; if it lists worktrees, they are missing here.";
      instead(CONFIG, { text: both }, () => {
        assert.deepEqual(said(throws), ["ok", 7, [silent]], "never gave facts");
        assert.deepEqual(said(JSON.stringify({ rows: [{ key: "a", type: "worktree" }], cached: true, fetchedAt: now })),
          ["ok", 7, ["Other list: Other list gives no facts yet; its worktrees are missing here."]], "old");
        assert.deepEqual(said(scan([], { fetchedAt: undefined })), ["ok", 7, ["Other list: Other list has no scan yet; its worktrees are missing here."]], "waiting");
        assert.deepEqual(said(JSON.stringify({ rows: [row(fact("second"), 0), { key: "b", type: "worktree" }, { key: "c", type: "note" }], cached: true, fetchedAt: now, worktreeFacts: { unread: [] } })),
          ["ok", 8, ["Other list: 1 row does not fit and is left out."]], "a worktree row without facts");
        assert.deepEqual(said(throws), ["ok", 7, ["Other list: The pack's dashboard provider could not answer."]], "gave facts before");
      });
      // With no source known to be about worktrees the answer is off, and the silent one is still named.
      instead(CONFIG, { text: "moduleRoots:\n  - ./third/modules\n" }, () => {
        put("third/package.json", JSON.stringify({ name: "third-pack", version: "1.0.0" }));
        put("third/provider.cjs", PROVIDER.replace('"scan.json"', '"other.json"'));
        put("third/modules/last/dodd.module.yaml", [
          "name: last", "description: A third made-up list.", "dashboardProvider: { version: 1, entry: ../../provider.cjs }",
          "contributes:", "  inbound:", "    - { id: last-list, label: Last list, reader: provider, renderer: provider }", "",
        ].join("\n"));
        recheckContributions();
        gives(throws);
        assert.deepEqual(load("AA"), { state: "off", rows: [], total: 0, scannedAt: null, stale: false, more: null, unread: [{ source: "Last list", reason: "Last list didn't answer; if it lists worktrees, they are missing here." }] });
      });
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("a name two projects share is given to neither, and the rows are counted; an exact key wins", () => {
      instead(SETTINGS, { text: "projects:\n  - { key: AA, name: Alpha, aliases: [old-alpha] }\n  - { key: CC, name: Gamma, aliases: [Alpha] }\ndefaultProject: AA\n" }, () => {
        put(SCAN, scan([...FACTS, fact("also-shared", { project: "alpha" })]));
        const answer = load("AA");
        assert(!answer.rows.some((r) => r.branch === "by-name" || r.branch === "also-shared"));
        assert.equal(answer.total, 6);
        assert(reasons(answer).includes("project: 2 worktrees name a project that isn't the only one of that name."), reasons(answer).join(" | "));
        assert(!load("CC").rows.some((r) => r.branch === "by-name"));
        put(SCAN, scan(FACTS));
      });
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("a folder in the place of a file that is read is damage too", () => {
      for (const [file, source] of [[SETTINGS, "project"], [MANIFEST, "project"], [session("session-user"), "presence"], [TASK, "tasks"]] as const) {
        instead(file, "folder", () => {
          const answer = load("AA");
          assert(answer.unread.some((u) => u.source === source), `${file}: ${JSON.stringify(answer.unread)}`);
          noPath(answer);
        });
      }
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("a task asked for by its key while a task can't be read is said", () => {
      instead("content/tasks/T-0002-second.md", { text: "---\nid: [\n---\n" }, () => {
        put(SCAN, scan([FACTS[2]!]));
        const answer = load("AA");
        assert.deepEqual([answer.rows[0]!.task, reasons(answer)], [null, ["tasks: The task AA-2 wasn't found, and 1 task can't be read."]]);
        put(SCAN, scan(FACTS));
      });
    });
    await test("a presence record of the wrong form is skipped and counted; the other sessions are there", () => {
      presence("bad-worktree", { worktree: 7 });
      presence("bad-targets", { worktree: "/x", targets: "all" });
      presence("bad-target", { worktree: "/x", targets: [null] });
      presence("bad-harness", { worktree: "/x", harness: {} });
      try {
        const answer = load("AA");
        assert.deepEqual([answer.total, answer.rows[0]!.usedBy?.session, reasons(answer)], [7, "session-user", ["presence: 4 records of working agents can't be read."]]);
      } finally {
        for (const name of ["bad-worktree", "bad-targets", "bad-target", "bad-harness"]) fs.rmSync(at(session(name)));
      }
    });
    await test("a provider's values never break the list: a row that throws, reasons that are no list or too many, and times with more in them", () => {
      const trap = { get repo(): string { throw new Error("no"); } };
      assert.equal(worktreeFact(trap), null);
      for (const changedAt of ["2026-12-20T10:00:00Z ", "2026-12-20", "Sun Dec 20 2026 (made up)"]) assert.equal(worktreeFact({ ...FACTS[0], changedAt }), null, changedAt);
      assert(worktreeFact({ ...FACTS[0], changedAt: "2026-12-20T10:00:00+04:00" }));
      const PART = "Part of the scan could not be read.";
      const answer = (result: Record<string, unknown>) => buildProjectWorktrees({
        key: "AA", limit: 10, sources: [{ id: "worktrees", label: "Scan", href: null, result: { rows: [], fetchedAt: now, ...result } }],
        projectKey: (label) => label, sessions: () => ({ list: [], unread: [] }), tasks: () => ({ list: [], unread: [] }),
      });
      const said = (result: Record<string, unknown>) => answer(result).unread.map((u) => u.reason);
      for (const worktreeFacts of [{ unread: "all of it" }, {}, null, "no", { get unread(): string[] { throw new Error("no"); } }]) assert.deepEqual(said({ worktreeFacts }), [PART]);
      const many = Array.from({ length: 13 }, (_, i) => `Reason ${i}.`);
      assert.deepEqual(said({ worktreeFacts: { unread: many } }), [...many.slice(0, 10), "and 3 more"]);
      const bad = { key: "a", type: "worktree", get worktree(): unknown { throw new Error("no"); } };
      assert.deepEqual(said({ rows: [row(FACTS[0]!, 0), bad], worktreeFacts: { unread: [] } }), ["1 row does not fit and is left out."]);
      const timed = answer({ fetchedAt: "2026-12-20T10:00:00Z (in a made-up folder)", worktreeFacts: { unread: [] } });
      assert.deepEqual([timed.state, timed.scannedAt, timed.unread.map((u) => u.reason)], ["ok", null, ["The time of the scan can't be read."]]);
    });
    await test("one checkout however it is written: the long-path prefix says nothing, drive and network paths ignore case", () => {
      const used = (path: string, worktree: string) => buildProjectWorktrees({
        key: "AA", limit: 10, projectKey: (label) => label, tasks: () => ({ list: [], unread: [] }),
        sources: [{ id: "worktrees", label: "Scan", href: null, result: { rows: [row(fact("x", { path }), 0)], fetchedAt: now } }],
        sessions: () => ({ list: [{ session: "s", state: "working", lastSeen: now, worktree }], unread: [] }),
      }).rows[0]!.usedBy !== null;
      for (const [a, b] of [
        ["C:/Made/Up", "\\\\?\\C:\\made\\up"], ["//Server/share/wt", "\\\\server\\Share\\wt\\"],
        ["\\\\server\\share\\wt", "\\\\?\\UNC\\Server\\share\\wt"],
      ]) assert.equal(used(a!, b!), true, `${a} and ${b}`);
      assert.equal(used("/made-up/Wt", "/made-up/wt"), false, "case counts elsewhere");
    });
    await test("with the pack off the answer is off", () => {
      put(CONFIG, "moduleRoots: []\n");
      recheckContributions();
      assert.deepEqual(load("AA"), { state: "off", rows: [], total: 0, scannedAt: null, stale: false, more: null, unread: [] });
    });
    console.log(`project worktrees: ${passed} checks passed`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
