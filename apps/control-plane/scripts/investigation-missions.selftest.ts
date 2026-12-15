// Self-test: investigation triage moved into Missions (v0.50 package 3.2).
// A synthetic workspace with three investigations (a current one, an old-format
// one whose triage is still in _triage.json, and an open one) is read through
// the old and the new entry points. Checks:
//   - old routes (/investigations, /library/investigations) redirect to
//     /missions/investigations with every query parameter;
//   - the evidence and triage the workbench reads are the same as before the
//     move (scripts/fixtures/investigation-missions.before.json was captured on
//     stage b47cedf); each difference is listed in KNOWN_CHANGES;
//   - links into the workbench (Needs you, Today, superseded) open under Missions;
//   - the Missions page shows each investigation with its triage mapped to the
//     mission lifecycle, and no file is rewritten by any of it.
// Run: node --conditions=react-server --import tsx scripts/investigation-missions.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isValidElement, type ReactElement } from "react";

const MTIME = new Date("2026-12-05T10:00:00.000Z");
const BEFORE = path.join(import.meta.dirname, "fixtures", "investigation-missions.before.json");

let passed = 0;
const failed: string[] = [];
// Every check runs, so one run lists each failure.
const check = async (name: string, fn: () => unknown) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
  }
};

function put(root: string, rel: string, text: string) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.replace(/^\n/, ""));
  fs.utimesSync(file, MTIME, MTIME);
}

function seed(ws: string) {
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "jobs: {}\n");
  const c = path.join(ws, "content");
  put(c, "vault/investigations/2026-12-01-api-latency/README.md", `
---
type: investigation
status: investigating
date: 2026-12-01
pinned: true
last_reviewed: 2026-12-04
linked:
  - T-0001
---

# Investigation: API latency doubled

## Symptom
p95 latency on the orders API went from 200 ms to 400 ms.

## Candidate causes
1. A missing index on orders.created. Check: explain the slow query.
2. Connection pool exhaustion. Check: pool wait time.

## Evidence
- Query plan in [trace](evidence/trace.txt) shows a sequential scan.
- Budget agreed in [[2026-11-01-latency-budget]].

## Resolution
_Pending._
`);
  put(c, "vault/investigations/2026-12-01-api-latency/evidence/trace.txt", "Seq Scan on orders\n");
  put(c, "vault/investigations/2026-11-20-old-format/README.md", `
---
type: investigation
date: 2026-11-20
superseded_by: "[[2026-12-01-api-latency]]"
---

# Investigation: Slow checkout (old format)

## Symptom
Checkout took 3 s.

## Candidate causes
- A — cold cache

## Evidence
- Flame graph from the first run.
- Second run after warming the cache.
`);
  put(c, "vault/investigations/_triage.json", JSON.stringify({
    "2026-11-20-old-format": { status: "resolved", pinned: false, lastReviewed: "2026-11-22", linked: ["T-0002"], updated: "2026-11-22T00:00:00.000Z" },
  }, null, 2) + "\n");
  put(c, "vault/investigations/2026-11-25-cache-miss/README.md", `
---
type: investigation
status: open
date: 2026-11-25
---

# Investigation: Cache misses after deploy

## Symptom
Hit rate fell to 40%.

## Candidate causes
- A — keys changed
- B — TTL too short
`);
  put(c, "vault/decisions/2026-11-01-latency-budget/README.md", `
---
type: decision
status: accepted
date: 2026-11-01
---

# Decision: Latency budget is 250 ms

Context: [[2026-12-01-api-latency]].
`);
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);

function treeHashes(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(root, p).split(path.sep).join("/")] = sha(fs.readFileSync(p, "latin1"));
    }
  };
  walk(root);
  return out;
}

// What the workbench reads for one investigation, without volatile or
// machine-specific values (absolute paths, rendered HTML reduced to a hash).
function snapshotOf(ws: string, list: Array<Record<string, unknown>>, detail: Record<string, unknown>) {
  const norm = (v: unknown) => JSON.parse(JSON.stringify(v).split(JSON.stringify(ws).slice(1, -1)).join("<ws>"));
  const extras = detail.extras as { backlinks?: Array<{ id: string }>; outgoing?: Array<{ id: string }> };
  return norm({
    row: list.find((r) => r.slug === detail.slug),
    detail: {
      title: detail.title,
      symptom: detail.symptom,
      candidateCount: detail.candidateCount,
      evidenceCount: detail.evidenceCount,
      mdStatus: detail.mdStatus,
      date: detail.date,
      triage: detail.triage,
      legacyTriage: detail.legacyTriage,
      relPath: detail.relPath,
      htmlHash: sha(String(detail.html)),
      backlinks: (extras.backlinks ?? []).map((b) => b.id).sort(),
      outgoing: (extras.outgoing ?? []).map((b) => b.id).sort(),
      supersededBy: detail.supersededBy,
    },
  });
}

