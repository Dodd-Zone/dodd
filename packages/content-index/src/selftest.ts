import Database from "better-sqlite3";
import fs from "node:fs";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync, utimesSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  clearContentIndexCache,
  contentPayload,
  indexedNonmatches,
  MAX_FILE_BYTES,
  MAX_RESPONSE_CHARS,
  readContent,
  rebuildContentIndex,
  searchContent,
} from "./index.ts";

const root = mkdtempSync(join(tmpdir(), "dodd-content-index-"));
try {
  mkdirSync(join(root, "content", "missions", "one"), { recursive: true });
  mkdirSync(join(root, "content", "evidence"), { recursive: true });
  mkdirSync(join(root, "content", "vault", "private"), { recursive: true });
  mkdirSync(join(root, "content", "projects", "owner"), { recursive: true });
  mkdirSync(join(root, "content", "projects", "secret-zone"), { recursive: true });
  writeFileSync(
    join(root, "content", "missions", "one", "README.md"),
    "---\ntype: mission\nproject: DEMO\nstatus: active\n---\n# Launch plan\nThe copper bird is ready.\n",
  );
  writeFileSync(join(root, "content", "evidence", "private.md"), "copper bird");
  writeFileSync(join(root, "content", "vault", "private", "notes.md"), "copper bird");
  writeFileSync(join(root, "content", "projects", "owner", "private.md"), "copper bird");
  writeFileSync(join(root, "content", "projects", "secret-zone", "credentials.md"), "copper bird");
  const policy = { ownerPrivateFolders: ["projects/owner"] };
  const first = rebuildContentIndex(root, policy);
  assert.equal(first.indexed, 1);
  assert.equal(first.refreshed, 1);
  const found = searchContent(root, { query: "copper bird", ...policy });
  assert.equal(found.hits.length, 1);
  assert.equal(found.hits[0].kind, "mission");
  assert.equal(found.hits[0].project, "DEMO");
  assert.match(found.hits[0].snippet, /copper/i);
  assert(found.elapsedMs >= 0 && found.estimatedTokens > 0);
  assert.equal(searchContent(root, { query: "copper absent", ...policy }).hits.length, 1);
  const filtered = searchContent(root, { query: "copper", project: "OTHER", ...policy });
  assert.equal(filtered.hits.length, 0);
  const read = readContent(root, found.hits[0].path, 0, 30);
  assert.equal(read.offset, 0);
  assert.equal(read.totalChars > read.text.length, true);
  assert.throws(() => readContent(root, "content/evidence/private.md"), /excluded/);
  assert.throws(() => readContent(root, "content/vault/private/notes.md"), /excluded/);
  assert.throws(
    () => readContent(root, "content/projects/owner/private.md", 0, 100, { ownerPrivateFolders: ["projects/owner"] }),
    /excluded/,
  );
  assert.equal(
    searchContent(root, { query: "copper", ownerPrivateFolders: ["projects/owner"] }).hits.some((hit) =>
      hit.path.includes("owner"),
    ),
    false,
  );
  assert.equal(
    searchContent(root, { query: "copper", ownerPrivateFolders: ["projects/secret-zone"] }).hits.some((hit) =>
      hit.path.includes("secret-zone"),
    ),
    false,
  );
  writeFileSync(
    join(root, "content", "missions", "one", "linked.md"),
    "[[missions/one]] [[content/missions/one]] [[content/missions/one.md]]",
  );
  const linked = searchContent(root, { query: "copper bird", ...policy });
  assert.deepEqual(linked.hits.find((hit) => hit.path.endsWith("README.md"))?.linkedFrom, [
    "content/missions/one/linked.md",
  ]);
  utimesSync(join(root, "content", "missions", "one", "README.md"), new Date(), new Date(Date.now() + 2000));
  writeFileSync(
    join(root, "content", "missions", "one", "README.md"),
    "---\ntype: mission\n---\n# Updated\nnew marker\n",
  );
  const second = rebuildContentIndex(root, policy);
  assert.equal(second.indexed, 2);
  assert.equal(searchContent(root, { query: "new marker", ...policy }).hits.length, 1);
  writeFileSync(
    join(root, "content", "missions", "one", "README.md"),
    "---\ntype: mission\n---\n# Updated\nold marker\n",
  );
  utimesSync(join(root, "content", "missions", "one", "README.md"), new Date(0), new Date(0));
  const third = rebuildContentIndex(root, policy);
  assert.equal(third.refreshed, 2);
  assert.equal(searchContent(root, { query: "old marker", ...policy }).hits.length, 1);
  const dbFile = join(root, ".dodd", "index", "content.db");
  const write = (rel: string, text: string | Buffer) => {
    const file = join(root, "content", rel);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  writeFileSync(join(root, "dodd.config.yaml"), "contentIndex:\n  ownerPrivateFolders: [content/projects/owner]\n");
  for (const rel of [
    "missions/brain/sub/a.md",
    "missions/evidence/a.md",
    "projects/owner/a.md",
    "projects/credentials-list.md",
    "meta/.dodd/state.md",
    "projects/.git/file.md",
    "missions/sub/api-token.md",
  ]) {
    write(rel, "forbiddenmarker");
    assert.throws(() => readContent(root, "content/" + rel), /excluded/);
  }
  assert.equal(searchContent(root, { query: "forbiddenmarker" }).hits.length, 0);

  for (const [i, link] of [
    "missions/one",
    "content/missions/one",
    "content/missions/one.md",
    "missions/one/README.md",
    "content/missions/one/README.md#section",
    "missions\\one|alias",
  ].entries())
    write("missions/link-" + i + ".md", "[[" + link + "]]");
  const page = searchContent(root, { query: "marker" }).hits.find((hit) => hit.path.endsWith("one/README.md"))!;
  assert.equal(page.linkedFrom.filter((x) => /link-\d/.test(x)).length, 6);
  write("missions/one.md", "flatpage");
  assert.equal(
    searchContent(root, { query: "flatpage" }).hits[0].linkedFrom.filter((x) => /link-\d/.test(x)).length,
    4,
  );

  const paged = "x".repeat(65535) + "🚀" + "\u0001".repeat(18000);
  write("missions/bounds.md", paged);
  let collected = "",
    at = 65535;
  do {
    const part = readContent(root, "content/missions/bounds.md", at);
    assert(JSON.stringify(contentPayload(part)).length <= MAX_RESPONSE_CHARS);
    collected += part.text;
    if (part.nextOffset === null) break;
    assert.equal(part.nextOffset, at + part.text.length);
    at = part.nextOffset;
  } while (true);
  assert.equal(collected, paged.slice(65535));
  for (let i = 0; i < 8; i++)
    write("missions/ranked-" + i + ".md", "# " + "x".repeat(400) + "\nneedle " + "\u0001".repeat(4000));
  const bounded = searchContent(root, { query: "needle" });
  assert(bounded.hits.length > 0);
  assert(bounded.hits.every((hit) => hit.title.length <= 200 && hit.snippet.length <= 1000));
  assert.equal(JSON.stringify(contentPayload(bounded)).length, bounded.characters);
  assert(bounded.characters <= MAX_RESPONSE_CHARS);
  assert.equal(bounded.estimatedTokens, Math.ceil(bounded.characters / 4));

  write("missions/title.md", "# salvia\nsome other words");
  write("missions/body.md", "# some other words\nsalvia");
  write("missions/kind.md", "---\nkind: salvia\n---\n# some other words");
  const ranked = searchContent(root, { query: "salvia" }).hits;
  assert(ranked.findIndex((h) => h.path.endsWith("title.md")) < ranked.findIndex((h) => h.path.endsWith("body.md")));
  assert.equal(ranked.find((h) => h.path.endsWith("kind.md"))?.kind, "salvia");
  assert.deepEqual(
    indexedNonmatches(root, ["missions/title.md", "missions/one.md"], ["alvi"]),
    new Set(["missions/one.md"]),
  );
  const stampFile = write("missions/same.md", "oldword");
  utimesSync(stampFile, 10000, 10000);
  rebuildContentIndex(root);
  write("missions/same.md", "newword");
  utimesSync(stampFile, 10000, 10000);
  assert.equal(rebuildContentIndex(root).incomplete, false);
  assert.equal(searchContent(root, { query: "oldword" }).hits.length, 0);
  const before = searchContent(root, { query: "newword" }).hits;
  const db = new Database(dbFile);
  db.exec("DROP TABLE docs_fts; UPDATE meta SET value='2' WHERE key='version'");
  db.close();
  assert.deepEqual(searchContent(root, { query: "newword" }).hits, before);
  function logicalContents() {
    const cache = new Database(dbFile, { readonly: true });
    try {
      return [
        cache.prepare("SELECT * FROM docs ORDER BY path").all(),
        cache.prepare("SELECT path, kind, title, body FROM docs_fts ORDER BY path").all(),
        cache.prepare("SELECT * FROM links ORDER BY from_path, to_path, type").all(),
      ];
    } finally {
      cache.close();
    }
  }
  write("missions/added.md", "new source [[missions/one]]");
  write("missions/title.md", "replacement body");
  rmSync(join(root, "content", "missions", "body.md"));
  searchContent(root, { query: "replacement" });
  const incremental = logicalContents();
  const damaged = new Database(dbFile);
  damaged.exec("DROP TABLE docs_fts");
  damaged.close();
  rebuildContentIndex(root);
  assert.deepEqual(logicalContents(), incremental);
  const lock = dbFile + ".lock";
  writeFileSync(lock, JSON.stringify({ pid: process.pid, started: Date.now() - 300000 }));
  assert.throws(() => rebuildContentIndex(root), /being refreshed/);
  assert.throws(() => searchContent(root, { query: "newword" }), /being refreshed/);
  rmSync(lock);
  const oversize = write("missions/big.md", Buffer.alloc(MAX_FILE_BYTES + 1));
  assert.throws(() => readContent(root, "content/missions/big.md"), /maximum size/);
  rmSync(stampFile);
  const partial = searchContent(root, { query: "newword" });
  assert(partial.incomplete && partial.failures.some((f) => f.includes("big.md")));
  assert.equal(partial.hits.length, 0);
  assert.throws(() => rebuildContentIndex(root), /Incomplete rebuild/);
  const check = new Database(dbFile);
  assert.equal(check.prepare("SELECT 1 FROM docs WHERE path='content/missions/same.md'").get(), undefined);
  rmSync(oversize);
  searchContent(root, { query: "newword" });
  assert.equal(check.prepare("SELECT 1 FROM docs WHERE path='content/missions/same.md'").get(), undefined);
  check.close();
  const holdDir = join(root, "content", "missions", "held");
  write("missions/held/page.md", "heldmarker");
  searchContent(root, { query: "heldmarker" });
  const list = fs.readdirSync;
  fs.readdirSync = ((dir: fs.PathLike, options: any) => {
    if (dir === holdDir) throw new Error("fixture directory unavailable");
    return list(dir, options);
  }) as typeof list;
  try {
    const unavailable = searchContent(root, { query: "heldmarker" });
    assert(unavailable.incomplete && !unavailable.hits.length);
    const saved = new Database(dbFile, { readonly: true });
    try {
      assert(saved.prepare("SELECT 1 FROM docs WHERE path='content/missions/held/page.md'").get());
    } finally {
      saved.close();
    }
  } finally {
    fs.readdirSync = list;
  }
  assert.equal(searchContent(root, { query: "heldmarker" }).hits.length, 1);
  const outside = join(root, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "escape.md"), "escape");
  let madeLink = true;
  try {
    symlinkSync(
      outside,
      join(root, "content", "missions", "escape"),
      process.platform === "win32" ? "junction" : "dir",
    );
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EPERM") throw e;
    madeLink = false;
  }
  const escaped = searchContent(root, { query: "escape" });
  assert.equal(escaped.hits.length, 0);
  if (madeLink) {
    assert.throws(() => readContent(root, "content/missions/escape/escape.md"), /alias/);
    assert(escaped.incomplete);
    symlinkSync(
      join(root, "content", "projects", "owner"),
      join(root, "content", "missions", "inside"),
      process.platform === "win32" ? "junction" : "dir",
    );
    assert.throws(() => readContent(root, "content/missions/inside/a.md"), /alias/);
  }

  const moveRoot = join(root, "move-restore");
  const mover = fileURLToPath(new URL("../../../ops/scripts/move-content.mjs", import.meta.url));
  const original = "projects/document";
  const moved = "vault/document";
  const trashed = ".trash/document";
  const incoming = "content/missions/linker/README.md";
  const evidencePath = join(moveRoot, "content", original, "docs", "field notes.md");
  mkdirSync(join(evidencePath, ".."), { recursive: true });
  mkdirSync(join(moveRoot, incoming, ".."), { recursive: true });
  writeFileSync(evidencePath, "---\nkind: field_report\n---\n# Field notes\nBluestone marker.\n");
  writeFileSync(join(moveRoot, incoming), "[Evidence](../../projects/document/docs/field%20notes.md#measurement)\n");
  const readHit = () => searchContent(moveRoot, { query: "Bluestone", kind: "field_report" }).hits[0];
  const checkHit = (folder: string) => {
    const hit = readHit();
    assert.equal(hit.path, `content/${folder}/docs/field notes.md`);
    assert.deepEqual(hit.linkedFrom, [incoming]);
  };
  const runMove = (...args: string[]) => {
    const run = spawnSync(process.execPath, [mover, ...args], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout + run.stderr);
  };
  checkHit(original);
  runMove("--ws", moveRoot, "--move", `${original}=${moved}`, "--backup", join(moveRoot, "move-backup"), "--apply", "--allow-running");
  checkHit(moved);
  assert.match(fs.readFileSync(join(moveRoot, incoming), "utf8"), /vault\/document\/docs\/field%20notes\.md#measurement/);
  const trashBackup = join(moveRoot, "trash-backup");
  runMove("--ws", moveRoot, "--move", `${moved}=${trashed}`, "--backup", trashBackup, "--apply", "--allow-running");
  assert.equal(readHit(), undefined);
  runMove("--rollback", join(trashBackup, "manifest.json"));
  checkHit(moved);

  // Set up steady-state & future-mtime fixtures before the 512/1024 rebuilds so their files age past the racy window naturally.
  const steadyRoot = join(root, "steady-freshness");
  const steadyAlpha = join(steadyRoot, "content", "missions", "alpha", "README.md");
  const steadyBeta = join(steadyRoot, "content", "missions", "beta", "README.md");
  const steadySame = join(steadyRoot, "content", "missions", "alpha", "same.md");
  mkdirSync(join(steadyAlpha, ".."), { recursive: true });
  mkdirSync(join(steadyBeta, ".."), { recursive: true });
  writeFileSync(steadyAlpha, "# Alpha\nalpha steadyold token\n");
  writeFileSync(steadyBeta, "# Beta\nbeta steadybeta token\n");
  writeFileSync(steadySame, "oldmark");
  utimesSync(steadySame, 10000, 10000);
  const futureRoot = join(root, "future-mtimes");
  const futureTime = new Date(Date.now() + 3_600_000);
  for (let i = 0; i < 18; i++) {
    const dir = join(futureRoot, "content", "missions", `future-${i}`);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "README.md");
    writeFileSync(file, `# Future ${i}\nfuturetoken${i}\n`);
    utimesSync(file, futureTime, futureTime);
    utimesSync(dir, futureTime, futureTime);
  }
  const steadyCreatedAt = Date.now();
  assert.equal(searchContent(steadyRoot, { query: "steadyold" }).hits.length, 1);
  assert.equal(searchContent(futureRoot, { query: "futuretoken0" }).hits.length, 1);

  for (const fixture of [
    { name: "software-project", count: 512, kind: "design_note", tags: "implementation build deploy" },
    { name: "document-project", count: 1024, kind: "field_report", tags: "measurement evidence report" },
  ]) {
    const fixtureRoot = join(root, fixture.name);
    for (let i = 0; i < fixture.count; i++) {
      const folder = join(fixtureRoot, "content", "projects", fixture.name, `section-${Math.floor(i / 16)}`);
      mkdirSync(folder, { recursive: true });
      const text = `---\nkind: ${fixture.kind}\n---\n# Fixture page ${i}\n${fixture.tags.repeat(20)}\n`;
      writeFileSync(join(folder, `page-${i}.md`), text);
    }
    const cold = rebuildContentIndex(fixtureRoot);
    const warm = rebuildContentIndex(fixtureRoot);
    assert.equal(cold.indexed, fixture.count);
    assert.equal(warm.refreshed, fixture.count);
    console.log(`index rebuild ${fixture.name} (${fixture.count} Markdown files): ${cold.elapsedMs} ms cold, ${warm.elapsedMs} ms repeat`);
  }

  // Ensure steady-state and future-mtime fixtures are past the 2s racy-clean window, then settle their verifiedAt once.
  const remainMs = 2150 - (Date.now() - steadyCreatedAt);
  if (remainMs > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, remainMs);
  assert.equal(searchContent(steadyRoot, { query: "steadyold" }).hits.length, 1);
  assert.equal(searchContent(futureRoot, { query: "futuretoken0" }).hits.length, 1);

  const countReaddirs = <T>(fn: () => T): { value: T; calls: number } => {
    let calls = 0;
    const origReaddir = fs.readdirSync;
    fs.readdirSync = ((...a: Parameters<typeof origReaddir>) => {
      calls++;
      return origReaddir(...a);
    }) as typeof origReaddir;
    try {
      return { value: fn(), calls };
    } finally {
      fs.readdirSync = origReaddir;
    }
  };

  // 1. Steady-state fast path skips workspace directory walks (0 readdirSync calls),
  //    including with alternate path casing/slashes on Windows and far-future mtimes.
  {
    const { value: res, calls } = countReaddirs(() => searchContent(steadyRoot, { query: "steadyold" }));
    assert.equal(res.hits.length, 1);
    assert.equal(res.refreshed, 0);
    assert.equal(res.incomplete, false);
    assert.equal(calls, 0);

    if (process.platform === "win32") {
      for (const variant of [steadyRoot.toLowerCase(), steadyRoot.toUpperCase(), steadyRoot.replaceAll("\\", "/").toLowerCase()]) {
        const v = countReaddirs(() => searchContent(variant, { query: "steadyold" }));
        assert.equal(v.value.hits.length, 1);
        assert.equal(v.value.refreshed, 0);
        assert.equal(v.calls, 0);
      }
    }

    const futureRes = countReaddirs(() => searchContent(futureRoot, { query: "futuretoken17" }));
    assert.equal(futureRes.value.hits.length, 1);
    assert.equal(futureRes.value.refreshed, 0);
    assert.equal(futureRes.calls, 0);
  }

  // 2. Immediate same-tick edit on steady-state cache is reflected synchronously.
  writeFileSync(steadyAlpha, "# Alpha\nalpha immediate edit\n");
  const edited = searchContent(steadyRoot, { query: "immediate edit" });
  assert.equal(edited.hits.length, 1);
  assert.equal(edited.refreshed, 1);
  assert.equal(searchContent(steadyRoot, { query: "steadyold" }).hits.length, 0);

  // 3. Same-size / same-mtime edits: post-racy (via ctimeMs), same-tick (via racy-clean digest),
  //    and same-tick alongside another file edit.
  writeFileSync(steadySame, "newmark");
  utimesSync(steadySame, 10000, 10000);
  assert.equal(searchContent(steadyRoot, { query: "newmark" }).hits.length, 1);
  assert.equal(searchContent(steadyRoot, { query: "oldmark" }).hits.length, 0);
  writeFileSync(steadySame, "endmark");
  utimesSync(steadySame, 10000, 10000);
  assert.equal(searchContent(steadyRoot, { query: "endmark" }).hits.length, 1);
  assert.equal(searchContent(steadyRoot, { query: "newmark" }).hits.length, 0);
  writeFileSync(steadyAlpha, "# Alpha\nalpha paired edit\n");
  writeFileSync(steadySame, "pairmrk");
  utimesSync(steadySame, 10000, 10000);
  assert.equal(searchContent(steadyRoot, { query: "paired edit" }).hits.length, 1);
  assert.equal(searchContent(steadyRoot, { query: "pairmrk" }).hits.length, 1);
  assert.equal(searchContent(steadyRoot, { query: "endmark" }).hits.length, 0);

  // 4. Immediate create, rename (including case-only rename and directory rename), and delete on cached workspace.
  const createdFile = join(steadyRoot, "content", "missions", "alpha", "created.md");
  const renamedFile = join(steadyRoot, "content", "missions", "alpha", "renamed.md");
  const renamedUpper = join(steadyRoot, "content", "missions", "alpha", "RENAMED.md");
  writeFileSync(createdFile, "# Created\ncreatedfresh token\n");
  const createdRes = searchContent(steadyRoot, { query: "createdfresh" });
  assert.equal(createdRes.hits.length, 1);
  assert.equal(createdRes.refreshed, 1);
  renameSync(createdFile, renamedFile);
  const renamedRes = searchContent(steadyRoot, { query: "createdfresh" });
  assert.equal(renamedRes.hits.length, 1);
  assert.equal(renamedRes.hits[0].path, "content/missions/alpha/renamed.md");
  renameSync(renamedFile, renamedUpper);
  const upperRes = searchContent(steadyRoot, { query: "createdfresh" });
  assert.equal(upperRes.hits.length, 1);
  assert.equal(upperRes.hits[0].path, "content/missions/alpha/RENAMED.md");
  rmSync(renamedUpper);
  assert.equal(searchContent(steadyRoot, { query: "createdfresh" }).hits.length, 0);
  const movedDirFrom = join(steadyRoot, "content", "missions", "gamma");
  const movedDirTo = join(steadyRoot, "content", "missions", "gamma-moved");
  mkdirSync(movedDirFrom, { recursive: true });
  writeFileSync(join(movedDirFrom, "README.md"), "# Gamma\ngammamovetoken\n");
  assert.equal(searchContent(steadyRoot, { query: "gammamovetoken" }).hits[0]?.path, "content/missions/gamma/README.md");
  renameSync(movedDirFrom, movedDirTo);
  assert.equal(searchContent(steadyRoot, { query: "gammamovetoken" }).hits[0]?.path, "content/missions/gamma-moved/README.md");
  rmSync(movedDirTo, { recursive: true, force: true });
  assert.equal(searchContent(steadyRoot, { query: "gammamovetoken" }).hits.length, 0);

  // 5. Visibility / config changes invalidate cached freshness immediately and fail closed on invalid config.
  const steadyConfig = join(steadyRoot, "dodd.config.yaml");
  writeFileSync(steadyConfig, "contentIndex:\n  ownerPrivateFolders: [missions/beta]\n");
  assert.equal(searchContent(steadyRoot, { query: "steadybeta" }).hits.length, 0);
  writeFileSync(steadyConfig, "contentIndex:\n  ownerPrivateFolders: []\n");
  assert.equal(searchContent(steadyRoot, { query: "steadybeta" }).hits.length, 1);
  writeFileSync(steadyConfig, "contentIndex: [broken: yaml: :\n");
  assert.throws(() => searchContent(steadyRoot, { query: "steadybeta" }), /configuration/);
  writeFileSync(steadyConfig, "contentIndex:\n  ownerPrivateFolders: []\n");
  assert.equal(searchContent(steadyRoot, { query: "steadybeta" }).hits.length, 1);

  // 6. External SQLite DML mutation (normal rollback, WAL mode, in-place restore, hot journal, corruption)
  //    invalidates the snapshot and rebuilds authoritatively from workspace files (or fails consistently on corrupt DB).
  const steadyDb = join(steadyRoot, ".dodd", "index", "content.db");
  {
    const ext = new Database(steadyDb);
    ext.exec(
      "DELETE FROM knowledge_terms WHERE rowid=(SELECT rowid FROM docs WHERE path='content/missions/beta/README.md');" +
        "DELETE FROM docs_fts WHERE rowid=(SELECT rowid FROM docs WHERE path='content/missions/beta/README.md');" +
        "DELETE FROM docs WHERE path='content/missions/beta/README.md';" +
        "DELETE FROM links WHERE from_path='content/missions/beta/README.md';" +
        "UPDATE docs_fts SET body='poisoned rollback text' WHERE path='content/missions/alpha/README.md';",
    );
    ext.close();
  }
  const recoveredExt = searchContent(steadyRoot, { query: "steadybeta" });
  assert.equal(recoveredExt.hits.length, 1);
  assert.equal(recoveredExt.refreshed, recoveredExt.indexed);
  assert.equal(searchContent(steadyRoot, { query: "poisoned rollback" }).hits.length, 0);

  // 6b. External WAL-mode SQLite DML (leaves no -wal after close, unchanged header counters, format bytes = 2).
  {
    const extWal = new Database(steadyDb);
    extWal.pragma("journal_mode = WAL");
    extWal.exec(
      "DELETE FROM knowledge_terms WHERE rowid=(SELECT rowid FROM docs WHERE path='content/missions/beta/README.md');" +
        "DELETE FROM docs_fts WHERE rowid=(SELECT rowid FROM docs WHERE path='content/missions/beta/README.md');" +
        "DELETE FROM docs WHERE path='content/missions/beta/README.md';" +
        "UPDATE docs_fts SET body='poisoned wal text' WHERE path='content/missions/alpha/README.md';",
    );
    extWal.close();
  }
  assert.equal(fs.existsSync(`${steadyDb}-wal`), false);
  assert.equal(fs.readFileSync(steadyDb)[18], 2);
  const recoveredWal = searchContent(steadyRoot, { query: "steadybeta" });
  assert.equal(recoveredWal.hits.length, 1);
  assert.equal(recoveredWal.refreshed, recoveredWal.indexed);
  assert.equal(searchContent(steadyRoot, { query: "poisoned wal" }).hits.length, 0);
  assert.equal(fs.readFileSync(steadyDb)[18], 1);

  // 6c. In-place DB overwrite / backup restore (cross-workspace and same-workspace older backup).
  {
    const restoreA = join(root, "restore-a");
    const restoreB = join(root, "restore-b");
    mkdirSync(join(restoreA, "content", "missions", "one"), { recursive: true });
    mkdirSync(join(restoreB, "content", "missions", "one"), { recursive: true });
    writeFileSync(join(restoreA, "content", "missions", "one", "README.md"), "# Restore\nrestoreTokenAlpha111\n");
    writeFileSync(join(restoreB, "content", "missions", "one", "README.md"), "# Restore\nrestoreTokenBravo222\n");
    assert.equal(searchContent(restoreA, { query: "restoreTokenAlpha111" }).hits.length, 1);
    assert.equal(searchContent(restoreB, { query: "restoreTokenBravo222" }).hits.length, 1);
    const dbA = join(restoreA, ".dodd", "index", "content.db");
    const dbB = join(restoreB, ".dodd", "index", "content.db");
    const backupA = join(root, "restore-a-v1.db");
    copyFileSync(dbA, backupA);
    // Cross-workspace in-place overwrite (warm cache)
    const statBefore = fs.statSync(dbA);
    copyFileSync(dbB, dbA);
    utimesSync(dbA, statBefore.atime, statBefore.mtime);
    assert.equal(searchContent(restoreA, { query: "restoreTokenBravo222" }).hits.length, 0);
    assert.equal(searchContent(restoreA, { query: "restoreTokenAlpha111" }).hits.length, 1);
    // Cross-workspace in-place overwrite (cold process / cleared cache)
    clearContentIndexCache(restoreA);
    copyFileSync(dbB, dbA);
    assert.equal(searchContent(restoreA, { query: "restoreTokenBravo222" }).hits.length, 0);
    assert.equal(searchContent(restoreA, { query: "restoreTokenAlpha111" }).hits.length, 1);
    // Same-workspace older backup restore after edit
    writeFileSync(join(restoreA, "content", "missions", "one", "README.md"), "# Restore\nrestoreTokenGamma333\n");
    assert.equal(searchContent(restoreA, { query: "restoreTokenGamma333" }).hits.length, 1);
    const statV2 = fs.statSync(dbA);
    copyFileSync(backupA, dbA);
    utimesSync(dbA, statV2.atime, statV2.mtime);
    assert.equal(searchContent(restoreA, { query: "restoreTokenAlpha111" }).hits.length, 0);
    assert.equal(searchContent(restoreA, { query: "restoreTokenGamma333" }).hits.length, 1);
  }

  // 6d. Hot journal, logical table loss, newer-schema guard, and physically corrupt DB (no stale snapshot persists).
  {
    const corruptRoot = join(root, "corrupt-db");
    mkdirSync(join(corruptRoot, "content", "missions", "one"), { recursive: true });
    writeFileSync(join(corruptRoot, "content", "missions", "one", "README.md"), "# Corrupt test\ncorruptRecoveryToken\n");
    assert.equal(searchContent(corruptRoot, { query: "corruptRecoveryToken" }).hits.length, 1);
    const corruptDb = join(corruptRoot, ".dodd", "index", "content.db");

    // Hot rollback journal invalidates snapshot and rebuilds cleanly.
    writeFileSync(`${corruptDb}-journal`, Buffer.alloc(512, 0));
    const afterJournal = searchContent(corruptRoot, { query: "corruptRecoveryToken" });
    assert.equal(afterJournal.hits.length, 1);
    assert.equal(afterJournal.refreshed, 1);
    rmSync(`${corruptDb}-journal`, { force: true });

    // Dropping docs_fts while keeping version=6 recovers cleanly on searchContent.
    const dropConn = new Database(corruptDb);
    dropConn.exec("DROP TABLE docs_fts");
    dropConn.close();
    assert.equal(searchContent(corruptRoot, { query: "corruptRecoveryToken" }).hits.length, 1);

    // Newer schema version still refuses without wiping DB or leaving stale snapshot.
    const newerConn = new Database(corruptDb);
    newerConn.exec("UPDATE meta SET value='99' WHERE key='version'");
    newerConn.close();
    assert.throws(() => searchContent(corruptRoot, { query: "corruptRecoveryToken" }), /Newer content index schema/);
    rmSync(corruptDb);
    assert.equal(searchContent(corruptRoot, { query: "corruptRecoveryToken" }).hits.length, 1);

    // Physically corrupt page 2 (preserving 100-byte header and file size) fails consistently
    // with baseline SQLite error and evicts snapshot so recovery works once DB is removed.
    const raw = fs.readFileSync(corruptDb);
    assert(raw.length >= 8192);
    const corrupted = Buffer.from(raw);
    corrupted.fill(0xff, 4096, 8192);
    writeFileSync(corruptDb, corrupted);
    assert.throws(() => searchContent(corruptRoot, { query: "corruptRecoveryToken" }), /malformed|corrupt/i);
    // Corrupt non-SQLite header also fails consistently without stale cache.
    writeFileSync(corruptDb, "not a sqlite database");
    assert.throws(() => searchContent(corruptRoot, { query: "corruptRecoveryToken" }), /not a database/i);
    // Documented recovery: removing the corrupt index file regenerates cleanly from workspace files.
    rmSync(corruptDb);
    const rebuiltAfterCorrupt = searchContent(corruptRoot, { query: "corruptRecoveryToken" });
    assert.equal(rebuiltAfterCorrupt.hits.length, 1);
    assert.equal(rebuiltAfterCorrupt.refreshed, 1);
  }

  // 7. Active lock is still honored even when a snapshot is cached.
  const steadyLock = `${steadyDb}.lock`;
  writeFileSync(steadyLock, JSON.stringify({ pid: process.pid, started: Date.now() }));
  assert.throws(() => searchContent(steadyRoot, { query: "steadybeta" }), /being refreshed/);
  rmSync(steadyLock);

  // 8. New link boundary inside a cached directory fails closed with incomplete=true.
  if (madeLink) {
    const cachedLink = join(steadyRoot, "content", "missions", "alpha", "ext-link");
    symlinkSync(outside, cachedLink, process.platform === "win32" ? "junction" : "dir");
    try {
      const linkRes = searchContent(steadyRoot, { query: "escape" });
      assert.equal(linkRes.hits.length, 0);
      assert.equal(linkRes.incomplete, true);
    } finally {
      rmSync(cachedLink, { recursive: true, force: true });
    }
    assert.equal(searchContent(steadyRoot, { query: "steadybeta" }).incomplete, false);
  }

  // 9. Unreadable directory error on cached workspace falls back cleanly and recovers.
  {
    const betaDir = join(steadyRoot, "content", "missions", "beta");
    const fsMut = fs as unknown as { lstatSync: typeof fs.lstatSync };
    const origLstat = fs.lstatSync;
    const origReaddir = fs.readdirSync;
    fsMut.lstatSync = ((p: fs.PathLike, opts?: any) => {
      if (p === betaDir) throw new Error("simulated lstat EACCES");
      return origLstat(p, opts);
    }) as typeof origLstat;
    fs.readdirSync = ((p: fs.PathLike, opts?: any) => {
      if (p === betaDir) throw new Error("simulated readdir EACCES");
      return origReaddir(p, opts);
    }) as typeof origReaddir;
    try {
      const failRes = searchContent(steadyRoot, { query: "steadybeta" });
      assert.equal(failRes.incomplete, true);
      assert.equal(failRes.hits.length, 0);
    } finally {
      fsMut.lstatSync = origLstat;
      fs.readdirSync = origReaddir;
    }
    assert.equal(searchContent(steadyRoot, { query: "steadybeta" }).hits.length, 1);
  }

  // 10. Workspace isolation, bounded LRU eviction (>16 workspaces), and explicit cache clear.
  const isoA = join(root, "iso-a");
  const isoB = join(root, "iso-b");
  mkdirSync(join(isoA, "content", "missions", "shared"), { recursive: true });
  mkdirSync(join(isoB, "content", "missions", "shared"), { recursive: true });
  writeFileSync(join(isoA, "content", "missions", "shared", "README.md"), "# Shared\nisoAlphaOnly\n");
  writeFileSync(join(isoB, "content", "missions", "shared", "README.md"), "# Shared\nisoBetaOnly\n");
  assert.equal(searchContent(isoA, { query: "isoAlphaOnly" }).hits.length, 1);
  assert.equal(searchContent(isoB, { query: "isoBetaOnly" }).hits.length, 1);
  assert.equal(searchContent(isoA, { query: "isoBetaOnly" }).hits.length, 0);
  assert.equal(searchContent(isoB, { query: "isoAlphaOnly" }).hits.length, 0);
  if (madeLink) {
    const isoAlias = join(root, "iso-a-alias");
    symlinkSync(isoA, isoAlias, process.platform === "win32" ? "junction" : "dir");
    try {
      assert.equal(searchContent(isoAlias, { query: "isoAlphaOnly" }).hits.length, 1);
      writeFileSync(join(isoA, "content", "missions", "shared", "README.md"), "# Shared\nisoAlphaUpdated\n");
      assert.equal(searchContent(isoAlias, { query: "isoAlphaUpdated" }).hits.length, 1);
      assert.equal(searchContent(isoAlias, { query: "isoAlphaOnly" }).hits.length, 0);
    } finally {
      rmSync(isoAlias, { recursive: true, force: true });
    }
  }
  for (let i = 0; i < 18; i++) {
    const lruWs = join(root, `lru-${i}`);
    mkdirSync(join(lruWs, "content", "missions", "one"), { recursive: true });
    writeFileSync(join(lruWs, "content", "missions", "one", "README.md"), `# LRU ${i}\nlruMarker${i}\n`);
    assert.equal(searchContent(lruWs, { query: `lruMarker${i}` }).hits.length, 1);
  }
  assert.equal(searchContent(join(root, "lru-0"), { query: "lruMarker0" }).hits.length, 1);
  clearContentIndexCache(steadyRoot);
  assert.equal(searchContent(steadyRoot, { query: "steadybeta" }).hits.length, 1);
  clearContentIndexCache();

  console.log("content-index selftest passed");
} finally {
  clearContentIndexCache();
  rmSync(root, { recursive: true, force: true });
}
