// Self-test: which Inbound rows are archived, and which have returned (lib/data/inbound-archive.ts).
//   - archived and unchanged stays archived; new activity brings it back;
//   - a row that came back is "returned" for a few days, and not before, after or without a recorded activity time;
//   - a row that was never archived is never returned.
// Run: node --conditions=react-server --import tsx scripts/inbound-archive.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-inbound-archive-"));
process.env.DODD_HOME = root;
delete process.env.DODD_WORKSPACE;

void (async () => {
  try {
    const { isArchived, isReturned, RETURNED_DAYS } = await import("../lib/data/inbound-archive");
    const now = Date.parse("2026-12-14T12:00:00Z");
    const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
    const store = {
      "gh:same": { archivedAt: hoursAgo(50), activityAt: hoursAgo(30) },
      "gh:newer": { archivedAt: hoursAgo(50), activityAt: hoursAgo(30) },
      "gh:old": { archivedAt: hoursAgo(900), activityAt: hoursAgo(800) },
      "gh:bare": { archivedAt: hoursAgo(50), activityAt: null },
    };
    assert.equal(isArchived(store, "gh", "same", hoursAgo(30)), true, "unchanged: still archived");
    assert.equal(isArchived(store, "gh", "newer", hoursAgo(5)), false, "new activity brings it back");
    assert.equal(isReturned(store, "gh", "newer", hoursAgo(5), now), true, "back within the window: returned");
    assert.equal(isReturned(store, "gh", "same", hoursAgo(30), now), false, "unchanged is archived, not returned");
    assert.equal(isReturned(store, "gh", "old", hoursAgo(24 * RETURNED_DAYS + 1), now), false, "back long ago: the mark has expired");
    assert.equal(isReturned(store, "gh", "bare", hoursAgo(5), now), false, "no recorded activity time: cannot tell");
    assert.equal(isReturned(store, "gh", "never", hoursAgo(5), now), false, "never archived");
    assert.equal(isReturned(store, "gh", "newer", undefined, now), false, "a row without a time");
    console.log("inbound archive: 8 passed, 0 failed");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
