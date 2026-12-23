// @selftest react-server
// Self-test: a day is the workspace's calendar day, not UTC's (capture, Pulse, project pages, content health).
// Each check runs in a zone where the two differ, so a UTC day fails here at any hour.
// Run: node --conditions=react-server --import tsx scripts/local-day.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const AHEAD = "Pacific/Kiritimati"; // UTC+14: from 10:00 UTC it is already tomorrow
const BEHIND = "Pacific/Pago_Pago"; // UTC-11: until 11:00 UTC it is still yesterday
const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-local-day-")));
process.env.DODD_HOME = root;
fs.mkdirSync(path.join(root, "content", "inbox"), { recursive: true });
fs.writeFileSync(path.join(root, "dodd.config.yaml"), "moduleRoots: []\n");

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { scaffoldItem } = await import("../lib/capture");
  const { daySpark } = await import("../lib/day-spark");
  const { buildProjects } = await import("../lib/projects-model");
  const { buildSide } = await import("../lib/data/today-side");
  const { getContentHealth } = await import("../lib/data/content-health");

  let passed = 0;
  const failed: string[] = [];
  const check = async (name: string, zone: string, fn: () => void | Promise<void>) => {
    process.env.TZ = zone;
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  FAIL  ${name}\n${String((err as Error)?.stack ?? err).split("\n").slice(0, 12).join("\n")}`);
    }
  };
  const parts = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");

  await check("a new mission is named and dated by the local day", new Date().getUTCHours() >= 10 ? AHEAD : BEHIND, () => {
    const before = parts(new Date());
    const made = scaffoldItem("mission", { slug: "night-work", title: "Night work" });
    const days = [before, parts(new Date())]; // the day can turn during the call
    const day = path.basename(made.folder).slice(0, 10);
    assert.ok(days.includes(day), `${made.folder}, local day ${days[0]}`);
    assert.notEqual(day, new Date().toISOString().slice(0, 10), "the zone was chosen to differ from UTC");
    assert.match(fs.readFileSync(path.join(root, "content", made.folder, made.file), "utf8"), new RegExp(`started: ['"]?${day}`));
  });

  await check("sessions are counted on the local day, today last", AHEAD, () => {
    const now = new Date("2026-11-19T12:00:00Z"); // 20 November, 02:00, on Kiritimati
    const spark = daySpark([Date.parse("2026-11-19T11:00:00Z"), Date.parse("2026-11-19T09:00:00Z"), Date.parse("2026-10-01T00:00:00Z")], now);
    assert.equal(spark.length, 14);
    assert.deepEqual(spark.slice(-2), [{ day: "2026-11-19", count: 1 }, { day: "2026-11-20", count: 1 }]);
    assert.equal(spark[0].day, "2026-11-07");
  });

  await check("a clock change neither repeats a day nor skips one", "America/New_York", () => {
    for (const now of ["2026-11-02T04:30:00Z", "2026-11-02T05:30:00Z", "2026-03-09T03:30:00Z", "2026-03-09T04:30:00Z"]) {
      assert.equal(new Set(daySpark([], new Date(now)).map((d) => d.day)).size, 14, now);
    }
  });

  await check("recent work on a project page shows local days", AHEAD, () => {
    const at = Date.parse("2026-11-19T12:00:00Z");
    const task = { id: "T-0001", title: "Late change", status: "todo", owner: "me", project: "ATL", created: "2026-11-19T12:00:00.000Z", updated: "2026-11-19T12:00:00.000Z", body: "", path: "tasks/T-0001.md", extra: {} };
    const model = buildProjects({
      manifests: [], invalid: [], settingsProjects: [{ key: "ATL", name: "Atlas" }], tasks: [task, { ...task, id: "T-0002", updated: "2026-11-19" }],
      projectOf: (p) => p ?? null, statusLabels: { todo: "To do" }, missions: [{ slug: "m", id: "missions/m/README.md", title: "M", status: "active", project: "ATL", mtime: at, lastActivity: at }],
      sessions: [], questions: [], today: "2026-11-20",
    } as unknown as Parameters<typeof buildProjects>[0]);
    const meta = Object.fromEntries((model.detail("ATL")?.recent ?? []).map((r) => [r.id, r.meta]));
    assert.equal(meta["T-0001"], "To do · 2026-11-20");
    assert.equal(meta["T-0002"], "To do · 2026-11-19", "a day written without a time stays as written");
    assert.equal(meta.m, "Mission · active · 2026-11-20");
  });

  await check("the side panel counts a question's age from its local day", AHEAD, () => {
    const at = (when: string) => buildSide({
      attention: [{ id: "question:Q-1", source: "question", severity: "attention", title: "Ship?", reason: "", href: "/", when }],
      agentRunning: [], agentReady: [], agentReadyTotal: 0, unreleased: [], releases: [], releaseCheckedAt: null, jobs: null, reportsToday: [], notices: [], today: "2026-11-20",
    }).flatMap((t) => t.groups).flatMap((g) => g.rows).find((r) => r.id === "question:Q-1")?.age;
    assert.equal(at("2026-11-19T12:00:00.000Z"), "today", "20 November, 02:00, on Kiritimati");
    assert.equal(at("2026-11-19T09:00:00.000Z"), "1d");
    assert.equal(at("2026-11-19"), "1d", "a day written without a time stays as written");
  });

  await check("an old note with no date of its own shows the local day of its file", AHEAD, async () => {
    const note = path.join(root, "content", "inbox", "undated.md");
    fs.writeFileSync(note, "# Undated\n\nBody.\n");
    fs.utimesSync(note, new Date("2026-01-10T12:00:00Z"), new Date("2026-01-10T12:00:00Z"));
    const row = (await getContentHealth()).staleInbox.find((r) => r.id.endsWith("undated.md"));
    assert.equal(row?.date, "2026-01-11");
  });

  await check("an inbox note's age is counted in the workspace's days, east and west of UTC", AHEAD, async () => {
    const { contentHealth } = await import("../lib/data/content-health");
    const { bumpContentGeneration } = await import("../lib/content-watch");
    const note = (day: string) => fs.writeFileSync(path.join(root, "content", "inbox", `${day}-note.md`), `---\ncaptured: "${day}"\n---\n\nBody.\n`);
    const realNow = Date.now;
    /** The age of the note written on `day`, with the clock at `at`; absent: not old yet (14 days or less). */
    const age = async (zone: string, at: string, day: string) => {
      process.env.TZ = zone;
      bumpContentGeneration(); // no list kept from before: the clock here is another one
      Date.now = () => Date.parse(at);
      try {
        return (await contentHealth(() => [])).staleInbox.find((r) => r.id.endsWith(`${day}-note.md`))?.ageDays;
      } finally {
        Date.now = realNow;
      }
    };
    note("2026-12-05");
    note("2026-12-06");
    // Kiritimati, 20 December, 00:30: UTC still says the 19th.
    assert.equal(await age(AHEAD, "2026-12-19T10:30:00Z", "2026-12-05"), 15, "east, after its midnight");
    // Pago Pago, 19 December, 13:30, shortly after UTC's midnight: UTC already says the 20th.
    assert.equal(await age(BEHIND, "2026-12-20T00:30:00Z", "2026-12-05"), undefined, "west, after UTC's midnight: 14 days");
    // Pago Pago, 21 December, 00:30.
    assert.equal(await age(BEHIND, "2026-12-21T11:30:00Z", "2026-12-06"), 15, "west, after its midnight");
  });

  fs.rmSync(root, { recursive: true, force: true });
  console.log(`local-day: ${passed} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
