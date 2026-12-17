import Database from "better-sqlite3";
import fs from "node:fs";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, utimesSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  contentPayload,
  indexedNonmatches,
  MAX_FILE_BYTES,
  MAX_RESPONSE_CHARS,
  readContent,
  rebuildContentIndex,
  searchContent,
} from "./index.ts";

// The index walks canonical paths, including through macOS's /var alias.
const root = fs.realpathSync(mkdtempSync(join(tmpdir(), "dodd-content-index-")));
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
  console.log("content-index selftest passed");
} finally {
  rmSync(root, { recursive: true, force: true });
}
