// @selftest react-server
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// POST /api/items/move-inbox reads an inbox item, copies it into a typed home and moves it to the archive.
// The id may name only a Markdown file directly in content/inbox, whatever the platform: the
// Windows separator, "..", drive letters and colons must not reach another folder, and the
// code checkout is not a valid home for an inbox item.

async function main() {
  const workspace = mkdtempSync(join(tmpdir(), "dodd-move-inbox-"));
  const claudeDir = mkdtempSync(join(tmpdir(), "dodd-move-inbox-claude-"));
  process.env.DODD_HOME = workspace;
  process.env.CLAUDE_CONFIG_DIR = claudeDir;
  process.env.DODD_NO_BROWSER = "1";
  try {
    const content = join(workspace, "content");
    const write = (rel: string, text: string) => {
      const file = join(content, ...rel.split("/"));
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
      return file;
    };
    const note = (title: string) => `---\ntitle: ${title}\n---\n\n# ${title}\n\nbody\n`;
    // Files an escaping id would reach: next to inbox/, a level up, and the workspace root.
    const victims = [write("missions/victim.md", note("Victim")), write("victim.md", note("Top")), write("inbox-sibling.md", note("Sibling"))];
    const outside = join(workspace, "outside.md");
    writeFileSync(outside, note("Outside"));
    victims.push(outside);
    const real = write("inbox/real-note.md", note("Real note"));
    write("inbox/v0.5 notes.md", note("Spaces and dots"));
    write("inbox/2026-12-21-a..b.md", note("Double dot inside a name"));

    const { POST } = await import("../app/api/items/move-inbox/route");
    const { captureKinds } = await import("../lib/capture");
    const toKind = captureKinds()[0];
    assert.ok(toKind, "the content model has a capture kind");
    const move = (id: unknown, extra: Record<string, unknown> = {}) => POST(new Request("http://localhost:38472/api/items/move-inbox", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, toKind, ...extra }),
    }));
    const before = victims.map((file) => readFileSync(file));
    const unchanged = (label: string) => victims.forEach((file, i) => {
      assert.ok(existsSync(file) && readFileSync(file).equals(before[i]), `${label}: ${file} was changed or deleted`);
    });

    // Windows-style and POSIX-style hostile ids, and ones no platform should accept.
    const hostile = [
      "inbox/..\\missions\\victim.md", "inbox/..\\victim.md", "inbox/..\\..\\outside.md",
      "inbox/..\\..\\CLAUDE.core.md", "inbox/sub\\x.md", "inbox/C:\\Windows\\win.md", "inbox/C:x.md",
      "inbox/x.md:stream", "inbox/\\\\server\\share\\x.md", "inbox/x\u0000.md", "inbox/x\n.md", "inbox/x\t.md",
      "inbox/x.md.", "inbox/x.md ", "inbox/.md", "inbox/",
      "inbox/../missions/victim.md", "inbox/../../outside.md", "inbox/sub/x.md", "inbox//x.md", "inbox/x.txt",
      "/inbox/x.md", "../inbox/real-note.md", "missions/victim.md", "inbox", "INBOX/real-note.md", "inbox\\real-note.md",
      "services/jobs/definitions/x.md", "C:/inbox/real-note.md", 7, {}, ["inbox/real-note.md"],
    ];
    for (const id of hostile) {
      const response = await move(id);
      assert.ok(response.status >= 400 && response.status < 500, `${JSON.stringify(id)} must be refused, got ${response.status}`);
      unchanged(JSON.stringify(id));
    }
    assert.equal((await move("inbox/missing.md")).status, 404);
    unchanged("missing item");
    assert.ok(existsSync(real), "refused ids left the real item alone");

    // The id helper, on text alone (the same on every platform).
    const { inboxItemName, inboxItemPath } = await import("../lib/safe-slug");
    for (const id of hostile) assert.equal(inboxItemName(id), null, `inboxItemName(${JSON.stringify(id)})`);
    for (const id of ["inbox/real-note.md", "inbox/v0.5 notes.md", "inbox/2026-12-21-a..b.md", "inbox/.hidden.md", "inbox/é.md"]) {
      assert.equal(inboxItemName(id), id.slice(6), `inboxItemName(${JSON.stringify(id)})`);
    }
    assert.equal(inboxItemPath(join(content, "inbox"), "inbox/..\\x.md"), null);
    assert.equal(inboxItemPath(join(content, "inbox"), "inbox/real-note.md"), real);

    // A link planted in the inbox does not lead out: the item is not served.
    try {
      symlinkSync(join(content, "missions", "victim.md"), join(content, "inbox", "linked.md"), "file");
      const response = await move("inbox/linked.md");
      assert.equal(response.status, 404, "a link in the inbox is not an inbox item");
      unchanged("link in the inbox");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM" && (error as NodeJS.ErrnoException).code !== "EACCES") throw error;
      console.log("SKIP link check: could not create a file link here");
    }

    // Legitimate ids still move, and the item leaves the inbox.
    for (const [id, slug] of [["inbox/real-note.md", "real-note"], ["inbox/v0.5 notes.md", "moved-notes"], ["inbox/2026-12-21-a..b.md", "dotted-name"]]) {
      const response = await move(id, { toSlug: slug });
      assert.equal(response.status, 200, `${id}: ${JSON.stringify(await response.clone().json())}`);
      assert.equal(existsSync(join(content, ...id.split("/"))), false, `${id} left the inbox`);
    }
    unchanged("legitimate moves");

    console.log("Move-inbox confinement passed: only direct children of content/inbox move, on every platform; real items still move.");
  } finally {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(claudeDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
