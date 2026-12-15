import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Slugs that pass /^[a-zA-Z0-9._-]+$/ but name the parent folder instead of a child.
// A status change on "missions/.." used to rewrite content/README.md, and
// "meta/initiatives/.." rewrote content/meta/README.md.

async function main() {
  const workspace = mkdtempSync(join(tmpdir(), "dodd-slug-safety-"));
  const claudeDir = mkdtempSync(join(tmpdir(), "dodd-slug-safety-claude-"));
  process.env.DODD_HOME = workspace;
  process.env.CLAUDE_CONFIG_DIR = claudeDir;
  process.env.DODD_NO_BROWSER = "1";
  try {
    const content = join(workspace, "content");
    const doc = (title: string) => `---\ntitle: ${title}\nstatus: draft\n---\n\n# ${title}\n`;
    const write = (rel: string, text: string) => {
      const file = join(content, ...rel.split("/"));
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, text);
      return file;
    };
    // Every README a "." or ".." slug could reach, plus real children.
    const targets = [
      write("README.md", doc("Content root")),
      write("missions/README.md", doc("Missions index")),
      write("meta/README.md", doc("Meta root")),
      write("meta/initiatives/README.md", doc("Initiatives index")),
    ];
    const realMission = write("missions/real-mission/README.md", doc("Real mission"));
    const realInitiative = write("meta/initiatives/real-initiative/README.md", doc("Real initiative"));
    const before = targets.map((file) => readFileSync(file));

    const { POST } = await import("../app/api/missions/move/route");
    const { missionStatuses } = await import("../lib/capture");
    const toStatus = missionStatuses().find((status) => status !== "draft");
    assert.ok(toStatus, "the content model has a status other than draft");
    const move = (body: Record<string, unknown>) => POST(new Request("http://localhost:38472/api/missions/move", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    const unchanged = (label: string) => targets.forEach((file, i) => {
      assert.ok(readFileSync(file).equals(before[i]), `${label}: ${file} changed`);
    });

    for (const slug of ["..", ".", "...", "../missions", "real-mission/..", "a/b", "a\\b"]) {
      for (const kind of [undefined, "mission", "initiative"]) {
        const response = await move({ slug, toStatus, ...(kind ? { kind } : {}) });
        assert.ok(response.status >= 400 && response.status < 500, `${kind ?? "default"} ${JSON.stringify(slug)} must be refused, got ${response.status}`);
        unchanged(`${kind ?? "default"} ${JSON.stringify(slug)}`);
      }
    }
    assert.equal((await move({ slug: "missing-mission", toStatus })).status, 404);
    unchanged("missing mission");

    // Real children keep working, including dotted names.
    const ok = await move({ slug: "real-mission", toStatus });
    assert.equal(ok.status, 200);
    assert.match(readFileSync(realMission, "utf8"), new RegExp(`status: ${toStatus}`));
    const okInitiative = await move({ slug: "real-initiative", toStatus, kind: "initiative" });
    assert.equal(okInitiative.status, 200);
    assert.match(readFileSync(realInitiative, "utf8"), new RegExp(`status: ${toStatus}`));
    unchanged("real children");
    const dotted = write("missions/v0.5-notes/README.md", doc("Dotted"));
    assert.equal((await move({ slug: "v0.5-notes", toStatus })).status, 200);
    assert.match(readFileSync(dotted, "utf8"), new RegExp(`status: ${toStatus}`));

    // The shared helper.
    const { directChild, isSafeSlug } = await import("../lib/safe-slug");
    for (const bad of [".", "..", "...", "", "a/b", "a\\b", "../x", 7, null, undefined]) {
      assert.equal(isSafeSlug(bad), false, `isSafeSlug(${String(bad)})`);
      assert.equal(directChild(content, bad), null, `directChild(${String(bad)})`);
    }
    for (const good of ["m", "v0.5-notes", "2026-12-09-name", ".hidden", "a..b"]) {
      assert.equal(isSafeSlug(good), true, `isSafeSlug(${good})`);
      assert.equal(directChild(content, good)?.endsWith(good), true);
    }

    // Capture scaffolds: no kind may create a file for a "." or ".." slug.
    const { scaffoldItem, captureKinds } = await import("../lib/capture");
    const kinds = captureKinds();
    assert.ok(kinds.length > 0);
    for (const kind of kinds) {
      for (const slug of ["..", "."]) {
        assert.throws(() => scaffoldItem(kind, { slug, title: "x", intelDomain: "x" }), undefined, `${kind} ${slug}`);
      }
    }
    assert.equal(existsSync(join(workspace, "README.md")), false, "no scaffold wrote outside content/");
    unchanged("scaffold");

    // A lesson candidate naming "memory: .." must not resolve to the memory folder's parent.
    const { candidateRef } = await import("../lib/data/source-paths");
    const { memoryDirFor } = await import("@dodd/lessons");
    const { WORKSPACE_ROOT } = await import("../lib/config");
    mkdirSync(memoryDirFor(WORKSPACE_ROOT), { recursive: true });
    for (const name of ["..", "."]) {
      const ref = candidateRef({ source: { kind: "memory", path: `memory: ${name}`, date: null } } as never);
      assert.equal(ref.abs, null, `memory: ${name} resolved to ${ref.abs}`);
    }

    console.log("Slug safety passed: '.' and '..' are refused by the mission move route, capture scaffolds and memory sources; real and dotted names still work.");
  } finally {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(claudeDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
