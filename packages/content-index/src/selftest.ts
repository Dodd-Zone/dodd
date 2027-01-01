import Database from "better-sqlite3";
import fs from "node:fs";
import assert from "node:assert/strict";
import { copyFileSync, linkSync, mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync, utimesSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { place, processBirth } from "@dodd/core-lib/lock-owner";
import {
  clearContentIndexCache,
  contentPayload,
  indexedNonmatches,
  MAX_FILE_BYTES,
  MAX_RESPONSE_CHARS,
  readContent,
  rebuildContentIndex,
  rebuildContentIndexAsync,
  searchContent,
  searchContentAsync,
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
  // File names, paths, versions and words with an apostrophe are found as they are written.
  const named = join(root, "content", "missions", "one", "names.md");
  writeFileSync(named, "# Names\nChanged auth.ts on feat/login-page after /api/brief of 1.42.0. Don't merge. Next: src/app.\n");
  for (const query of ["auth.ts", "feat/login-page", "/api/brief", "1.42.0", "Don't", "\"auth.ts\"", "Next: ... merge."])
    assert.equal(searchContent(root, { query, ...policy }).hits[0]?.path, "content/missions/one/names.md", query);
  // An accent as a mark of its own (macOS file names) is part of the word, in the query as in the text.
  writeFileSync(named, "# Names\nLe résumé de Zürich.\n");
  for (const query of ["résumé", "Zürich"].flatMap((word) => [word.normalize("NFC"), word.normalize("NFD")]))
    assert.equal(searchContent(root, { query, ...policy }).hits[0]?.path, "content/missions/one/names.md", JSON.stringify(query));
  writeFileSync(named, "# Names\nChanged auth.ts.\n");
  assert.equal(searchContent(root, { query: "ts.auth", ...policy }).hits.length, 0, "the parts in another order are another name");
  // `since` starts at the user's midnight: a file changed that night counts, one from the evening before doesn't.
  const zone = process.env.TZ;
  try {
    for (const tz of ["Asia/Tokyo", "America/New_York"]) {
      process.env.TZ = tz;
      for (const [hour, hits] of [[2, 1], [-2, 0]]) {
        const changed = new Date(2026, 11, 25, hour);
        utimesSync(named, changed, changed);
        assert.equal(searchContent(root, { query: "auth.ts", since: "2026-12-25", ...policy }).hits.length, hits, `${tz}, ${hour} h from midnight`);
      }
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
  rmSync(named);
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
  assert.throws(() => searchContent(root, { query: "newword" }), /being refreshed \(process \d+\).*in another container that shares the folder, it is safe to delete \.dodd\/index\/content\.db\.lock/);
  // The number is another process's now: the one that took the lock started at another time.
  writeFileSync(lock, JSON.stringify({ pid: process.pid, started: Date.now(), birth: processBirth(process.pid) }));
  assert.throws(() => rebuildContentIndex(root), /being refreshed/);
  writeFileSync(lock, JSON.stringify({ pid: process.pid, started: Date.now(), birth: "another start", at: "linux another-host pid:[1]" }));
  assert.throws(() => rebuildContentIndex(root), /being refreshed/, "a living holder in another container can have this number");
  writeFileSync(lock, JSON.stringify({ pid: process.pid, started: Date.now(), birth: "another start", at: place() }));
  rebuildContentIndex(root);
  assert.equal(fs.existsSync(lock), false);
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
  assert.equal(searchContent(steadyRoot, { query: "steadyold" }).hits.length, 1);
  assert.equal(searchContent(futureRoot, { query: "futuretoken0" }).hits.length, 1);

  // Pre-create witness, no-op, and two-process fixtures before the 512/1024 rebuilds so their directory ctimes age past RACY_WINDOW_MS naturally.
  const noopRoot = join(root, "noop-writes");
  const pastTime = new Date(Date.now() - 120_000);
  for (let i = 0; i < 6; i++) {
    const f = join(noopRoot, "content", "missions", `m-${i}`, "README.md");
    mkdirSync(join(f, ".."), { recursive: true });
    writeFileSync(f, `# Noop ${i}\nnooptoken${i} sharednoop\n`);
    utimesSync(f, pastTime, pastTime);
    utimesSync(join(f, ".."), pastTime, pastTime);
  }
  const witRoot = join(root, "witness-checks");
  const witFileA = join(witRoot, "content", "missions", "alpha", "README.md");
  const witFileB = join(witRoot, "content", "missions", "beta", "README.md");
  const witFileC = join(witRoot, "content", "missions", "gamma", "README.md");
  for (const [file, body] of [
    [witFileA, "# Alpha\nalphaWitnessTok commonWitness\n"],
    [witFileB, "# Beta\nbetaWitnessTok commonWitness\n"],
    [witFileC, "# Gamma\ngammaWitnessTok commonWitness\n"],
  ] as const) {
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, body);
    utimesSync(file, pastTime, pastTime);
    utimesSync(join(file, ".."), pastTime, pastTime);
  }
  const sharedRoot = join(root, "two-proc-shared");
  for (let i = 0; i < 20; i++) {
    const folder = i === 1 ? "beta" : `m-${i}`;
    const f = join(sharedRoot, "content", "missions", folder, "README.md");
    mkdirSync(join(f, ".."), { recursive: true });
    writeFileSync(f, `# Shared ${i}\nsharedtok${i} sharedall\n`);
    utimesSync(f, pastTime, pastTime);
    utimesSync(join(f, ".."), pastTime, pastTime);
  }
  const g1Root = join(root, "g1-cold-regressions");
  const g1FileA = join(g1Root, "content", "missions", "alpha", "README.md");
  const g1FileB = join(g1Root, "content", "projects", "beta", "README.md");
  const g1HoldSub = join(g1Root, "content", "missions", "held-periodic");
  const g1HoldFile = join(g1HoldSub, "page.md");
  for (const [p, body] of [
    [g1FileA, "---\ntype: mission\nproject: DEMO\nstatus: active\n---\n# Alpha\nalphaPeriodicTok [[projects/beta]]\n"],
    [
      g1FileB,
      "---\nkind: design_note\nproject: DEMO\n---\n# Beta\nbetaPeriodicTok ZebraMixedTok CAF\u00c9 \u00dcBER [Alpha](../../missions/alpha/README.md)\n",
    ],
    [g1HoldFile, "# Held\nheldPeriodicTok\n"],
  ] as const) {
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, body, "utf8");
    utimesSync(p, pastTime, pastTime);
    utimesSync(join(p, ".."), pastTime, pastTime);
  }

  // The wait below counts from here, after the last of these fixtures exists. A folder changed less than
  // RACY_WINDOW_MS before it was read is read again on the next search, which the zero-readdir checks count.
  const fixturesCreatedAt = Date.now();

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

  // Ensure the fixtures made above are past the 2s racy-clean window, then settle the verifiedAt of two once.
  const remainMs = 2150 - (Date.now() - fixturesCreatedAt);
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
  // An unknown tag is no error, and is not reported.
  {
    const said: string[] = [];
    const emit = process.emitWarning;
    process.emitWarning = ((warning: string | Error) => void said.push(String(warning))) as typeof process.emitWarning;
    try {
      writeFileSync(steadyConfig, "jobs:\n  one:\n    note: !made-up abc\ncontentIndex:\n  ownerPrivateFolders: [missions/beta]\n");
      assert.equal(searchContent(steadyRoot, { query: "steadybeta" }).hits.length, 0);
    } finally {
      process.emitWarning = emit;
    }
    assert.deepEqual(said, []);
  }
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

    // Newer schema version still refuses without wiping DB, altering witness, or leaving stale snapshot.
    const stateBeforeNewer = fs.readFileSync(`${corruptDb}.state`, "utf8");
    const newerConn = new Database(corruptDb);
    newerConn.exec("UPDATE meta SET value='99' WHERE key='version'");
    newerConn.close();
    assert.throws(() => searchContent(corruptRoot, { query: "corruptRecoveryToken" }), /Newer content index schema/);
    assert.equal(fs.readFileSync(`${corruptDb}.state`, "utf8"), stateBeforeNewer);
    {
      const checkNewer = new Database(corruptDb, { readonly: true });
      try {
        assert.equal(checkNewer.prepare("SELECT value FROM meta WHERE key='version'").pluck().get(), "99");
      } finally {
        checkNewer.close();
      }
    }
    rmSync(corruptDb);
    assert.equal(searchContent(corruptRoot, { query: "corruptRecoveryToken" }).hits.length, 1);

    // A physically corrupt page 2 (preserving 100-byte header and file size) or a header that is not SQLite's: the
    // index is made anew from the workspace files, in both ways of searching, and no stale snapshot answers.
    const raw = fs.readFileSync(corruptDb);
    assert(raw.length >= 8192);
    const corrupted = Buffer.from(raw);
    corrupted.fill(0xff, 4096, 8192);
    let turn = 0;
    for (const damage of [corrupted, "not a sqlite database"]) {
      for (const search of [searchContent, searchContentAsync]) {
        writeFileSync(join(corruptRoot, "content", "missions", "one", "README.md"), `# Corrupt test\ncorruptRecoveryToken turn${++turn}\n`);
        writeFileSync(corruptDb, damage);
        assert.equal((await search(corruptRoot, { query: `turn${turn}` })).hits.length, 1);
        assert.equal((await search(corruptRoot, { query: "corruptRecoveryToken" })).refreshed, 0, "the new index is kept");
      }
    }
    // Removing the index file by hand regenerates it too.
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

  // 11. No-op searches avoid persistent writes (both warm and cold readers) and preserve witness/nonce.
  {
    const built = searchContent(noopRoot, { query: "sharednoop" });
    assert.equal(built.indexed, 6);
    assert.equal(built.refreshed, 6);

    const noopDb = join(noopRoot, ".dodd", "index", "content.db");
    const noopState = `${noopDb}.state`;
    assert.equal(fs.existsSync(noopState), true);

    const snapshotDisk = () => {
      const dbStat = fs.lstatSync(noopDb, { bigint: true });
      const stStat = fs.lstatSync(noopState, { bigint: true });
      const dbConn = new Database(noopDb, { readonly: true });
      let nonce: string | undefined;
      try {
        nonce = dbConn.prepare("SELECT value FROM meta WHERE key='snapshotNonce'").pluck().get() as string | undefined;
      } finally {
        dbConn.close();
      }
      return {
        dbFp: `${dbStat.ino}/${dbStat.size}/${dbStat.mtimeNs}/${dbStat.ctimeNs}`,
        dbHeader: fs.readFileSync(noopDb).subarray(0, 100).toString("hex"),
        stFp: `${stStat.ino}/${stStat.size}/${stStat.mtimeNs}/${stStat.ctimeNs}`,
        stBody: fs.readFileSync(noopState, "utf8"),
        nonce,
      };
    };

    const beforeNoop = snapshotDisk();
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);

    // Warm repeat search does zero persistent writes and zero readdirSync calls.
    const warmNoop = countReaddirs(() => searchContent(noopRoot, { query: "nooptoken2" }));
    assert.equal(warmNoop.value.hits.length, 1);
    assert.equal(warmNoop.value.refreshed, 0);
    assert.equal(warmNoop.calls, 0);
    assert.deepEqual(snapshotDisk(), beforeNoop);

    // Cold search (cleared in-process snapshot) adopts existing witnessed DB with zero writes.
    clearContentIndexCache(noopRoot);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    const coldNoop = searchContent(noopRoot, { query: "nooptoken3" });
    assert.equal(coldNoop.hits.length, 1);
    assert.equal(coldNoop.refreshed, 0);
    assert.deepEqual(snapshotDisk(), beforeNoop);

    // Next search after cold adoption hits fast path with zero readdirSync calls.
    const postCold = countReaddirs(() => searchContent(noopRoot, { query: "nooptoken4" }));
    assert.equal(postCold.value.hits.length, 1);
    assert.equal(postCold.value.refreshed, 0);
    assert.equal(postCold.calls, 0);
    assert.deepEqual(snapshotDisk(), beforeNoop);
  }

  // 12. Upgrade from pre-witness (v0.61.1-style) DB, cold external rollback/WAL DML,
  //     witness validation, link refusal, inconsistent files, failed publication, and conservative indexedNonmatches.
  {
    const fileA = witFileA;
    const witDb = join(witRoot, ".dodd", "index", "content.db");
    const witState = `${witDb}.state`;

    const init = searchContent(witRoot, { query: "commonWitness" });
    assert.equal(init.indexed, 3);
    assert.equal(init.refreshed, 3);
    // Witnessed DB enables conservative trigram nonmatch pruning.
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(["missions/beta/README.md"]),
    );

    // 12a. Ordinary upgrade from pre-witness DB (v0.61.1 layout: version=6, no snapshotNonce/workspaceHash/state file).
    clearContentIndexCache(witRoot);
    rmSync(witState, { force: true });
    {
      const legacy = new Database(witDb);
      legacy.exec("DELETE FROM meta WHERE key IN ('snapshotNonce', 'workspaceHash')");
      legacy.close();
    }
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(),
    );
    const upgraded = searchContent(witRoot, { query: "alphaWitnessTok" });
    assert.equal(upgraded.hits.length, 1);
    assert.equal(upgraded.refreshed, 3);
    assert.equal(fs.existsSync(witState), true);
    assert.equal(countReaddirs(() => searchContent(witRoot, { query: "betaWitnessTok" })).calls, 0);
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(["missions/beta/README.md"]),
    );

    // 12b. Cold-process external rollback DML is caught by witness mismatch AND ignored by indexedNonmatches.
    clearContentIndexCache(witRoot);
    {
      const ext = new Database(witDb);
      ext.exec(
        "UPDATE docs_fts SET body='coldRollbackPoison' WHERE path='content/missions/alpha/README.md';" +
          "DELETE FROM knowledge_terms WHERE rowid=(SELECT rowid FROM docs WHERE path='content/missions/alpha/README.md');",
      );
      ext.close();
    }
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(),
    );
    const coldRollback = searchContent(witRoot, { query: "alphaWitnessTok" });
    assert.equal(coldRollback.hits.length, 1);
    assert.equal(coldRollback.refreshed, 3);
    assert.equal(searchContent(witRoot, { query: "coldRollbackPoison" }).hits.length, 0);

    // 12c. External WAL DML + clean close causes indexedNonmatches to abstain conservatively before rebuild.
    clearContentIndexCache(witRoot);
    {
      const walExt = new Database(witDb);
      walExt.pragma("journal_mode = WAL");
      walExt.exec("DELETE FROM knowledge_terms WHERE rowid=(SELECT rowid FROM docs WHERE path='content/missions/alpha/README.md')");
      walExt.close();
    }
    assert.equal(fs.readFileSync(witDb)[18], 2);
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(),
    );
    const afterWal = searchContent(witRoot, { query: "alphaWitnessTok" });
    assert.equal(afterWal.hits.length, 1);
    assert.equal(afterWal.refreshed, 3);
    assert.equal(fs.readFileSync(witDb)[18], 1);

    // 12d. Witness missing (simulated crash), stale mismatch, corrupt JSON, wrong schema, and oversized (>4 KiB).
    const savedStateGen1 = fs.readFileSync(witState, "utf8");
    // Missing witness on warm process forces rebuild.
    rmSync(witState);
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(),
    );
    const afterMissing = searchContent(witRoot, { query: "alphaWitnessTok" });
    assert.equal(afterMissing.hits.length, 1);
    assert.equal(afterMissing.refreshed, 3);

    // Stale witness from prior generation forces rebuild.
    writeFileSync(witState, savedStateGen1);
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(),
    );
    const afterStaleWit = searchContent(witRoot, { query: "alphaWitnessTok" });
    assert.equal(afterStaleWit.hits.length, 1);
    assert.equal(afterStaleWit.refreshed, 3);

    // Corrupt, wrong-schema, extra-field, and oversized (>4 KiB) witness files all fail closed and rebuild.
    for (const badWitness of [
      "{not-json",
      JSON.stringify({ v: 2, wsHash: "0".repeat(64), dbSignature: "x", dbNonce: "0".repeat(32) }),
      JSON.stringify({ v: 1, wsHash: "bad", dbSignature: "x", dbNonce: "0".repeat(32) }),
      JSON.stringify({ v: 1, wsHash: "0".repeat(64), dbSignature: "x", dbNonce: "0".repeat(32), extra: true }),
      " ".repeat(5000),
    ]) {
      writeFileSync(witState, badWitness);
      assert.deepEqual(
        indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
        new Set(),
      );
      const recovered = searchContent(witRoot, { query: "alphaWitnessTok" });
      assert.equal(recovered.hits.length, 1);
      assert.equal(recovered.refreshed, 3);
    }

    // 12e. Publication failure (inconsistent directory at .state) throws and NEVER permits reuse of unwitnessed DB.
    rmSync(witState, { force: true });
    mkdirSync(witState);
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(),
    );
    assert.throws(() => searchContent(witRoot, { query: "alphaWitnessTok" }), /not a regular file/);
    assert.deepEqual(
      indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
      new Set(),
    );
    // Remove obstacle; SAME process (without clearContentIndexCache) must rebuild from Markdown, not reuse unwitnessed DB.
    rmSync(witState, { recursive: true, force: true });
    const afterPubFail = searchContent(witRoot, { query: "alphaWitnessTok" });
    assert.equal(afterPubFail.hits.length, 1);
    assert.equal(afterPubFail.refreshed, 3);
    assert.equal(countReaddirs(() => searchContent(witRoot, { query: "alphaWitnessTok" })).calls, 0);

    // 12f. Hardlink and symlink refusal on content.db.state and content.db.
    const hardlinkShadow = join(root, "witness-hardlink-shadow");
    linkSync(witState, hardlinkShadow);
    try {
      assert.throws(() => searchContent(witRoot, { query: "alphaWitnessTok" }), /index state alias refused/);
      assert.deepEqual(
        indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
        new Set(),
      );
    } finally {
      rmSync(hardlinkShadow, { force: true });
    }
    const dbHardlinkShadow = join(root, "db-hardlink-shadow");
    linkSync(witDb, dbHardlinkShadow);
    try {
      assert.throws(() => searchContent(witRoot, { query: "alphaWitnessTok" }), /index state alias refused/);
      assert.deepEqual(
        indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
        new Set(),
      );
    } finally {
      rmSync(dbHardlinkShadow, { force: true });
    }
    if (madeLink) {
      rmSync(witState, { force: true });
      const symTarget = join(root, "state-sym-target");
      mkdirSync(symTarget, { recursive: true });
      symlinkSync(symTarget, witState, process.platform === "win32" ? "junction" : "dir");
      try {
        assert.throws(() => searchContent(witRoot, { query: "alphaWitnessTok" }), /index state alias refused/);
        assert.deepEqual(
          indexedNonmatches(witRoot, ["missions/alpha/README.md", "missions/beta/README.md"], ["alphaWitnessTok"]),
          new Set(),
        );
      } finally {
        rmSync(witState, { recursive: true, force: true });
        rmSync(symTarget, { recursive: true, force: true });
      }
      assert.equal(searchContent(witRoot, { query: "alphaWitnessTok" }).refreshed, 3);
    }

    // 12g. Full backup restore (both content.db + content.db.state copied together) still rejects stale data.
    const bakDb = join(root, "wit-bak.db");
    const bakState = join(root, "wit-bak.db.state");
    copyFileSync(witDb, bakDb);
    copyFileSync(witState, bakState);
    writeFileSync(fileA, "# Alpha\nalphaUpdatedTok commonWitness\n");
    assert.equal(searchContent(witRoot, { query: "alphaUpdatedTok" }).hits.length, 1);
    clearContentIndexCache(witRoot);
    copyFileSync(bakDb, witDb);
    copyFileSync(bakState, witState);
    assert.equal(searchContent(witRoot, { query: "alphaWitnessTok" }).hits.length, 0);
    assert.equal(searchContent(witRoot, { query: "alphaUpdatedTok" }).hits.length, 1);
  }

  // 13. Two long-lived Node processes sharing one workspace: unchanged alternation, edit convergence,
  //     and dodd.config.yaml / per-call policy convergence without full-rebuild ping-pong.
  {
    const past = pastTime;
    const indexUrl = new URL("./index.ts", import.meta.url).href;
    const workerScript = join(root, "two-proc-worker.mjs");
    writeFileSync(
      workerScript,
      [
        'import fs from "node:fs";',
        'import { createInterface } from "node:readline";',
        `const { searchContent } = await import(${JSON.stringify(indexUrl)});`,
        'const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });',
        'for await (const line of rl) {',
        '  if (!line.trim()) continue;',
        '  const req = JSON.parse(line);',
        '  let readdirs = 0;',
        '  const orig = fs.readdirSync;',
        '  fs.readdirSync = (...a) => { readdirs++; return orig(...a); };',
        '  try {',
        '    const res = searchContent(req.root, req.args);',
        '    process.stdout.write(JSON.stringify({ ok: true, hits: res.hits.length, indexed: res.indexed, refreshed: res.refreshed, readdirs, paths: res.hits.map((h) => h.path) }) + "\\n");',
        '  } catch (e) {',
        '    process.stdout.write(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }) + "\\n");',
        '  } finally {',
        '    fs.readdirSync = orig;',
        '  }',
        '}',
      ].join("\n"),
    );

    const startWorker = () => {
      const child = spawn(process.execPath, ["--import", "tsx", workerScript], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      const rl = createInterface({ input: child.stdout });
      const it = rl[Symbol.asyncIterator]();
      let stderr = "";
      child.stderr.on("data", (d) => {
        stderr += String(d);
      });
      return {
        async call(args: Record<string, unknown>) {
          child.stdin.write(JSON.stringify({ root: sharedRoot, args }) + "\n");
          const next = await it.next();
          assert(!next.done, `worker exited unexpectedly: ${stderr}`);
          const parsed = JSON.parse(next.value);
          assert.equal(parsed.ok, true, `worker error: ${parsed.error}`);
          return parsed as { ok: true; hits: number; indexed: number; refreshed: number; readdirs: number; paths: string[] };
        },
        close() {
          child.stdin.end();
          child.kill();
        },
      };
    };

    const readNonce = () => {
      const conn = new Database(join(sharedRoot, ".dodd", "index", "content.db"), { readonly: true });
      try {
        return conn.prepare("SELECT value FROM meta WHERE key='snapshotNonce'").pluck().get() as string;
      } finally {
        conn.close();
      }
    };

    const procA = startWorker();
    const procB = startWorker();
    try {
      // First read A builds DB; first read B adopts incrementally with zero writes and no nonce rotation.
      const a0 = await procA.call({ query: "sharedtok0" });
      assert.equal(a0.hits, 1);
      assert.equal(a0.refreshed, 20);
      const nonce0 = readNonce();

      const b0 = await procB.call({ query: "sharedtok1" });
      assert.equal(b0.hits, 1);
      assert.equal(b0.refreshed, 0);
      assert.equal(readNonce(), nonce0);

      // 10 post-warm alternating unchanged searches: zero rebuilds, zero refreshes, zero readdirs, constant nonce.
      for (let i = 0; i < 10; i++) {
        const w = i % 2 === 0 ? procA : procB;
        const r = await w.call({ query: `sharedtok${i % 20}` });
        assert.equal(r.hits, 1);
        assert.equal(r.refreshed, 0);
        assert.equal(r.readdirs, 0);
        assert.equal(readNonce(), nonce0);
      }

      // 1-file edit convergence: A refreshes 1 (not 20), B adopts with refreshed=0 and no nonce rotation,
      // then subsequent alternating searches hit fast path (0 readdirs, 0 refreshes).
      const editedFile = join(sharedRoot, "content", "missions", "m-0", "README.md");
      writeFileSync(editedFile, "# Shared 0\nsharedEditedNow sharedall\n");
      utimesSync(editedFile, past, past);
      const aEdit = await procA.call({ query: "sharedEditedNow" });
      assert.equal(aEdit.hits, 1);
      assert.equal(aEdit.refreshed, 1);
      const nonceAfterEdit = readNonce();
      assert.notEqual(nonceAfterEdit, nonce0);

      const bEdit = await procB.call({ query: "sharedEditedNow" });
      assert.equal(bEdit.hits, 1);
      assert.equal(bEdit.refreshed, 0);
      assert.equal(readNonce(), nonceAfterEdit);

      for (let i = 0; i < 4; i++) {
        const w = i % 2 === 0 ? procA : procB;
        const r = await w.call({ query: "sharedEditedNow" });
        assert.equal(r.hits, 1);
        assert.equal(r.refreshed, 0);
        assert.equal(r.readdirs, 0);
        assert.equal(readNonce(), nonceAfterEdit);
      }

      // dodd.config.yaml policy change convergence: zero full rebuilds during or after convergence.
      const cfgPath = join(sharedRoot, "dodd.config.yaml");
      writeFileSync(cfgPath, "contentIndex:\n  ownerPrivateFolders: [missions/beta]\n");
      const aHide = await procA.call({ query: "sharedtok1" });
      assert.equal(aHide.hits, 0);
      assert.equal(aHide.refreshed, 0);
      assert.equal(aHide.indexed, 19);
      const nonceAfterHide = readNonce();
      assert.notEqual(nonceAfterHide, nonceAfterEdit);

      const bHide = await procB.call({ query: "sharedtok1" });
      assert.equal(bHide.hits, 0);
      assert.equal(bHide.refreshed, 0);
      assert.equal(readNonce(), nonceAfterHide);

      for (let i = 0; i < 4; i++) {
        const w = i % 2 === 0 ? procA : procB;
        const r = await w.call({ query: "sharedtok2" });
        assert.equal(r.hits, 1);
        assert.equal(r.refreshed, 0);
        assert.equal(r.readdirs, 0);
        assert.equal(readNonce(), nonceAfterHide);
      }

      // Remove exclusion: A restores only 1 doc (not 20), B adopts without writing, then fast path.
      writeFileSync(cfgPath, "contentIndex:\n  ownerPrivateFolders: []\n");
      const aShow = await procA.call({ query: "sharedtok1" });
      assert.equal(aShow.hits, 1);
      assert.equal(aShow.refreshed, 1);
      assert.equal(aShow.indexed, 20);
      const nonceAfterShow = readNonce();
      assert.notEqual(nonceAfterShow, nonceAfterHide);

      const bShow = await procB.call({ query: "sharedtok1" });
      assert.equal(bShow.hits, 1);
      assert.equal(bShow.refreshed, 0);
      assert.equal(readNonce(), nonceAfterShow);

      // Per-call policy divergence: no leakage and no full rebuild.
      const aExcl = await procA.call({ query: "sharedtok1", ownerPrivateFolders: ["missions/beta"] });
      assert.equal(aExcl.hits, 0);
      assert.equal(aExcl.refreshed, 0);
      const bIncl = await procB.call({ query: "sharedtok1" });
      assert.equal(bIncl.hits, 1);
      assert.equal(bIncl.refreshed, 1);

      // Two-process create + delete convergence: incremental only, never a full rebuild.
      const createdShared = join(sharedRoot, "content", "missions", "m-0", "added.md");
      writeFileSync(createdShared, "# Added\nsharedAddedTwoProc\n");
      const aCreate = await procA.call({ query: "sharedAddedTwoProc" });
      assert.equal(aCreate.hits, 1);
      assert.equal(aCreate.refreshed, 1);
      const bCreate = await procB.call({ query: "sharedAddedTwoProc" });
      assert.equal(bCreate.hits, 1);
      assert.equal(bCreate.refreshed, 0);
      rmSync(createdShared);
      const aDel = await procA.call({ query: "sharedAddedTwoProc" });
      assert.equal(aDel.hits, 0);
      assert.equal(aDel.refreshed, 0);
      const bDel = await procB.call({ query: "sharedAddedTwoProc" });
      assert.equal(bDel.hits, 0);
      assert.equal(bDel.refreshed, 0);
    } finally {
      procA.close();
      procB.close();
    }
  }

  // 14. Explicit async rebuild parity, 24h periodic refresh on a populated index (sync & async),
  //     failed reads/boundary checks, SQLite write rollback durability, and cross-process adoption.
  {
    const fileA = g1FileA;
    const holdSub = g1HoldSub;
    const g1Db = join(g1Root, ".dodd", "index", "content.db");
    const g1State = `${g1Db}.state`;
    const g1KnowledgeProbes = [
      "alphaperiodictok",
      "alphaPeriodicTok",
      "zebramixedtok",
      "ZebraMixedTok",
      "caf\u00e9",
      "CAF\u00c9",
      "\u00fcber",
      "\u00dcBER",
      "heldperiodictok",
      "noSuchKnowledgeTerm",
    ];
    const trigramsExpr = (term: string) => {
      const chars = [...term];
      const parts: string[] = [];
      for (let i = 0; i <= chars.length - 3; i++) {
        parts.push(`"${chars.slice(i, i + 3).join("").replaceAll('"', '""')}"`);
      }
      return parts.join(" AND ");
    };
    const g1Logical = () => {
      const c = new Database(g1Db, { readonly: true });
      try {
        c.exec("CREATE VIRTUAL TABLE temp.kt_vocab USING fts5vocab(main, knowledge_terms, row)");
        const ktMatch = c.prepare(
          "SELECT d.path FROM knowledge_terms JOIN docs d ON d.rowid = knowledge_terms.rowid WHERE knowledge_terms MATCH ? ORDER BY d.path",
        );
        return {
          docs: c
            .prepare("SELECT path, kind, project, title, date, status, size, stamp, digest FROM docs ORDER BY path")
            .all(),
          fts: c.prepare("SELECT path, kind, title, body FROM docs_fts ORDER BY path").all(),
          links: c.prepare("SELECT from_path, to_path, type FROM links ORDER BY from_path, to_path, type").all() as Array<{
            from_path: string;
            to_path: string;
            type: string;
          }>,
          knowledgeVocab: c.prepare("SELECT term, doc FROM kt_vocab ORDER BY term").all(),
          knowledgeTerms: g1KnowledgeProbes.map(
            (term): [string, string[]] => [term, ktMatch.pluck().all(trigramsExpr(term)) as string[]],
          ),
        };
      } finally {
        c.close();
      }
    };
    const g1RelPaths = ["missions/alpha/README.md", "projects/beta/README.md", "missions/held-periodic/page.md"];
    const g1Nonmatches = () => ({
      asciiLower: [...indexedNonmatches(g1Root, g1RelPaths, ["zebramixedtok"])].sort(),
      nonAsciiCafe: [...indexedNonmatches(g1Root, g1RelPaths, ["caf\u00e9"])].sort(),
      nonAsciiUber: [...indexedNonmatches(g1Root, g1RelPaths, ["\u00fcber"])].sort(),
      upperCaseMiss: [...indexedNonmatches(g1Root, g1RelPaths, ["\u00dcBER"])].sort(),
      absent: [...indexedNonmatches(g1Root, g1RelPaths, ["zzznomatch"])].sort(),
    });
    const resignWitness = (wsRoot: string, dbFilePath: string) => {
      const stateFilePath = `${dbFilePath}.state`;
      const realWs = fs.realpathSync.native(wsRoot);
      const wsKey = process.platform === "win32" ? realWs.toLowerCase() : realWs;
      const wsHash = createHash("sha256").update(Buffer.from(wsKey, "utf8")).digest("hex");
      const conn = new Database(dbFilePath, { readonly: true });
      let dbNonce: string;
      try {
        dbNonce = conn.prepare("SELECT value FROM meta WHERE key='snapshotNonce'").pluck().get() as string;
      } finally {
        conn.close();
      }
      const st = fs.lstatSync(dbFilePath, { bigint: true });
      const hdr = Buffer.alloc(100);
      const fd = fs.openSync(dbFilePath, fs.constants.O_RDONLY);
      try {
        fs.readSync(fd, hdr, 0, 100, 0);
      } finally {
        fs.closeSync(fd);
      }
      const sig = `${st.dev}/${st.ino}/${st.size}/${st.mtimeNs}/${st.ctimeNs}/${hdr.subarray(24, 44).toString("hex")}/${hdr.subarray(92, 96).toString("hex")}`;
      writeFileSync(stateFilePath, JSON.stringify({ v: 1, wsHash, dbSignature: sig, dbNonce }) + "\n", "utf8");
    };

    // 14a. Sync vs async explicit rebuild exact logical parity (docs, FTS, wiki + markdown links,
    //      knowledge_terms lowercasing & indexedNonmatches) + warm search parity + cross-process adoption.
    const syncBuilt = rebuildContentIndex(g1Root);
    assert.equal(syncBuilt.indexed, 3);
    assert.equal(syncBuilt.refreshed, 3);
    assert.equal(syncBuilt.incomplete, false);
    const syncSnap = g1Logical();
    assert(syncSnap.links.some((l) => l.type === "wiki"), "corpus must exercise wiki links");
    assert(syncSnap.links.some((l) => l.type === "markdown"), "corpus must exercise markdown links");
    const ktByTerm = new Map(syncSnap.knowledgeTerms);
    assert.deepEqual(ktByTerm.get("zebramixedtok"), ["content/projects/beta/README.md"]);
    assert.deepEqual(ktByTerm.get("ZebraMixedTok"), []);
    assert.deepEqual(ktByTerm.get("caf\u00e9"), ["content/projects/beta/README.md"]);
    assert.deepEqual(ktByTerm.get("CAF\u00c9"), []);
    assert.deepEqual(ktByTerm.get("\u00fcber"), ["content/projects/beta/README.md"]);
    assert.deepEqual(ktByTerm.get("\u00dcBER"), []);
    const syncNonmatches = g1Nonmatches();
    assert.deepEqual(syncNonmatches.asciiLower, ["missions/alpha/README.md", "missions/held-periodic/page.md"]);
    assert.deepEqual(syncNonmatches.nonAsciiCafe, ["missions/alpha/README.md", "missions/held-periodic/page.md"]);
    assert.deepEqual(syncNonmatches.nonAsciiUber, ["missions/alpha/README.md", "missions/held-periodic/page.md"]);
    assert.deepEqual(syncNonmatches.upperCaseMiss, [...g1RelPaths].sort());
    assert.deepEqual(syncNonmatches.absent, [...g1RelPaths].sort());

    clearContentIndexCache(g1Root);
    const asyncBuilt = await rebuildContentIndexAsync(g1Root);
    assert.equal(asyncBuilt.indexed, 3);
    assert.equal(asyncBuilt.refreshed, 3);
    assert.equal(asyncBuilt.incomplete, false);
    assert.deepEqual(g1Logical(), syncSnap);
    assert.deepEqual(g1Nonmatches(), syncNonmatches);
    assert.equal(fs.existsSync(g1State), true);

    // Warm sync and async searches hit read-only fast path (0 readdirSync calls) and return wiki + markdown backlinks.
    const warmSync = countReaddirs(() => searchContent(g1Root, { query: "betaPeriodicTok" }));
    assert.equal(warmSync.calls, 0);
    assert.equal(warmSync.value.hits.length, 1);
    assert.deepEqual(warmSync.value.hits[0].linkedFrom, ["content/missions/alpha/README.md"]);
    const asyncQuery = await searchContentAsync(g1Root, { query: "betaPeriodicTok" });
    assert.equal(asyncQuery.hits.length, 1);
    assert.equal(asyncQuery.refreshed, 0);
    assert.deepEqual(asyncQuery.hits[0].linkedFrom, ["content/missions/alpha/README.md"]);
    const alphaSyncMdBacklink = searchContent(g1Root, { query: "alphaPeriodicTok" });
    assert.deepEqual(alphaSyncMdBacklink.hits[0]?.linkedFrom, ["content/projects/beta/README.md"]);
    const alphaAsyncMdBacklink = await searchContentAsync(g1Root, { query: "alphaPeriodicTok" });
    assert.deepEqual(alphaAsyncMdBacklink.hits[0]?.linkedFrom, ["content/projects/beta/README.md"]);

    // Equal-score tie-break parity: sync vs async must return the identical hit set and order
    // for limit 1 and limit 8 regardless of filesystem readdir order vs sorted async walk order.
    {
      const tieRoot = join(root, "tie-order-parity");
      const tieDir = join(tieRoot, "content", "missions", "ties");
      mkdirSync(tieDir, { recursive: true });
      const tieNames = ["a", "a-b", "a.c", "B", "Z", "a0", "aa", "A1", "a_z", "c d", "\u00e9"];
      const tieBody = "---\nkind: note\n---\n# Tie Doc\nequalScoreTieTok identical body text\n";
      for (const name of tieNames) {
        const f = join(tieDir, `${name}.md`);
        writeFileSync(f, tieBody, "utf8");
        utimesSync(f, pastTime, pastTime);
      }
      const expectedPaths = tieNames.map((n) => `content/missions/ties/${n}.md`).sort();

      rebuildContentIndex(tieRoot);
      const syncL1 = searchContent(tieRoot, { query: "equalScoreTieTok", limit: 1 });
      const syncL8 = searchContent(tieRoot, { query: "equalScoreTieTok", limit: 8 });
      const syncOrL8 = searchContent(tieRoot, { query: "equalScoreTieTok nonexistentOrTerm", limit: 8 });

      rmSync(join(tieRoot, ".dodd", "index"), { recursive: true, force: true });
      clearContentIndexCache(tieRoot);
      await rebuildContentIndexAsync(tieRoot);
      const asyncL1 = await searchContentAsync(tieRoot, { query: "equalScoreTieTok", limit: 1 });
      const asyncL8 = await searchContentAsync(tieRoot, { query: "equalScoreTieTok", limit: 8 });
      const asyncOrL8 = await searchContentAsync(tieRoot, { query: "equalScoreTieTok nonexistentOrTerm", limit: 8 });
      const syncOnAsyncL8 = searchContent(tieRoot, { query: "equalScoreTieTok", limit: 8 });

      assert.deepEqual(syncL1.hits.map((h) => h.path), expectedPaths.slice(0, 1));
      assert.deepEqual(asyncL1.hits, syncL1.hits);
      assert.deepEqual(syncL8.hits.map((h) => h.path), expectedPaths.slice(0, 8));
      assert.deepEqual(asyncL8.hits, syncL8.hits);
      assert.deepEqual(syncOnAsyncL8.hits, syncL8.hits);
      assert.deepEqual(syncOrL8.hits.map((h) => h.path), expectedPaths.slice(0, 8));
      assert.deepEqual(asyncOrL8.hits, syncOrL8.hits);
    }

    // Same-stamp racy edit re-read on the async path (both changed digest -> re-index and unchanged digest -> 0 refresh).
    {
      const sameStampRoot = join(root, "g1-async-same-stamp");
      const sameStampDb = join(sameStampRoot, ".dodd", "index", "content.db");
      const sameStampFile = join(sameStampRoot, "content", "missions", "alpha", "same-stamp.md");
      mkdirSync(join(sameStampFile, ".."), { recursive: true });
      writeFileSync(sameStampFile, "# Same Stamp\nsameStampV1\n", "utf8");
      const initAsync = await searchContentAsync(sameStampRoot, { query: "sameStampV1" });
      assert.equal(initAsync.hits.length, 1);
      assert.equal(initAsync.refreshed, 1);

      // Overwrite with identical byte length and force docs.stamp to match the current stat fingerprint
      // within the 2s racy window so refreshAsync deterministically enters the old.stamp === stamp && fileRacy branch.
      writeFileSync(sameStampFile, "# Same Stamp\nsameStampV2\n", "utf8");
      const st = fs.lstatSync(sameStampFile, { bigint: true });
      const forcedStamp = `${st.dev}/${st.ino}/${st.size}/${st.mtimeNs}/${st.ctimeNs}`;
      const stampConn = new Database(sameStampDb);
      try {
        stampConn
          .prepare("UPDATE docs SET stamp=? WHERE path='content/missions/alpha/same-stamp.md'")
          .run(forcedStamp);
      } finally {
        stampConn.close();
      }
      resignWitness(sameStampRoot, sameStampDb);
      clearContentIndexCache(sameStampRoot);

      const racyChanged = await searchContentAsync(sameStampRoot, { query: "sameStampV2" });
      assert.equal(racyChanged.hits.length, 1);
      assert.equal(racyChanged.refreshed, 1);
      assert.equal((await searchContentAsync(sameStampRoot, { query: "sameStampV1" })).hits.length, 0);

      // Still inside the 2s racy window with unchanged bytes: async refresh must re-read and keep refreshed=0.
      clearContentIndexCache(sameStampRoot);
      const racyUnchanged = await searchContentAsync(sameStampRoot, { query: "sameStampV2" });
      assert.equal(racyUnchanged.hits.length, 1);
      assert.equal(racyUnchanged.refreshed, 0);
    }

    clearContentIndexCache(g1Root);
    const adoptedQueries = await Promise.all([
      searchContentAsync(g1Root, { query: "alphaPeriodicTok" }),
      searchContentAsync(g1Root, { query: "betaPeriodicTok" }),
    ]);
    for (const adopted of adoptedQueries) {
      assert.equal(adopted.refreshed, 0);
      assert.equal(adopted.hits.length, 1);
    }

    // Cross-process adoption: a separate sync process adopts the DB built by rebuildContentIndexAsync
    // with 0 refreshes, 0 DB writes, and 0 readdirSync calls on warm search.
    const xprocWorker = join(root, "g1-async-xproc.mjs");
    writeFileSync(
      xprocWorker,
      [
        'import fs from "node:fs";',
        `const { searchContent } = await import(${JSON.stringify(new URL("./index.ts", import.meta.url).href)});`,
        'const ws = process.argv[2];',
        'const db = process.argv[3];',
        'const before = fs.lstatSync(db, { bigint: true });',
        'const r1 = searchContent(ws, { query: "alphaPeriodicTok" });',
        'const after = fs.lstatSync(db, { bigint: true });',
        'let readdirs = 0;',
        'const orig = fs.readdirSync;',
        'fs.readdirSync = (...a) => { readdirs++; return orig(...a); };',
        'const r2 = searchContent(ws, { query: "betaPeriodicTok" });',
        'fs.readdirSync = orig;',
        'console.log(JSON.stringify({ r1Refreshed: r1.refreshed, r1Hits: r1.hits.length, dbSame: before.mtimeNs === after.mtimeNs && before.size === after.size, r2Hits: r2.hits.length, readdirs }));',
      ].join("\n"),
    );
    const xproc = spawnSync(process.execPath, ["--import", "tsx", xprocWorker, g1Root, g1Db], { encoding: "utf8" });
    assert.equal(xproc.status, 0, xproc.stdout + xproc.stderr);
    const xprocOut = JSON.parse(xproc.stdout.trim().split(/\r?\n/).pop()!);
    assert.equal(xprocOut.r1Refreshed, 0);
    assert.equal(xprocOut.r1Hits, 1);
    assert.equal(xprocOut.dbSame, true);
    assert.equal(xprocOut.r2Hits, 1);
    assert.equal(xprocOut.readdirs, 0);

    // 14b. Active lock is honored by async entry points without removing the lock.
    const g1Lock = `${g1Db}.lock`;
    writeFileSync(g1Lock, JSON.stringify({ pid: process.pid, started: Date.now() }));
    await assert.rejects(() => rebuildContentIndexAsync(g1Root), /being refreshed/);
    await assert.rejects(() => searchContentAsync(g1Root, { query: "alphaPeriodicTok" }), /being refreshed/);
    assert.equal(fs.existsSync(g1Lock), true);
    writeFileSync(g1Lock, JSON.stringify({ pid: process.pid, started: Date.now(), birth: "another start" }));
    await rebuildContentIndexAsync(g1Root);
    assert.equal(fs.existsSync(g1Lock), false);

    // 14c. 24-hour periodic refresh on a populated index (reset=false, full=true) for BOTH sync and async:
    //      must re-index existing rows without UNIQUE constraint failures, reflect same-mtime edits,
    //      and preserve unreadable directory rows on disk while hiding them from incomplete search.
    const trigger24hPeriodic = () => {
      clearContentIndexCache(g1Root);
      const c = new Database(g1Db);
      c.prepare("INSERT OR REPLACE INTO meta VALUES ('fullScanAt', ?)").run(String(Date.now() - 90_000_000));
      c.close();
      resignWitness(g1Root, g1Db);
    };

    // Sync 24h periodic refresh with same-size/same-mtime edit
    writeFileSync(fileA, "---\ntype: mission\nproject: DEMO\nstatus: active\n---\n# Alpha\nalphaSync24hTok [[projects/beta]]\n");
    utimesSync(fileA, pastTime, pastTime);
    trigger24hPeriodic();
    const sync24h = searchContent(g1Root, { query: "alphaSync24hTok" });
    assert.equal(sync24h.incomplete, false);
    assert.equal(sync24h.indexed, 3);
    assert.equal(sync24h.refreshed, 3);
    assert.equal(sync24h.hits.length, 1);

    // Async 24h periodic refresh with unreadable directory preserved in docs but hidden in search
    writeFileSync(fileA, "---\ntype: mission\nproject: DEMO\nstatus: active\n---\n# Alpha\nalphaAsyn24hTok [[projects/beta]]\n");
    utimesSync(fileA, pastTime, pastTime);
    trigger24hPeriodic();
    const origReaddirP = fs.promises.readdir;
    (fs.promises as { readdir: typeof fs.promises.readdir }).readdir = (async (dir: fs.PathLike, opts?: any) => {
      if (dir === holdSub) throw new Error("simulated async periodic readdir EACCES");
      return origReaddirP(dir, opts);
    }) as typeof origReaddirP;
    try {
      const async24h = await searchContentAsync(g1Root, { query: "heldPeriodicTok" });
      assert.equal(async24h.incomplete, true);
      assert.equal(async24h.hits.length, 0);
      assert.equal(async24h.refreshed, 2);
      const checkHeld = new Database(g1Db, { readonly: true });
      try {
        assert(checkHeld.prepare("SELECT 1 FROM docs WHERE path='content/missions/held-periodic/page.md'").get());
      } finally {
        checkHeld.close();
      }
    } finally {
      (fs.promises as { readdir: typeof fs.promises.readdir }).readdir = origReaddirP;
    }
    const afterRestore24h = await searchContentAsync(g1Root, { query: "heldPeriodicTok" });
    assert.equal(afterRestore24h.incomplete, false);
    assert.equal(afterRestore24h.hits.length, 1);

    // 14d. Failed reads (oversize, NUL byte, invalid UTF-8) and symlink/junction boundaries:
    //      explicit rebuild (sync & async) rolls back completely; cold non-force reset commits valid files only.
    const dbBeforeFail = fs.readFileSync(g1Db);
    const stateBeforeFail = fs.readFileSync(g1State, "utf8");
    const badUtf8 = join(g1Root, "content", "missions", "alpha", "bad-utf8.md");
    const nulFile = join(g1Root, "content", "missions", "alpha", "nul.md");
    writeFileSync(badUtf8, Buffer.from([0xff, 0xfe, 0x80]));
    writeFileSync(nulFile, Buffer.from("hello\0world"));
    let syncIncompleteMsg = "";
    assert.throws(
      () => rebuildContentIndex(g1Root),
      (err: unknown) => {
        assert(err instanceof Error && /Incomplete rebuild/.test(err.message));
        syncIncompleteMsg = err.message;
        return true;
      },
    );
    assert.equal(fs.readFileSync(g1State, "utf8"), stateBeforeFail);
    assert.deepEqual(fs.readFileSync(g1Db), dbBeforeFail);
    await assert.rejects(
      () => rebuildContentIndexAsync(g1Root),
      (err: unknown) => {
        assert(err instanceof Error && err.message === syncIncompleteMsg);
        return true;
      },
    );
    assert.equal(fs.readFileSync(g1State, "utf8"), stateBeforeFail);
    assert.deepEqual(fs.readFileSync(g1Db), dbBeforeFail);

    // Cold non-force reset with failing files (no DB on disk): commits valid files with incomplete=true and sorted failures.
    rmSync(join(g1Root, ".dodd", "index"), { recursive: true, force: true });
    clearContentIndexCache(g1Root);
    const coldPartialAsync = await searchContentAsync(g1Root, { query: "alphaAsyn24hTok" });
    assert.equal(coldPartialAsync.incomplete, true);
    assert.equal(coldPartialAsync.indexed, 3);
    assert.equal(coldPartialAsync.hits.length, 1);
    assert.deepEqual(coldPartialAsync.failures, [...coldPartialAsync.failures].sort());
    rmSync(badUtf8);
    rmSync(nulFile);
    assert.equal((await rebuildContentIndexAsync(g1Root)).incomplete, false);

    if (madeLink) {
      const asyncEsc = join(g1Root, "content", "missions", "async-escape");
      symlinkSync(outside, asyncEsc, process.platform === "win32" ? "junction" : "dir");
      try {
        await assert.rejects(() => rebuildContentIndexAsync(g1Root), /Incomplete rebuild/);
        const escSearch = await searchContentAsync(g1Root, { query: "escape" });
        assert.equal(escSearch.incomplete, true);
        assert.equal(escSearch.hits.length, 0);
      } finally {
        rmSync(asyncEsc, { recursive: true, force: true });
      }
      assert.equal((await rebuildContentIndexAsync(g1Root)).incomplete, false);
    }

    // 14e. SQLite write error mid-refresh (firing on links AFTER docs/knowledge_terms/docs_fts insert)
    //      propagates and rolls back the outer transaction atomically (never swallowed into failures[],
    //      never leaves docs/docs_fts/links out of sync or touches witness).
    const trigConn = new Database(g1Db);
    try {
      trigConn.exec(
        "CREATE TRIGGER fail_links BEFORE INSERT ON links BEGIN SELECT RAISE(ABORT, 'simulated sqlite write failure'); END;",
      );
    } finally {
      trigConn.close();
    }
    resignWitness(g1Root, g1Db);
    clearContentIndexCache(g1Root);
    const stateBeforeSqliteFail = fs.readFileSync(g1State, "utf8");
    const docsBeforeSqliteFail = g1Logical();
    writeFileSync(fileA, "---\ntype: mission\nproject: DEMO\nstatus: active\n---\n# Alpha\ntriggeredEditMarker [[projects/beta]]\n");
    assert.throws(() => searchContent(g1Root, { query: "triggeredEditMarker" }), /simulated sqlite write failure/);
    assert.equal(fs.readFileSync(g1State, "utf8"), stateBeforeSqliteFail);
    assert.deepEqual(g1Logical(), docsBeforeSqliteFail);
    await assert.rejects(() => searchContentAsync(g1Root, { query: "triggeredEditMarker" }), /simulated sqlite write failure/);
    assert.equal(fs.readFileSync(g1State, "utf8"), stateBeforeSqliteFail);
    assert.deepEqual(g1Logical(), docsBeforeSqliteFail);

    // Explicit rebuild drops the trigger cleanly and recovers.
    const recoveredAfterTrig = await rebuildContentIndexAsync(g1Root);
    assert.equal(recoveredAfterTrig.incomplete, false);
    assert.equal((await searchContentAsync(g1Root, { query: "triggeredEditMarker" })).hits.length, 1);
  }

  console.log("content-index selftest passed");
} finally {
  clearContentIndexCache();
  rmSync(root, { recursive: true, force: true });
}
