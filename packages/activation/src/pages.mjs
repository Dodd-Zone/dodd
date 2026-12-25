// The scripts that make a project's own pages (docs/project-hub.md, "Pages that Dodd renews"):
// `view:<KEY>/page/<id>` is what an entry `renew` of ui.nav in project.yaml starts. Its members are
// the script, the files the entry names beside it, and START, which holds how it is started. So
// another argument or another page to write waits for the owner like a changed script. The key is of the
// kind `view`: an older Dodd that reads the same state.json keeps it and supplies nothing of it.
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { LIMITS, groupFromMembers } from "./store.mjs";
import { projectFolders } from "./views.mjs";

const PAGE_KEY = /^view:([A-Z][A-Z0-9]{1,9})\/page\/([a-z0-9][a-z0-9_-]{0,63})$/;
/** The member that says how the script is started. No file of the workspace. */
export const START = "how-it-starts.json";
export const pageKey = (project, id) => `view:${project}/page/${id}`;
export const isPage = (key) => PAGE_KEY.test(key);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const texts = (v, max) => v === undefined || (Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string"));

/** The pages of ui.nav by id, the first of each id, as the dashboard shows them. Throws when project.yaml can't be read. */
function navOf(ws, slug) {
  const text = fs.readFileSync(path.join(ws, "content", "projects", slug, "project.yaml"), "utf8");
  if (!/\brenew\b/.test(text)) return new Map();
  const nav = parse(text, { maxAliasCount: 0 })?.ui?.nav;
  const pages = new Map();
  for (const n of Array.isArray(nav) ? nav : []) if (isObj(n) && !pages.has(n.id)) pages.set(n.id, n);
  return pages;
}

const gone = (error) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing-member" : "unreadable");
/** The bytes of one file of the workspace, or the problem code. No component of its path may be a link. */
function readMember(ws, rel) {
  if (typeof rel !== "string" || rel.split("/").some((p) => !p || p === "." || p === "..") || /[\\:\0]/.test(rel)) return { problem: "bad-path" };
  let at = ws, st;
  for (const part of rel.split("/")) {
    at = path.join(at, part);
    try { st = fs.lstatSync(at); } catch (error) { return { problem: gone(error) }; }
    if (st.isSymbolicLink()) return { problem: "linked-member" };
  }
  if (!st.isFile() || st.nlink !== 1) return { problem: "linked-member" };
  if (st.size > LIMITS.memberBytes) return { problem: "member-too-large" };
  try { return { buf: fs.readFileSync(at) }; } catch (error) { return { problem: gone(error) }; }
}

/** What a page's entry would start now, as a group; null: the page has no such entry any more. */
export function capturePage(ws, key) {
  const [, project, id] = PAGE_KEY.exec(key) ?? [];
  const slug = project && projectFolders(ws).byKey.get(project);
  if (!slug) return null;
  let page;
  try { page = navOf(ws, slug).get(id); } catch (error) { return groupFromMembers("view", key, [], error.syscall ? "unreadable" : "bad-entry"); }
  if (page?.renew === undefined) return null;
  const { run, args = [], files = [] } = isObj(page.renew) ? page.renew : {};
  if (typeof run !== "string" || typeof page.path !== "string" || !texts(args, 20) || !texts(files, 20)) return groupFromMembers("view", key, [], "bad-entry");
  const start = { script: run, arguments: args, files, writes: `content/projects/${slug}/${page.path}` };
  const members = [{ path: START, buf: Buffer.from(`${JSON.stringify(start, null, 2)}\n`) }];
  for (const rel of [run, ...files]) {
    const { buf, problem } = readMember(ws, rel);
    if (problem) return groupFromMembers("view", key, members, problem);
    members.push({ path: rel, buf });
  }
  return groupFromMembers("view", key, members);
}

/** The keys of all pages that name a script. A project.yaml that can't be read has none to list. */
export function scanPages(ws) {
  const keys = [];
  for (const [project, slug] of projectFolders(ws).byKey) {
    try {
      for (const [id, page] of navOf(ws, slug)) if (page.renew !== undefined && isPage(pageKey(project, id))) keys.push(pageKey(project, id));
    } catch { /* the project's page says so */ }
  }
  return keys;
}
