// Self-test: dates and times on the workspace's clock (lib/zone-time.ts, V60-46, V60-47, V60-59, V60-68).
// The process runs as a browser far ahead of the workspace (TZ below), so a helper that reads the process
// clock instead of the workspace's zone fails here.
// Run: node --import tsx scripts/zone-time.selftest.ts
process.env.TZ = "Pacific/Kiritimati"; // UTC+14, the "browser"
const WS = "Pacific/Pago_Pago"; // UTC-11, the workspace: always another calendar day than the browser

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dateInZone, dayGroup, groupByDay, rememberZoneOffset, stampInZone, validZone, zoneLabel, zoneOffsetMinutes } from "../lib/zone-time";
import { noteStamp, noteStampZoned } from "../lib/inbox-notes";
import { shortDateTime } from "../lib/format/fixed-date";
import { dueLabel, localDate, parseDay, parseQuickAdd, type Task } from "../lib/tasks-client";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { WorkspaceClock } = await import("../components/shell/WorkspaceClock");
  const { TaskRead } = await import("../components/tasks/TaskRead");
  const { DatePicker, formatDate } = await import("../components/primitives/DatePicker");

  let passed = 0;
  const failed: string[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 10).join("\n")}`);
    }
  };

  check("Quick add refuses days the calendar lacks and keeps real ones as typed (V60-46)", () => {
    for (const bad of ["2027-02-29", "2027-02-30", "2027-04-31"]) {
      const q = parseQuickAdd(`Pay rent due:${bad}`, "2026-12-15");
      assert.equal(q.due, undefined, bad);
      assert.match(q.badDates?.[0] ?? "", new RegExp(`^due:${bad}: not a real date: \\w+ 2027 has no day ${bad.slice(8)}$`));
    }
    assert.deepEqual(parseQuickAdd("x due:2027-2-3", "2026-12-15").badDates, ["due:2027-2-3: use YYYY-MM-DD"]);
    assert.deepEqual(parseQuickAdd("x due:2027-13-01", "2026-12-15").badDates, ["due:2027-13-01: no month 13: use 01 to 12"]);
    assert.equal(parseQuickAdd("Leap day due:2028-02-29", "2026-12-15").due, "2028-02-29");
    assert.equal(parseQuickAdd("Compact due:20270203", "2026-12-15").due, "2027-02-03", "the compact form of a full date");
    assert.deepEqual(parseQuickAdd("x due:20270230", "2026-12-15").badDates, ["due:20270230: not a real date: February 2027 has no day 30"]);
    assert.equal(parseQuickAdd("x on:2027-04-30", "2026-12-15").scheduled, "2027-04-30");
    assert.deepEqual(parseQuickAdd("x on:04-31", "2026-12-15").badDates, ["on:04-31: not a real date: April has no day 31"]);
    assert.equal(parseDay("02-29", "2026-12-15"), "2028-02-29", "the next 29 February, not one that does not exist");
    assert.deepEqual(parseQuickAdd("Plan due:nextweek", "2026-12-15").unparsed, ["due:nextweek"], "words still go to unparsed");
  });

  check("a hand-edited impossible date is shown as written, not as the day it rolls over to", () => {
    assert.equal(dueLabel("2027-02-30", "2026-12-15"), "2027-02-30 (not a real date)");
    assert.equal(dueLabel("2027-03-02", "2026-12-15"), "2 Mar 2027");
  });

  check("shortcut days count from the workspace's date, not the browser's (V60-47)", () => {
    const now = new Date();
    const wsToday = dateInZone(now, WS);
    assert.notEqual(localDate(now), wsToday, "the fixture needs the browser on another day");
    assert.equal(parseQuickAdd("Island due:today", wsToday).due, wsToday);
    assert.equal(parseDay("tomorrow", "2026-12-31"), "2027-01-01");
    assert.equal(parseDay("fri", "2026-12-15"), "2026-12-18");
    assert.equal(parseDay("tue", "2026-12-15"), "2026-12-22", "a weekday is the next one, never today");
  });

  check("the inspector says the same as the list when the browser is a day ahead (V60-47)", () => {
    const wsToday = dateInZone(new Date(), WS);
    const task = { id: "T-0008", title: "Orbit", status: "todo", owner: "me", due: wsToday, created: "", updated: "", body: "", path: "tasks/T-0008.md", extra: {} } as unknown as Task;
    const inspector = h(TaskRead, { task, body: "", statuses: [{ id: "todo", label: "To do", category: "open" }], priorities: [], projects: [] } as never);
    const shown = renderToStaticMarkup(h(WorkspaceClock, { timeZone: WS, children: inspector }));
    assert.match(shown, /Due today/);
    assert.doesNotMatch(shown, /late/);
    // Without the workspace's zone it counts on the browser's clock: the disagreement V60-47 reported.
    assert.match(renderToStaticMarkup(inspector), /\d+ days? late/);
  });

  check("Inbox capture times are on the workspace's clock, day included near midnight (V60-59)", () => {
    // 18:16 in Yerevan (UTC+4) was shown as 14:16, the UTC text with its zone cut off.
    assert.equal(noteStamp("2026-12-15T14:16:13.497Z", "Asia/Yerevan"), "2026-12-15 18:16");
    assert.equal(noteStamp("2026-12-15T20:30:00.000Z", "Asia/Yerevan"), "2026-12-16 00:30");
    assert.equal(noteStampZoned("2026-12-15T14:16:13.497Z", "Asia/Yerevan"), "2026-12-15 18:16 GMT+4");
    assert.equal(noteStampZoned("2026-12-15T14:16:13.497Z", "UTC"), "2026-12-15 14:16 UTC");
    assert.equal(noteStamp("not a time", "UTC"), "not a time");
    // A time with no zone names no instant: shown as written, never shifted (a date-only note read as UTC
    // midnight showed 04:00, or the day before west of UTC).
    assert.equal(noteStamp("2026-12-12", "Asia/Yerevan"), "2026-12-12");
    assert.equal(noteStamp("2026-12-12", "America/Los_Angeles"), "2026-12-12");
    assert.equal(noteStampZoned("2026-12-12", "Asia/Yerevan"), "2026-12-12 (no zone)");
    assert.equal(noteStampZoned("2026-12-12T09:12:30", "Asia/Yerevan"), "2026-12-12 09:12 (no zone)");
    assert.equal(noteStamp("2026-12-12 09:12:00Z", "Asia/Yerevan"), "2026-12-12 13:12", "a space instead of T is still an instant");
    assert.equal(noteStamp("2026-12-12 09:12:30", "Asia/Yerevan"), "2026-12-12 09:12");
    assert.equal(noteStamp("2026-12-12T09:12:30", "Asia/Yerevan"), "2026-12-12 09:12");
    assert.equal(noteStamp("2026-12-12T09:12:00+02:00", "Asia/Yerevan"), "2026-12-12 11:12");
    // Task Created/Updated: the same text on the server and in a browser elsewhere (hydration error #418).
    assert.equal(shortDateTime(new Date("2026-12-15T20:30:00Z"), "Asia/Yerevan"), "16 Dec 2026, 00:30");
  });

  check("day groups name real dates: Today, Yesterday, weekdays, then months (V60-68)", () => {
    assert.equal(dayGroup("2026-12-15", "2026-12-15").label, "Today · 15 Dec");
    assert.equal(dayGroup("2026-12-14", "2026-12-15").label, "Yesterday · 14 Dec");
    assert.equal(dayGroup("2026-12-12", "2026-12-15").label, "Sat 12 Dec");
    assert.equal(dayGroup("2026-12-08", "2026-12-15").label, "December");
    assert.equal(dayGroup("2025-11-30", "2026-12-15").label, "November 2025");
    assert.equal(dayGroup("2026-12-31", "2027-01-01").label, "Yesterday · 31 Dec 2026");
    assert.deepEqual(dayGroup("2026-12-17", "2026-12-15"), { key: "2026-12-17", label: "Thu 17 Dec" }, "a day ahead (a fast clock) is its own day, above Today");
  });

  check("sessions group by the day they started in the workspace's zone; a resumed one stays on its day (V60-68)", () => {
    const rows = [
      { id: "resumed", start: "2026-12-10T09:00:00Z", last: "2026-12-15T10:00:00Z" },
      { id: "late-night", start: "2026-12-14T21:30:00Z" }, // 01:30 on the 15th in Yerevan, the 14th in UTC
      { id: "older", start: "2026-12-12T08:00:00Z" },
      { id: "undated" },
    ];
    const groups = groupByDay(rows, (r) => r.start, "2026-12-15", "Asia/Yerevan");
    assert.deepEqual(groups.map((g) => [g.label, g.rows.map((r) => r.id)]), [
      ["Today · 15 Dec", ["late-night"]],
      ["Sat 12 Dec", ["older"]],
      ["Thu 10 Dec", ["resumed"]],
      ["Date unknown", ["undated"]],
    ]);
    assert.equal(stampInZone("2026-12-14T21:30:00Z", "Asia/Yerevan"), "2026-12-15 01:30");
  });

  check("an unreadable zone degrades to UTC or the runtime's own zone instead of failing every page", () => {
    for (const bad of ["Etc/Unknown", "garbage", "UTC+4", ":Asia/Yerevan", ""]) assert.equal(validZone(bad), undefined, bad);
    assert.equal(validZone("Asia/Yerevan"), "Asia/Yerevan");
    const at = "2026-12-15T14:16:00Z";
    // A browser that does not know the zone the server sent uses its own instead of throwing a RangeError.
    assert.equal(stampInZone(at, "Etc/Unknown"), stampInZone(at, undefined));
    assert.equal(dateInZone(at, "Not/AZone"), dateInZone(at, undefined));
    assert.ok(zoneLabel(at, "garbage"));
    // ...unless the server sent its offset for that zone: then the browser counts at the server's offset.
    assert.equal(zoneOffsetMinutes(new Date(at), "Asia/Yerevan"), 240);
    assert.equal(zoneOffsetMinutes(new Date(at), "America/St_Johns"), -210);
    rememberZoneOffset("Not/Known", 240);
    assert.equal(stampInZone("2026-12-14T21:30:00Z", "Not/Known"), "2026-12-15 01:30");
    assert.equal(dateInZone("2026-12-14T21:30:00Z", "Not/Known"), "2026-12-15");
    assert.equal(zoneLabel(at, "Not/Known"), "GMT+4");
    rememberZoneOffset("Asia/Yerevan", 0);
    assert.equal(stampInZone("2026-12-14T21:30:00Z", "Asia/Yerevan"), "2026-12-15 01:30", "a zone the runtime knows ignores the offset");
    assert.ok(shortDateTime(new Date(at), "garbage"));
    // The server: Node reports TZ=garbage as Etc/Unknown and keeps local time in UTC; the workspace zone says UTC.
    const home = mkdtempSync(join(tmpdir(), "dodd-zone-"));
    try {
      const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "-e", "import('./lib/data/tasks.ts').then((m) => console.log(m.workspaceTimeZone(), m.workspaceToday()))"], { env: { ...process.env, TZ: "garbage", DODD_HOME: home }, encoding: "utf8", windowsHide: true });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), `UTC ${new Date().toISOString().slice(0, 10)}`);
      // Both calls fell back; the owner is told once (a logger warning on stderr).
      assert.equal(run.stderr.match(/time zone cannot be read/g)?.length ?? 0, 1, run.stderr);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  check("the date picker shows a hand-edited bad date as written instead of failing the inspector", () => {
    assert.equal(formatDate("2027-13-01"), "2027-13-01 (not a real date)");
    assert.equal(formatDate("2027-02-30"), "2027-02-30 (not a real date)");
    assert.equal(formatDate("2027-02-28"), "28 Feb 2027");
    assert.match(renderToStaticMarkup(h(WorkspaceClock, { timeZone: WS, children: h(DatePicker, { value: "2027-13-01", onChange: () => {} } as never) })), /2027-13-01 \(not a real date\)/);
  });

  console.log(`\n${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
})();