// Differences from the before snapshot, each one intended:
//  - candidateCount: a numbered "Candidate causes" list now counts (it read 0).
//  - supersededBy.href: a newer investigation opens under Missions.
const KNOWN_CHANGES: Record<string, Array<[string, unknown]>> = {
  "2026-12-01-api-latency": [["row.candidateCount", 2], ["detail.candidateCount", 2]],
  "2026-11-20-old-format": [["detail.supersededBy.href", "/missions/investigations?slug=2026-12-01-api-latency"]],
  "2026-11-25-cache-miss": [],
};

function setPath(o: Record<string, unknown>, dotted: string, v: unknown) {
  const keys = dotted.split(".");
  let cur = o;
  for (const k of keys.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
  cur[keys[keys.length - 1]] = v;
}

// Next's redirect() throws; the digest names the target.
async function redirectTarget(page: (a: { searchParams: Promise<Record<string, string | string[]>> }) => unknown, params: Record<string, string | string[]>) {
  try {
    await page({ searchParams: Promise.resolve(params) });
  } catch (err) {
    const digest = String((err as { digest?: string }).digest ?? "");
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw err;
  }
  return null;
}

function findType(node: unknown, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((n) => findType(n, type));
  if (!isValidElement(node)) return false;
  const el = node as ReactElement<{ children?: unknown }>;
  return el.type === type || findType(el.props.children, type);
}

async function main() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-inv-missions-"));
  const oldHome = process.env.DODD_HOME;
  process.env.DODD_HOME = ws;
  try {
    seed(ws);
    const content = path.join(ws, "content");
    const filesBefore = treeHashes(content);

    const list = (await (await (await import("../app/api/investigations/route")).GET()).json()) as Array<Record<string, unknown>>;
    const { GET: getOne } = await import("../app/api/investigations/[slug]/route");
    const snaps: Record<string, unknown> = {};
    for (const slug of Object.keys(KNOWN_CHANGES)) {
      const res = await getOne(new Request(`http://localhost/api/investigations/${slug}`), { params: Promise.resolve({ slug }) });
      snaps[slug] = snapshotOf(ws, list, (await res.json()) as Record<string, unknown>);
    }
    if (process.env.INV_CAPTURE) {
      fs.writeFileSync(process.env.INV_CAPTURE, JSON.stringify(snaps, null, 2) + "\n");
      console.log(`captured ${process.env.INV_CAPTURE}`);
      return;
    }

    await check("evidence and triage read as before the move, apart from the listed changes", () => {
      const before = JSON.parse(fs.readFileSync(BEFORE, "utf8")) as Record<string, Record<string, unknown>>;
      for (const [slug, changes] of Object.entries(KNOWN_CHANGES)) {
        const expected = structuredClone(before[slug]);
        for (const [key, value] of changes) setPath(expected, key, value);
        assert.deepEqual(snaps[slug], expected, slug);
      }
    });

    await check("an old-format record (triage in _triage.json) still reads", () => {
      const old = snaps["2026-11-20-old-format"] as { detail: { triage: { status: string; linked: string[] }; legacyTriage: boolean } };
      assert.equal(old.detail.triage.status, "resolved");
      assert.deepEqual(old.detail.triage.linked, ["T-0002"]);
      assert.equal(old.detail.legacyTriage, true);
    });

    await check("a numbered Candidate causes list counts its items", () => {
      const row = list.find((r) => r.slug === "2026-12-01-api-latency")!;
      assert.equal(row.candidateCount, 2);
      assert.equal(row.evidenceCount, 2);
    });

    // Pages load next/navigation and client components, which need the plain
    // (not react-server) build of React: these two run in a child process.
    const child = (mode: string) => {
      const run = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(import.meta.url), mode], {
        cwd: path.join(import.meta.dirname, ".."),
        encoding: "utf8",
        windowsHide: true,
      });
      assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`.trim().split("\n").slice(0, 8).join("\n"));
    };
    await check("old workbench bookmarks redirect under Missions with every query parameter", () => child("--redirects"));
    await check("the Missions entry point serves the same workbench", () => child("--page"));

    const rows = (await import("../lib/investigations")).listInvestigations();
    const { buildAttention } = await import("../lib/data/attention");
    const attention = buildAttention({ jobs: [], reports: [], inbound: null, ci: null, investigations: rows, rules: [] });

    await check("Needs you, Today and superseded links open under Missions", async () => {
      const inv = attention.filter((a) => a.id.startsWith("inv:"));
      assert.deepEqual(inv.map((a) => a.href).sort(), [
        "/missions/investigations?slug=2026-11-25-cache-miss",
        "/missions/investigations?slug=2026-12-01-api-latency",
      ]);
      const { buildSide } = await import("../lib/data/today-side");
      const side = buildSide({
        attention: [], agentRunning: [], agentReady: [], agentReadyTotal: 0, unreleased: [], releases: [], releaseCheckedAt: null,
        worktrees: null, jobs: null, reportsToday: [], notices: [], today: "2026-12-05",
        investigations: rows.map((r) => ({ slug: r.slug, title: r.title, date: r.date, status: r.triage.status, lastReviewed: r.triage.lastReviewed })),
      });
      const hrefs = JSON.stringify(side).match(/\/[a-z/]*investigations\?slug=[^"]+/g) ?? [];
      assert.ok(hrefs.length >= 2, "Today lists the open investigations");
      assert.ok(hrefs.every((h) => h.startsWith("/missions/investigations?slug=")), hrefs.join(" "));
      const old = snaps["2026-11-20-old-format"] as { detail: { supersededBy: { href: string } } };
      assert.equal(old.detail.supersededBy.href, "/missions/investigations?slug=2026-12-01-api-latency");
    });

    await check("Missions shows each investigation with its triage mapped to the mission lifecycle", async () => {
      const { buildMissions } = await import("../lib/data/missions");
      const data = buildMissions([], [], attention, [], rows);
      const byslug = Object.fromEntries(data.investigations.map((c) => [c.slug, c]));
      assert.equal(byslug["2026-11-25-cache-miss"].status, "draft", "open -> draft");
      assert.equal(byslug["2026-12-01-api-latency"].status, "active", "active (word 'investigating') -> active");
      assert.equal(byslug["2026-11-20-old-format"].status, "complete", "resolved (from _triage.json) -> complete");
      assert.equal(byslug["2026-12-01-api-latency"].href, "/missions/investigations?slug=2026-12-01-api-latency");
      assert.equal(byslug["2026-12-01-api-latency"].kind, "investigation");
      // An investigation's Needs-you flag sits on its card. An open one (Draft,
      // hidden by the default Active switch) also stays on Open ground, as before.
      const ground = data.openGround.flags.map((f) => f.href);
      assert.equal(byslug["2026-12-01-api-latency"].flags.length, 1);
      assert.ok(!ground.includes("/missions/investigations?slug=2026-12-01-api-latency"), "active: on its card only");
      assert.equal(byslug["2026-11-25-cache-miss"].flags.length, 1);
      assert.ok(ground.includes("/missions/investigations?slug=2026-11-25-cache-miss"), "open: card and Open ground");
      // A mission card still opens the Library reader.
      const mission = { kind: "mission", id: "missions/2026-11-01-perf/README.md", slug: "2026-11-01-perf", title: "Mission: Perf", status: "active", mtime: MTIME.getTime() };
      const withMission = buildMissions([mission as never], [], attention, [], rows);
      assert.equal(withMission.missions[0].href, "/library?item=missions%2F2026-11-01-perf%2FREADME.md");
    });

    await check("no investigation file was rewritten by reading, redirecting or mapping", () => {
      assert.deepEqual(treeHashes(content), filesBefore);
    });

    console.log(`investigation-missions selftest: ${passed} passed, ${failed.length} failed`);
    if (failed.length) process.exitCode = 1;
  } finally {
    if (oldHome === undefined) delete process.env.DODD_HOME;
    else process.env.DODD_HOME = oldHome;
    fs.rmSync(ws, { recursive: true, force: true });
  }
}

// /missions/investigations renders the same InvestigationsView the Library
// route rendered before the move.
async function pageCheck() {
  // tsconfig keeps JSX as written ("preserve"), so tsx compiles it to React.createElement.
  (globalThis as { React?: unknown }).React = await import("react");
  const page = (await import("../app/missions/investigations/page")).default as () => unknown;
  const { InvestigationsView } = await import("../components/investigations/InvestigationsView");
  assert.ok(findType(page(), InvestigationsView), "/missions/investigations renders InvestigationsView");
}

// /investigations and /library/investigations, as saved in bookmarks.
async function redirectsCheck() {
  (globalThis as { React?: unknown }).React = await import("react"); // a page that renders instead returns null below
  const library = (await import("../app/library/investigations/page")).default as Parameters<typeof redirectTarget>[0];
  const legacy = (await import("../app/investigations/page")).default as Parameters<typeof redirectTarget>[0];
  const saved = { slug: "2026-11-20-old-format", view: "board", tag: ["a b", "c&d"] };
  const want = "/missions/investigations?slug=2026-11-20-old-format&view=board&tag=a+b&tag=c%26d";
  const results = {
    legacySaved: await redirectTarget(legacy, saved),
    legacyBare: await redirectTarget(legacy, {}),
    librarySaved: await redirectTarget(library, saved),
    librarySlug: await redirectTarget(library, { slug: "2026-12-01-api-latency" }),
    libraryBare: await redirectTarget(library, {}),
  };
  assert.deepEqual(results, {
    legacySaved: want,
    legacyBare: "/missions/investigations",
    librarySaved: want,
    librarySlug: "/missions/investigations?slug=2026-12-01-api-latency",
    libraryBare: "/missions/investigations",
  });
}

const mode = process.argv.includes("--page") ? pageCheck : process.argv.includes("--redirects") ? redirectsCheck : main;
// The content watcher the data tier starts keeps the event loop alive.
mode().then(
  () => process.exit(process.exitCode ?? 0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
