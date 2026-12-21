// mergeCandidate(ws, cid, into): `into` names a lesson folder. It must be a plain lesson id
// that resolves directly under the lessons folder; anything that could point elsewhere (a
// separator of either platform, "..", a drive letter) is refused before any file is read or
// rewritten. Runs on a disposable workspace.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addCandidate, mergeCandidate, readQueue } from "./queue.mjs";

const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-merge-confinement-"));
try {
  const lessons = path.join(ws, "content", "vault", "lessons");
  const lessonText = (id) => `---\nid: ${id}\ntitle: ${id}\nsources: []\nlast_verified: 2020-01-01\n---\n\n# ${id}\n`;
  fs.mkdirSync(path.join(lessons, "real-lesson"), { recursive: true });
  fs.writeFileSync(path.join(lessons, "real-lesson", "README.md"), lessonText("real-lesson"));
  // README files an escaping `into` could reach, each with frontmatter a merge would rewrite.
  const victims = [
    path.join(ws, "content", "vault", "README.md"),
    path.join(ws, "content", "README.md"),
    path.join(ws, "README.md"),
    path.join(lessons, "README.md"),
  ];
  for (const file of victims) fs.writeFileSync(file, lessonText("victim"));
  const before = victims.map((file) => fs.readFileSync(file, "utf8"));
  const unchanged = (label) => victims.forEach((file, i) => assert.equal(fs.readFileSync(file, "utf8"), before[i], `${label}: ${file} was rewritten`));

  const candidate = (n) => addCandidate(ws, { source: { kind: "migration", path: `x/${n}.md` }, draft: { title: `Candidate ${n}`, summary: "s" } });
  const cid = candidate("one").cid;

  const hostile = [
    "..", ".", "../..", "..\\..", "..\\", "../", "real-lesson/..", "real-lesson\\..\\..", "..\\..\\..",
    "C:\\x", "C:x", "C:/x", "\\\\server\\share", "//server/share", "/etc", "a/b", "a\\b", "Real-Lesson", "-lead",
    "real-lesson\u0000", "real-lesson\n", "", "  ", 7, null, undefined, {}, ["real-lesson"],
  ];
  for (const into of hostile) {
    assert.throws(() => mergeCandidate(ws, cid, into), /lesson id|no lesson|must/, `into ${JSON.stringify(into)} must be refused`);
    unchanged(JSON.stringify(into));
    assert.equal(readQueue(ws).items.find((i) => i.cid === cid).status, "pending", `into ${JSON.stringify(into)} left the candidate pending`);
  }
  assert.throws(() => mergeCandidate(ws, cid, "missing-lesson"), /no lesson/);

  // A lesson folder that is a link or junction to a folder outside the lessons folder, and a
  // README that is a link, must not lead the rewrite out of it.
  {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-merge-outside-"));
    try {
      const outsideReadme = path.join(outside, "README.md");
      fs.writeFileSync(outsideReadme, lessonText("outside"));
      fs.mkdirSync(path.join(lessons, "link-readme"));
      let linked = false;
      try {
        fs.symlinkSync(outside, path.join(lessons, "linked-lesson"), "junction");
        fs.symlinkSync(outsideReadme, path.join(lessons, "link-readme", "README.md"), "file");
        linked = true;
      } catch (error) {
        console.log(`SKIP link checks: could not create a link here (${error.code})`);
      }
      if (linked) {
        const outsideBefore = fs.readFileSync(outsideReadme, "utf8");
        for (const into of ["linked-lesson", "link-readme"]) {
          assert.throws(() => mergeCandidate(ws, cid, into), /must be a lesson folder/, `${into} must be refused`);
          assert.equal(fs.readFileSync(outsideReadme, "utf8"), outsideBefore, `${into}: the README outside was rewritten`);
          assert.equal(readQueue(ws).items.find((i) => i.cid === cid).status, "pending");
        }
      }
    } finally {
      fs.rmSync(path.join(lessons, "linked-lesson"), { recursive: true, force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  }

  // A real lesson id still merges and records the source.
  const result = mergeCandidate(ws, cid, "real-lesson");
  assert.equal(result.lesson, "real-lesson");
  assert.equal(path.dirname(path.dirname(result.file)), lessons);
  assert.match(fs.readFileSync(path.join(lessons, "real-lesson", "README.md"), "utf8"), /x\/one\.md/);
  assert.equal(readQueue(ws).items.find((i) => i.cid === cid).status, "merged");
  unchanged("a real merge");
  console.log("Merge confinement passed: only a lesson id inside the lessons folder can be merged into; a real merge still works.");
} finally {
  fs.rmSync(ws, { recursive: true, force: true });
}
