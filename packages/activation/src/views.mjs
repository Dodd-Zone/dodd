// Project app groups (gh-contract 4.4): `view:<KEY>/app` is the whole folder
// content/projects/<slug>/app/ of the project whose manifest names <KEY>. It is approved,
// served and returned to Review as one unit, and an app runs only from its approved
// objects. Plain ESM with no dependency: the manifest key is
// read with a strict line match, and a manifest it cannot read this way has no app.
import fs from "node:fs";
import path from "node:path";
import { readActivation, readObject, sha256 } from "./store.mjs";
import { effectiveDigest, revisionDamage } from "./groups.mjs";

const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
const VIEW_KEY = /^view:([A-Z][A-Z0-9]{1,9})\/app$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const KEY_LINE = /^key:[ \t]*(["']?)([A-Z][A-Z0-9]{1,9})\1[ \t]*(?:#.*)?$/m;

/** Nothing is there; any other error means that something may be. */
const absent = (err) => err?.code === "ENOENT" || err?.code === "ENOTDIR";

export const viewKey = (project) => `view:${project}/app`;
export const viewProject = (key) => VIEW_KEY.exec(key)?.[1] ?? null;

/**
 * The project folders that declare a key, read without following links:
 * { byKey: Map<KEY, slug>, held: [{ key, name, reason }], unread: [path] }. Two folders with one key hold both.
 * `unread`: what is there and can't be read, so an app may be there that nothing here names.
 */
export function projectFolders(ws) {
  const base = path.join(ws, "content", "projects");
  const seen = new Map();
  const held = [];
  const unread = [];
  const gap = (err, at) => { if (!absent(err)) unread.push(at); };
  let list = [];
  try {
    if (fs.lstatSync(base).isSymbolicLink()) return { byKey: new Map(), held: [{ key: "view:*", name: "*", reason: "outside-root" }], unread };
    list = fs.readdirSync(base, { withFileTypes: true });
  } catch (err) {
    gap(err, base);
    return { byKey: new Map(), held, unread };
  }
  for (const d of list) {
    if (!SLUG.test(d.name) || !d.isDirectory() || d.isSymbolicLink()) continue;
    const manifest = path.join(base, d.name, "project.yaml");
    let text;
    try {
      const st = fs.lstatSync(manifest);
      if (!st.isFile() || st.size > 256 * 1024) continue;
      text = fs.readFileSync(manifest, "utf8");
    } catch (err) {
      gap(err, manifest);
      continue;
    }
    const key = KEY_LINE.exec(text)?.[2];
    if (!key || !PROJECT_KEY.test(key)) continue;
    seen.set(key, [...(seen.get(key) ?? []), d.name]);
  }
  const byKey = new Map();
  for (const [key, slugs] of seen) {
    if (slugs.length === 1) byKey.set(key, slugs[0]);
    else held.push({ key: viewKey(key), name: key, reason: "duplicate-key" });
  }
  return { byKey, held, unread };
}

/** The app folder a view key names (it may not exist), of a page's script the project's folder, or null when no single project has the key. */
export function viewFolder(ws, key) {
  const page = /^view:([A-Z0-9]+)\/page\//.exec(key)?.[1], project = page ?? viewProject(key);
  const slug = project && projectFolders(ws).byKey.get(project);
  return slug ? path.join(ws, "content", "projects", slug, ...(page ? [] : ["app"])) : null;
}

/**
 * The app folders in the workspace: { groups: [{ key, project, dir }], held, unread }. A folder that
 * is itself a link is held as `outside-root`: it is never a group.
 */
export function scanViews(ws) {
  const { byKey, held, unread } = projectFolders(ws);
  const groups = [];
  for (const [project, slug] of [...byKey].sort()) {
    const dir = path.join(ws, "content", "projects", slug, "app");
    let st;
    try { st = fs.lstatSync(dir); } catch (err) { if (!absent(err)) unread.push(dir); continue; }
    if (st.isSymbolicLink()) held.push({ key: viewKey(project), name: project, reason: "outside-root" });
    else if (st.isDirectory()) groups.push({ key: viewKey(project), project, dir });
  }
  return { groups, held, unread };
}

/**
 * The approved revision of a project's app, read from the store only:
 *   { status: "none" | "corrupt" | "unapproved" | "damaged" | "ok", digest?, bytes?, members?, read? }
 * `read(path)` returns the approved bytes of one member, checked against its hash, or null.
 * The working folder is never served: a change waits in Review while this stays in effect.
 */
export function approvedView(ws, project) {
  const key = viewKey(project);
  const state = readActivation(ws);
  if (state.status !== "ok") return { status: state.status };
  const entry = state.state.groups[key];
  const digest = effectiveDigest(entry);
  if (!entry || entry.kind !== "view" || !digest) return { status: "unapproved" };
  if (revisionDamage(ws, key, "view", entry)) return { status: "damaged" };
  const members = entry.members.map(({ path: p, sha256: h, bytes }) => ({ path: p, sha256: h, bytes }));
  const read = (p) => {
    const m = members.find((x) => x.path === p);
    const buf = m && readObject(ws, m.sha256);
    return buf && sha256(buf) === m.sha256 ? buf : null;
  };
  return { status: "ok", digest, bytes: entry.bytes, members, read };
}
