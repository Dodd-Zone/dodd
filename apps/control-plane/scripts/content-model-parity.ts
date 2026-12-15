// Parity check: the old hardcoded classifier vs the content-model rules, over
// every .md file the Library walks (same roots and skips as lib/scan.ts).
//
//   node --conditions=react-server --import tsx scripts/content-model-parity.ts
//
// Exits 1 and lists every path whose kind or captured fields differ. Kept so a
// content.yaml change can be checked against the built-in behavior.

import fs from "node:fs";
import path from "node:path";
import { VAULT_DIRS, itemRoot } from "../lib/config";
import { classifyPath } from "../lib/content-model";
import { DEFAULT_CONTENT_MODEL } from "../lib/content-model-defaults";

// The classifier as it was hardcoded in lib/scan.ts before content.yaml.
function legacyClassify(relPath: string): Record<string, unknown> | null {
  const parts = relPath.split("/");
  if (parts.includes("_template")) return null;
  if (parts[0] === "ops-runs" && parts.length >= 3) return { kind: "report", job: parts[1] };
  if (parts[0] === "services" && parts[1] === "jobs" && parts[2] === "definitions" && parts.length === 5 && parts[4] === "prompt.md") {
    return { kind: "ops-job", job: parts[3] };
  }
  // Added with Phase 3 (job definitions moved into modules); same kind, new homes.
  if (parts[0] === "modules" && parts[2] === "jobs" && parts.length === 5 && parts[4] === "prompt.md") {
    return { kind: "ops-job", module: parts[1], job: parts[3] };
  }
  if (parts[0] === "packs" && parts[2] === "modules" && parts[4] === "jobs" && parts.length === 7 && parts[6] === "prompt.md") {
    return { kind: "ops-job", pack: parts[1], module: parts[3], job: parts[5] };
  }
  // Added with content/meta/ (core 0.5.0): Dodd's own sessions, reviews and initiatives.
  if (parts[0] === "meta") {
    const last = parts[parts.length - 1];
    if (parts[1] === "initiatives" && parts[3] === "sessions" && parts.length >= 6 && last === "summary.md") {
      return { kind: "session", initiative: parts[2], session: parts[4] };
    }
    if ((parts[1] === "sessions" || parts[1] === "reviews") && parts.length >= 4 && last === "summary.md") {
      return { kind: "session", session: parts[2] };
    }
    if (parts[1] === "reviews" && parts.length === 4 && last === "report.md") return { kind: "review", session: parts[2] };
    if (parts[1] === "initiatives" && (parts[3] === "sessions" || parts[3] === "evidence")) return null;
    if (parts[1] === "sessions" || parts[1] === "reviews") return null;
    if (parts[1] === "initiatives" && parts.length === 4 && parts[3] === "README.md") return { kind: "initiative", slug: parts[2] };
    if (parts.length === 2 && parts[1] === "README.md") return { kind: "doc", area: "meta-index" };
    return null;
  }
  if (parts[0] === "missions" && parts[2] === "sessions" && parts[parts.length - 1] === "summary.md") {
    return { kind: "session", mission: parts[1], session: parts[3] };
  }
  if (parts[0] === "missions" && parts[2] === "sessions") return null;
  if (parts[0] === "missions" && parts[2] === "evidence") return null;
  if (parts[0] === "missions" && parts.length === 3 && parts[2] === "README.md") return { kind: "mission", slug: parts[1] };
  if (parts[0] === "labs" && parts.length === 3 && parts[2] === "README.md") return { kind: "lab", slug: parts[1] };
  if (parts[0] === "intel" && parts.length === 4 && parts[3] === "README.md") return { kind: "intel", domain: parts[1], slug: parts[2] };
  if (parts[0] === "vault" && parts[1] === "decisions" && parts.length === 4 && parts[3] === "README.md") return { kind: "decision", slug: parts[2] };
  if (parts[0] === "vault" && parts[1] === "learnings" && parts.length === 4 && parts[3] === "README.md") return { kind: "learning", slug: parts[2] };
  // Added with lessons (docs/lessons.md); same shape as learnings.
  if (parts[0] === "vault" && parts[1] === "lessons" && parts.length === 4 && parts[3] === "README.md") return { kind: "lesson", slug: parts[2] };
  if (parts[0] === "vault" && parts[1] === "investigations" && parts.length === 4 && parts[3] === "README.md") return { kind: "investigation", slug: parts[2] };
  if (parts[0] === "projects" && parts.length === 4 && parts[3] === "README.md") return { kind: "project", area: parts[1], slug: parts[2] };
  if (parts[0] === "projects" && parts.length === 2 && parts[1] === "README.md") return { kind: "doc", area: "projects-index" };
  if (parts[0] === "inbox" && parts.length === 2) return { kind: "inbox-item" };
  // Added with tasks (content/tasks/, one file each); this branch was missing,
  // so every task file showed as a difference.
  if (parts[0] === "tasks" && parts.length === 2) return { kind: "task" };
  return null;
}

function walk(dir: string, rel: string, acc: string[]): void {
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      walk(path.join(dir, e.name), r, acc);
    } else if (e.isFile() && e.name.endsWith(".md")) acc.push(r);
  }
}

const files: string[] = [];
for (const root of VAULT_DIRS) walk(path.join(itemRoot(root), root), root, files);

const norm = (o: Record<string, unknown> | null) =>
  o ? JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))) : "null";

let diffs = 0;
const kinds: Record<string, number> = {};
for (const f of files) {
  const a = norm(legacyClassify(f));
  const b = norm(classifyPath(f, DEFAULT_CONTENT_MODEL));
  if (a !== b) {
    diffs++;
    console.log(`DIFF ${f}\n  legacy: ${a}\n  model:  ${b}`);
  }
  const k = classifyPath(f, DEFAULT_CONTENT_MODEL)?.kind ?? "(skipped)";
  kinds[k] = (kinds[k] ?? 0) + 1;
}
console.log(`${files.length} files checked, ${diffs} differences`);
console.log(JSON.stringify(kinds));
process.exit(diffs ? 1 : 0);
