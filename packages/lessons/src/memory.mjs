// Claude Code's auto-memory as an inbox for lessons.
//
// Claude writes memory files on its own (~/.claude/projects/<project>/memory/*.md, indexed
// by MEMORY.md, which loads into every session in that folder). Feedback and reference
// memories are lessons in all but name, so the intake job offers new ones as lesson
// candidates. Once one becomes a lesson, its memory file is left as a short pointer
// (so it is not offered again and Claude does not re-learn it) and its MEMORY.md line
// is removed, which keeps that always-loaded index small.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readToWrite } from "../../core-lib/src/read-to-write.mjs";
import { editFrontmatter, splitFrontmatter } from "./edit.mjs";
import { parseFrontmatter, today, writeFileAtomic } from "./store.mjs";

/** The kinds of memory that become lessons. User and project memories stay memories. */
export const LESSON_MEMORY_TYPES = ["feedback", "reference"];
export const MEMORY_POINTER_LINE =
  "- Lessons from past sessions live in the Dodd workspace (content/vault/lessons/); the dodd plugin injects matching ones automatically. Memories moved there are short pointers.";

/** Claude Code's project key for a folder: every character that is not a letter or digit becomes "-". */
export function projectKey(dir) {
  return path.resolve(dir).replace(/[^A-Za-z0-9]/g, "-");
}

/** The auto-memory folder Claude Code uses for sessions started in `dir`. */
export function memoryDirFor(dir, env = process.env) {
  const base = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(os.homedir(), ".claude");
  return path.join(base, "projects", projectKey(dir), "memory");
}

function memoryType(fm) {
  return fm?.metadata?.type ?? fm?.type ?? null;
}

/**
 * Memory files that could become lessons: feedback and reference memories not yet
 * moved. Each: { file, name, description, type, body, mtimeMs }.
 */
export function listMemoryCandidates(memDir) {
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(memDir).filter((n) => n.endsWith(".md") && n !== "MEMORY.md");
  } catch {
    return out;
  }
  for (const n of names.sort()) {
    const file = path.join(memDir, n);
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const fm = parseFrontmatter(text);
    if (!fm || !LESSON_MEMORY_TYPES.includes(memoryType(fm)) || fm.moved_to_lesson) continue;
    out.push({
      file,
      name: typeof fm.name === "string" ? fm.name : n.replace(/\.md$/, ""),
      description: typeof fm.description === "string" ? fm.description : "",
      type: memoryType(fm),
      body: splitFrontmatter(text)?.body.trim() ?? "",
      mtimeMs: fs.statSync(file).mtimeMs,
    });
  }
  return out;
}

/**
 * Turn a memory file into a pointer to the lesson that replaced it, and drop its line
 * from MEMORY.md (adding the one pointer line if the index has none). Returns what
 * changed. The memory's frontmatter keeps its name and type, gains moved_to_lesson.
 */
export function markMemoryMoved(memFile, lessonId) {
  editFrontmatter(memFile, (doc) => {
    doc.set("moved_to_lesson", lessonId);
    const d = doc.get("description");
    doc.set("description", `Moved to Dodd lesson ${lessonId}${typeof d === "string" && d ? `: ${d}` : ""}`);
  });
  const text = fs.readFileSync(memFile, "utf8");
  const parts = splitFrontmatter(text);
  const stub = `\nMoved on ${today()} to the Dodd lesson \`${lessonId}\` (content/vault/lessons/${lessonId}/README.md in the workspace). Matching lessons are injected into sessions automatically; edit the lesson, not this file.\n`;
  writeFileAtomic(memFile, `${parts.open}${parts.yaml}${parts.close}${stub}`);

  const index = path.join(path.dirname(memFile), "MEMORY.md");
  let removed = false;
  try {
    const base = path.basename(memFile);
    const lines = readToWrite(index).split(/\r?\n/);
    const kept = lines.filter((l) => !(l.trim().startsWith("-") && l.includes(`](${base})`)));
    removed = kept.length !== lines.length;
    if (!kept.some((l) => l.includes("content/vault/lessons/"))) {
      // The pointer goes right after the title so it is read first.
      const at = kept.findIndex((l) => l.startsWith("# ")) + 1;
      kept.splice(at, 0, "", MEMORY_POINTER_LINE);
    }
    if (removed || !lines.some((l) => l.includes("content/vault/lessons/"))) writeFileAtomic(index, kept.join("\n"));
  } catch {
    /* no index, or one that can't be written back whole: the file stub is enough */
  }
  return { memFile, lessonId, indexLineRemoved: removed };
}

/** A lesson candidate draft from a memory file (the user edits it before accepting). */
export function memoryToDraft(m) {
  const summary = (m.description || m.body.split("\n").find((l) => l.trim()) || m.name).replace(/\s+/g, " ").trim();
  return {
    title: m.name.replace(/^(feedback|reference)_/, "").replace(/_/g, " "),
    summary: summary.length > 240 ? `${summary.slice(0, 237)}...` : summary,
    category: m.type === "reference" ? "reference" : "preference",
    severity: "medium",
    detail: m.body,
  };
}
