// Broken relative links between the Markdown files of content/: a link to a file that isn't there, to one that
// differs only in upper and lower case (Windows opens it, Linux doesn't), or to a heading that isn't there.
// Knowledge > Health and doctor both count with this. Not checked: web and absolute links, links in code or
// comments, _template, node_modules and dot folders, report files under ops-runs/ that the content rules leave
// out, and anything that leads out of the workspace: no file call follows such an address, so nothing outside is
// touched and no other computer is asked.
// It only reads. A `cache` map kept by the caller spares parsing a file again until its dates, size, rights or number change, and
// `readText` opening one whose text the caller has. `turn` is awaited between two pieces of the Async form.
// The dashboard uses the Async form, which lets other requests through between short pieces of the work.
import fs from "node:fs";
import path from "node:path";
import { markdownTargets, onlyTitleAt, relativeMarkdownTarget } from "../../../packages/core-lib/src/content-links.mjs";
import { classifyPath, readContentModel } from "../../../packages/core-lib/src/content-model.mjs";

/** A larger file is named as not checked. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

// Stands where code or a comment was until the definitions are read: "[x]: `a`" must not take the next line as
// its address.
const GONE = "\0";

/** `text` with its backtick code spans (one paragraph at most) gone, in one pass over its backtick runs. */
function withoutCodeSpans(text) {
  const runs = [...text.matchAll(/`+|\n[ \t]*\n/g)];
  const next = [], seen = new Map();
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i][0];
    if (run[0] !== "`") { seen.clear(); continue; }
    next[i] = seen.get(run.length);
    seen.set(run.length, i);
  }
  let out = "", last = 0;
  for (let i = 0; i < runs.length; i++) {
    const close = next[i];
    if (close === undefined) continue;
    out += text.slice(last, runs[i].index) + GONE;
    last = runs[close].index + runs[close][0].length;
    i = close;
  }
  return out + text.slice(last);
}

function withoutComments(text) {
  let out = "", from = 0;
  for (let open = text.indexOf("<!--"); open !== -1; open = text.indexOf("<!--", from)) {
    const close = text.indexOf("-->", open + 4);
    if (close === -1) break;
    out += text.slice(from, open) + GONE;
    from = close + 3;
  }
  return out + text.slice(from);
}

/** The lines outside fenced and indented code blocks. */
function proseLines(body) {
  const out = [];
  let fence = null, inList = false, blank = true, indented = false;
  for (const line of body.split(/\r?\n/)) {
    // A block can open on a list line ("- ```"); it can't close on one.
    const mark = (fence ? /^\s*(`{3,}|~{3,})/ : /^\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(`{3,}|~{3,})/).exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !line.slice(mark[0].length).trim()) fence = null;
      continue;
    }
    if (/^ {0,3}(?:[-*+]|\d+[.)])\s/.test(line)) inList = true;
    // Backticks later on the line make it a code span, not a fence.
    if (mark && !(mark[1][0] === "`" && line.includes("`", mark[0].length))) { fence = mark[1]; out.push(""); continue; }
    const empty = !line.trim(), deep = /^(?: {4}|\t)/.test(line);
    if (deep && !inList && (blank || indented)) { indented = true; continue; }
    if (!empty) indented = false;
    if (!empty && blank && !/^\s/.test(line) && !/^(?:[-*+]|\d+[.)])\s/.test(line)) inList = false;
    blank = empty;
    out.push(line);
  }
  return out;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"' };
const decodeEntities = (text) => text.replace(/&(amp|lt|gt|quot);/g, (_, name) => ENTITIES[name]);

/** `text` without the "](…)" of its links, in one pass. */
function withoutAddresses(text) {
  let out = "", from = 0;
  for (let at = text.indexOf("]("); at !== -1; at = text.indexOf("](", from)) {
    let depth = 1, i = at + 2;
    for (; i < text.length && depth; i++) depth += text[i] === "(" ? 1 : text[i] === ")" ? -1 : 0;
    if (depth) break;
    out += text.slice(from, at);
    from = i;
  }
  return out + text.slice(from);
}

/** A heading's anchor, as GitHub and most Markdown tools make it. */
const slug = (heading) => decodeEntities(withoutAddresses(heading).split(/<[^<>]*>/).join("")).trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replace(/ /g, "-");

/** How many lines or links are read between two pauses. */
const STEP = 500;

