// Self-test: the Inbox page's data helpers (frames 0115, 0116, 0132): the search needs every word, in the
// title or the text, and the old /library?view=inbox address lands on the Inbox, keeping the open note only
// when it is an inbox note.
// Run: node --import tsx scripts/inbox.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { filterNotes, inboxHref, noteExcerpt, noteKey, noteStamp, type InboxNoteRow } from "../lib/inbox-notes";

void (async () => {
  // The component files use the JSX transform Next gives them; here the classic one needs React in scope.
  (globalThis as { React?: unknown }).React = await import("react");
  const { outcomeOf, ProcessResult } = await import("../components/inbox/NoteProcess");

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

  const notes: InboxNoteRow[] = [
    { id: "inbox/a.md", title: "Call the vendor", text: "Call the vendor about the renewal quote.", when: "2026-12-07T08:48:00Z" },
    { id: "inbox/b.md", title: "Snapshot retention", text: "Investigate how long snapshots are kept.", when: "2026-12-06T08:00:00Z" },
  ];
  check("the Inbox search needs every word, in the title or the text, ignoring case", () => {
    assert.equal(filterNotes(notes, "").length, 2);
    assert.deepEqual(filterNotes(notes, "VENDOR renewal").map((n) => n.id), ["inbox/a.md"]);
    assert.deepEqual(filterNotes(notes, "snapshots retention").map((n) => n.id), ["inbox/b.md"]);
    assert.deepEqual(filterNotes(notes, "vendor snapshots"), []);
  });

  check("the old brain-dump address lands on the Inbox and keeps only an inbox note", () => {
    assert.equal(inboxHref(), "/inbox");
    assert.equal(inboxHref("inbox/2026-12-01-first note.md"), "/inbox?note=inbox%2F2026-12-01-first%20note.md");
    assert.equal(inboxHref("missions/x/README.md"), "/inbox");
    assert.equal(inboxHref("inbox/triaged/2026-12/a.md"), "/inbox");
    assert.equal(inboxHref("inbox/../secrets.md"), "/inbox");
  });

  check("a row reads as a key, a date and the start of the text", () => {
    assert.equal(noteKey("inbox/2026-12-12-note-5.md"), "note-5");
    assert.equal(noteKey("inbox/no-date.md"), "no-date");
    assert.equal(noteStamp("2026-12-12T09:12:00.000Z", "UTC"), "2026-12-12 09:12");
    assert.equal(noteExcerpt({ title: "Ledger", text: "Ledger: ask the accountant" }), "ask the accountant");
    assert.equal(noteExcerpt({ title: "Long", text: "x ".repeat(200) }).length, 141);
  });

  check("a note processed before shows the task it became, once, with the counts and no second task", () => {
    const done = outcomeOf({ note: "inbox/a.md", archivedAs: "inbox/triaged/2026-12/a.md", tasks: [{ id: "T-0007", key: "BCN-53", title: "Call the vendor" }], counts: { inbox: 4, openTasks: 7 } });
    assert.deepEqual([done.key, done.id, done.repeated, done.gone, done.href], ["BCN-53", "T-0007", true, false, "/tasks?task=T-0007"]);
    const html = renderToStaticMarkup(h(ProcessResult, { outcome: done, source: "inbox/a.md" }));
    assert.match(html, /Already processed: nothing was created again/);
    assert.match(html, /Inbox <b>4<\/b> · Open tasks <b>7<\/b>/);
    assert.match(html, /Display key<\/dt><dd>BCN-53/);
    assert.match(html, /Internal ID<\/dt><dd>T-0007/);
    const gone = outcomeOf({ note: "inbox/a.md", archivedAs: "x", tasks: [], counts: { inbox: 4, openTasks: 6 } });
    assert.equal(gone.gone, true);
    assert.match(renderToStaticMarkup(h(ProcessResult, { outcome: gone, source: "inbox/a.md" })), /has since been deleted/);
  });

  console.log(`\ninbox selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
})();
