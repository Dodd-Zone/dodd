// @selftest react-server
// Self-test: which Inbound rows are archived, and which have returned (lib/data/inbound-archive.ts).
//   - archived and unchanged stays archived; new activity brings it back;
//   - a row that came back is "returned" for a few days, and not before, after or without a recorded activity time;
//   - a row that was never archived is never returned;
//   - Undo of an archive writes the replaced entry back, so a returned row is returned again (and a fresh one is gone).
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
    const { archiveUnread, isArchived, isReturned, readArchive, setArchived, asArchiveEntry, RETURNED_DAYS } = await import("../lib/data/inbound-archive");
    assert.equal(archiveUnread(), null, "a missing archive is an empty one");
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
    // Undo (V60-15): archiving a returned row and undoing it puts its earlier entry back; a first archive undone leaves nothing.
    const back = new Date(Date.now() - 3600_000).toISOString();
    const earlier = { archivedAt: new Date(Date.now() - 50 * 3600_000).toISOString(), activityAt: new Date(Date.now() - 30 * 3600_000).toISOString() };
    setArchived("gh", "ret", false, null, earlier); // a restore with an entry writes that entry: the row's earlier archive
    assert.equal(isReturned(readArchive(), "gh", "ret", back), true, "the row has returned after new activity");
    const replaced = setArchived("gh", "ret", true, back);
    assert.deepEqual(replaced, earlier, "archiving answers the entry it replaced");
    assert.equal(isArchived(readArchive(), "gh", "ret", back), true, "archived again");
    setArchived("gh", "ret", false, back, asArchiveEntry(replaced));
    assert.deepEqual(readArchive()["gh:ret"], earlier, "Undo writes the earlier entry back");
    assert.equal(isReturned(readArchive(), "gh", "ret", back), true, "so the row is marked Returned again");
    assert.equal(setArchived("gh", "fresh", true, back), null, "a first archive replaced nothing");
    setArchived("gh", "fresh", false, back, null);
    assert.equal(readArchive()["gh:fresh"], undefined, "and its Undo leaves no entry");
    assert.equal(asArchiveEntry({ archivedAt: "not a date", activityAt: null }), null, "a malformed entry is refused");
    // A row archived twice (a second tab, a second press): the entry stays, and either Undo takes the row out.
    assert.equal(setArchived("gh", "twice", true, back), null);
    const first = readArchive()["gh:twice"];
    assert.equal(setArchived("gh", "twice", true, back), null, "the second archive answers what the first one replaced");
    assert.deepEqual(readArchive()["gh:twice"], first, "and keeps the first entry");
    setArchived("gh", "twice", false, back, null);
    assert.equal(readArchive()["gh:twice"], undefined, "so its Undo restores the row");
    // The same for a row that had returned: both answers name the earlier entry.
    setArchived("gh", "again", false, null, earlier);
    assert.deepEqual(setArchived("gh", "again", true, back), earlier);
    assert.deepEqual(setArchived("gh", "again", true, back), earlier, "the second answer is the first one's");
    setArchived("gh", "again", false, back, asArchiveEntry(earlier));
    assert.deepEqual(readArchive()["gh:again"], earlier, "Undo of the second brings the earlier entry back");
    // Both Undos are pressed: the second one finds the earlier entry there already and keeps what it recorded.
    const recorded = { label: "Ship it?", title: "A row", source: "Feed" };
    setArchived("gh", "both", true, back, null, recorded);
    const entry = readArchive()["gh:both"]!;
    const later = new Date(Date.now() + 60_000).toISOString();
    setArchived("gh", "both", true, later);
    const sent = asArchiveEntry({ archivedAt: entry.archivedAt, activityAt: entry.activityAt })!;
    setArchived("gh", "both", false, later, sent);
    setArchived("gh", "both", false, later, sent);
    assert.deepEqual(readArchive()["gh:both"]?.decision, recorded, "the second Undo does not drop the recorded decision");
    // What the row asks is still taken from the later press, unless it couldn't be read.
    const asked = { label: "Approve?", title: "A row", source: "Feed" };
    setArchived("gh", "asks", true, back, null, asked);
    setArchived("gh", "asks", true, back, null, "unknown");
    assert.deepEqual(readArchive()["gh:asks"]?.decision, asked, "what was read stays");
    setArchived("gh", "asks", true, back, null, null);
    assert.equal(readArchive()["gh:asks"]?.decision, null, "a later reading replaces it");
    fs.writeFileSync(path.join(root, ".dodd", "inbound", "archive.json"), "{ half");
    assert.match(archiveUnread()!, /archived are listed as open/, "a damaged archive is said, not read as empty without a word");
    console.log("inbound archive: 28 passed, 0 failed");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