/** { title, anchors, targets } of one file's text, in steps. */
function* parse(source) {
  const text = source.replace(/^\uFEFF/, "");
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const lines = proseLines(front ? text.slice(front[0].length) : text);
  yield;
  const anchors = new Set(), used = new Map();
  let title = /^title:[ \t]*(.+)$/m.exec(front?.[1] ?? "")?.[1].trim().replace(/^(["'])(.*)\1$/, "$2") || null;
  const heading = (raw) => {
    let name = raw.trim();
    let end = name.length;
    while (end && name[end - 1] === "#") end--;
    if (end < name.length && (!end || name[end - 1] === " ")) name = name.slice(0, end).trim();
    title ??= name;
    const base = slug(name), n = used.get(base) ?? 0;
    used.set(base, n + 1);
    anchors.add(n ? `${base}-${n}` : base);
  };
  for (let i = 0; i < lines.length; i++) {
    if (i % STEP === STEP - 1) yield;
    const line = lines[i];
    const atx = /^ {0,3}#{1,6}[ \t]([\s\S]*)$/.exec(line);
    if (atx) heading(atx[1]);
    else if (/^(?:=+|-{2,})$/.test(line.trim()) && lines[i - 1]?.trim() && !/^\s*(?:[-*+>#|]|\d+[.)])/.test(lines[i - 1])) heading(lines[i - 1]);
    for (const id of line.matchAll(/<[a-z][^<>]{0,200}?\s(?:id|name)="([^"<>]{1,200})"/gi)) anchors.add(id[1].toLowerCase());
  }
  yield;
  const bare = withoutComments(withoutCodeSpans(lines.join("\n")));
  yield;
  const prose = bare
    // "\[x](y)" and "[x\](y)" are words, not links.
    .replace(/(?<!\\)((?:\\\\)*)\\\[([^[\]\n]*)\]\(/g, "$1$2 (")
    .replace(/(?<!\\)((?:\\\\)*)\\\]\(/g, "$1 (")
    // A footnote, or "[x]: some words", is not a link definition: keep only what follows its label. The address may
    // stand on the next line.
    .replace(/^( {0,3}\[[^\]\n]+\]:)([ \t]*(?:\n[ \t]*)?)(<[^<>\n]*>(?=\s|$)|(?!!?\[|`|\0)\S+)?/gm, (all, label, gap, address, at, whole) =>
      !label.trimStart().startsWith("[^") && address && onlyTitleAt(whole, at + all.length) ? all : all.slice(label.length).trimStart())
    .replaceAll(GONE, "");
  yield;
  const targets = new Set();
  let n = 0;
  for (const target of markdownTargets(prose)) {
    targets.add(target);
    if (++n % STEP === 0) yield;
  }
  return { title, anchors, targets: [...targets] };
}

const realPath = (abs) => {
  try { return fs.realpathSync.native(abs); } catch { return abs; }
};
const isWithin = (dir, abs) => {
  const rel = path.relative(dir, abs);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** Finds a path by the names in the folders from the workspace's root down, never by asking for the path itself:
 *  { state: "there" | "case" | "missing" | "outside", path } or { state: "unknown", name } for what can't be read,
 *  named from content/. A link or junction is followed only when what it says stays inside (reading a link asks
 *  nobody else). */
function finder(ws) {
  // content/ may itself be a link: what it leads to is the workspace's content.
  const content = [path.resolve(ws, "content"), realPath(path.resolve(ws, "content"))];
  const roots = [...new Set([path.resolve(ws), realPath(path.resolve(ws)), content[1]])];
  const unknown = (abs, base) => {
    const root = content.find((dir) => isWithin(dir, abs));
    const name = root ? path.relative(root, abs) : path.join("..", path.relative(base, abs));
    return { state: "unknown", name: name.split(path.sep).join("/") };
  };
  const listings = new Map();
  /** { names: Map name → is a link, loose: Map folded name → name }, or null when the folder can't be read. */
  const listing = (dir) => {
    let hit = listings.get(dir);
    if (hit === undefined) {
      try {
        const names = new Map(fs.readdirSync(dir, { withFileTypes: true }).map((e) => [e.name, e.isSymbolicLink()]));
        hit = { names, loose: null };
      } catch (e) {
        hit = e.code === "ENOENT" || e.code === "ENOTDIR" ? { names: new Map(), loose: null } : null;
      }
      listings.set(dir, hit);
    }
    return hit;
  };
  const fold = (name) => name.normalize("NFC").toLowerCase();
  const find = (abs, hops = 0) => {
    const base = roots.find((root) => isWithin(root, abs));
    if (base === undefined || hops > 8) return { state: "outside" };
    let at = base, exact = true;
    for (const part of path.relative(base, abs).split(path.sep).filter(Boolean)) {
      const dir = listing(at);
      if (!dir) return unknown(at, base);
      let name = part;
      if (!dir.names.has(part)) {
        dir.loose ??= new Map([...dir.names.keys()].map((n) => [fold(n), n]));
        name = dir.loose.get(fold(part));
        if (name === undefined) return { state: "missing" };
        exact = false;
      }
      const next = path.join(at, name);
      if (!dir.names.get(name)) { at = next; continue; }
      let to;
      try { to = path.resolve(at, fs.readlinkSync(next)); } catch { return unknown(next, base); }
      const end = find(to, hops + 1);
      if (end.path === undefined) return end;
      at = end.path;
    }
    return { state: exact ? "there" : "case", path: at };
  };
  /** A folder the caller has just listed. */
  const listed = (dir, entries) => listings.set(dir, { names: new Map(entries.map((e) => [e.name, e.isSymbolicLink()])), loose: null });
  return { find, listed };
}

const textOf = (abs) => fs.readFileSync(abs, "utf8");

/** The check in steps: it yields after each folder, file and link and inside a long file, and returns the result. */
function* check(ws, cache, readText) {
  const root = path.resolve(ws, "content");
  const modelFile = path.join(ws, "content.yaml");
  const { model } = readContentModel(modelFile, fs.existsSync(modelFile));
  const { find, listed } = finder(ws);
  const unread = new Map();
  const skipped = (abs, why) => unread.set(path.relative(root, abs).split(path.sep).join("/"), why);
  /** The parsed file, or null when it was left out and named in `unread`. */
  const read = function* (abs) {
    try {
      const stat = fs.statSync(abs, { bigint: true }), stamp = [stat.mtimeNs, stat.ctimeNs, stat.size, stat.ino, stat.dev].join(" ");
      if (stat.size > MAX_FILE_BYTES) { skipped(abs, "too-large"); return null; }
      let hit = cache.get(abs);
      if (hit?.stamp !== stamp) cache.set(abs, hit = { stamp, parsed: yield* parse(readText(abs)) });
      return hit.parsed;
    } catch (e) {
      if (e.code !== "ENOENT") skipped(abs, "unreadable"); // else gone since the walk
      return null;
    }
  };
  const files = [];
  const walk = function* (dir, rel) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
      listed(dir, entries);
    } catch (e) {
      if (!rel) throw e;
      if (e.code !== "ENOENT") unread.set(rel, "unreadable");
      return;
    }
    for (const entry of entries) {
      // node_modules: a tool kept with a mission brings its packages' own pages. evidence/: copies of outside
      // material, which nobody should edit.
      if (entry.name.startsWith(".") || entry.name === "_template" || entry.name === "node_modules" || (entry.name === "evidence" && entry.isDirectory())) continue;
      const at = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) yield* walk(path.join(dir, entry.name), at);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md") && !(at.startsWith("ops-runs/") && !classifyPath(at, model))) files.push(at);
    }
    yield;
  };
  yield* walk(root, "");

  const broken = [];
  for (const file of files.sort()) {
    const abs = path.join(root, file);
    const doc = yield* read(abs);
    if (!doc) continue;
    for (const target of doc.targets) {
      yield;
      const here = target.startsWith("#");
      const link = here ? { tail: target } : relativeMarkdownTarget(decodeEntities(target), file);
      if (!link) continue;
      const found = (kind, anchor = null, targetTitle = null) => broken.push({ file, title: doc.title ?? path.posix.basename(file), target, kind, anchor, targetTitle });
      // As text first: what resolves to a place outside the workspace is never looked at.
      let to = abs;
      if (!here) {
        const end = find(path.resolve(root, link.resolved));
        // A link into a folder that can't be read was not checked: the folder is named.
        if (end.state === "unknown") unread.set(end.name, "unreadable");
        if (end.state === "missing" || end.state === "case") found(end.state);
        if (end.state !== "there") continue;
        to = end.path;
      }
      let anchor = link.tail.includes("#") ? link.tail.slice(link.tail.indexOf("#") + 1) : "";
      try { anchor = decodeURIComponent(anchor); } catch { /* as written */ }
      // "#top" is the top of every page; "#L3" a line.
      if (!anchor || anchor.toLowerCase() === "top" || /^L\d+/.test(anchor)) continue;
      try {
        if (fs.statSync(to).isDirectory()) {
          const readme = find(path.join(to, "README.md"));
          if (readme.state === "unknown") unread.set(readme.name, "unreadable");
          if (readme.state === "missing") found("heading", anchor); // a folder with no README has no heading
          if (readme.path === undefined) continue;
          to = readme.path;
        }
      } catch {
        continue;
      }
      if (!to.toLowerCase().endsWith(".md")) continue;
      const other = yield* read(to);
      if (other && !other.anchors.has(anchor.toLowerCase())) found("heading", anchor, other.title);
    }
    yield;
  }
  return { broken, files: files.length, unread: [...unread].map(([file, why]) => ({ file, why })) };
}

/** { broken: [{ file, title, target, kind: "missing" | "case" | "heading", anchor, targetTitle }], files,
 *    unread: [{ file, why: "unreadable" | "too-large" }] } */
export function brokenMarkdownLinks(ws, { cache = new Map() } = {}) {
  const steps = check(ws, cache, textOf);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** How long one piece of the Async form runs before it gives the turn back. */
const SLICE_MS = 20;
const running = new Map();

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

async function inSlices(steps, sliceMs, turn) {
  let from = performance.now();
  for (let step = steps.next(); ; step = steps.next()) {
    if (step.done) return step.value;
    if (performance.now() - from >= sliceMs) {
      await turn();
      from = performance.now();
    }
  }
}

/** The same result without holding the process; calls made while one is running share it, with the `turn` of the first. The dashboard's
 *  startup code, whose `turn` waits for the pages, therefore needs a copy of this module of its own: its bundle has one. */
export function brokenMarkdownLinksAsync(ws, { cache = new Map(), sliceMs = SLICE_MS, readText = textOf, turn = nextTurn } = {}) {
  const key = path.resolve(ws);
  let run = running.get(key);
  if (!run) running.set(key, run = inSlices(check(ws, cache, readText), sliceMs, turn).finally(() => running.delete(key)));
  return run;
}
