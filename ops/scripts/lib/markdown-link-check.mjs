// Broken relative links between the Markdown files of content/: a link to a file that isn't there, to one that
// differs only in upper and lower case (Windows opens it, Linux doesn't), or to a heading that isn't there.
// Knowledge > Health and doctor both count with this. Not checked: web and absolute links, links in code or
// comments, _template, node_modules and dot folders, and report files under ops-runs/ that the content rules leave
// out.
// It only reads. A `cache` map kept by the caller spares parsing a file again until its date or size changes.
// The dashboard uses the Async form, which lets other requests through between short pieces of the work.
import fs from "node:fs";
import path from "node:path";
import { markdownTargets, relativeMarkdownTarget } from "../../../packages/core-lib/src/content-links.mjs";
import { classifyPath, readContentModel } from "../../../packages/core-lib/src/content-model.mjs";

/** `text` without its backtick code spans (one paragraph at most), in one pass over its backtick runs. */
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
    out += text.slice(last, runs[i].index);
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
    out += text.slice(from, open);
    from = close + 3;
  }
  return out + text.slice(from);
}

/** The lines outside fenced and indented code blocks. */
function proseLines(body) {
  const out = [];
  let fence = null, inList = false, blank = true, indented = false;
  for (const line of body.split(/\r?\n/)) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !line.slice(mark[0].length).trim()) fence = null;
      continue;
    }
    // Backticks later on the line make it a code span, not a fence.
    if (mark && !(mark[1][0] === "`" && line.includes("`", mark[0].length))) { fence = mark[1]; out.push(""); continue; }
    const empty = !line.trim(), deep = /^(?: {4}|\t)/.test(line);
    if (deep && !inList && (blank || indented)) { indented = true; continue; }
    if (!empty) indented = false;
    if (/^ {0,3}(?:[-*+]|\d+[.)])\s/.test(line)) inList = true;
    else if (!empty && blank && !/^\s/.test(line)) inList = false;
    blank = empty;
    out.push(line);
  }
  return out;
}

/** A heading's anchor, as GitHub and most Markdown tools make it. */
const slug = (heading) => heading.replace(/\]\([^)]*\)/g, "").replace(/<[^<>]*>/g, "").trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replace(/ /g, "-");

function parse(text) {
  const front = /^﻿?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const lines = proseLines(front ? text.slice(front[0].length) : text);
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
  lines.forEach((line, i) => {
    const atx = /^ {0,3}#{1,6}[ \t]+(.*)$/.exec(line);
    if (atx) heading(atx[1]);
    else if (/^(?:=+|-{2,})$/.test(line.trim()) && lines[i - 1]?.trim() && !/^\s*(?:[-*+>#|]|\d+[.)])/.test(lines[i - 1])) heading(lines[i - 1]);
    for (const id of line.matchAll(/<[a-z][^<>]{0,200}?\s(?:id|name)="([^"<>]{1,200})"/gi)) anchors.add(id[1].toLowerCase());
  });
  const prose = withoutComments(withoutCodeSpans(lines.join("\n")))
    // A footnote, or "[x]: some words", is not a link definition: keep only what follows its label.
    .replace(/^( {0,3}\[[^\]\n]+\]:)([^\n]*)$/gm, (all, label, rest) =>
      !label.trimStart().startsWith("[^") && /^[ \t]*(?:<[^<>]*>|\S+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/.test(rest) ? all : rest.trimStart());
  return { title, anchors, targets: [...new Set(markdownTargets(prose))] };
}

/** The check in steps: it yields after each folder, file and link, and returns the result. */
function* check(ws, cache) {
  const root = path.resolve(ws, "content");
  const modelFile = path.join(ws, "content.yaml");
  const { model } = readContentModel(modelFile, fs.existsSync(modelFile));
  const listings = new Map();
  const listing = (dir) => {
    if (!listings.has(dir)) {
      try { listings.set(dir, new Set(fs.readdirSync(dir))); } catch { listings.set(dir, null); }
    }
    return listings.get(dir);
  };
  /** There under exactly this spelling. */
  const isThere = (abs) => {
    const parent = path.dirname(abs);
    if (parent === abs) return true;
    const names = listing(parent);
    return names ? names.has(path.basename(abs)) && isThere(parent) : fs.existsSync(abs);
  };
  const read = (abs) => {
    const stat = fs.statSync(abs), stamp = `${stat.mtimeMs}:${stat.size}`;
    let hit = cache.get(abs);
    if (hit?.stamp !== stamp) cache.set(abs, hit = { stamp, parsed: parse(fs.readFileSync(abs, "utf8")) });
    return hit.parsed;
  };
  const files = [];
  const walk = function* (dir, rel) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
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
    let doc;
    try { doc = read(abs); } catch { continue; } // gone or locked since the walk
    for (const target of doc.targets) {
      yield;
      const here = target.startsWith("#");
      const link = here ? { tail: target } : relativeMarkdownTarget(target, file);
      if (!link) continue;
      let to = here ? abs : path.resolve(root, link.resolved);
      const found = (kind, anchor = null, targetTitle = null) => broken.push({ file, title: doc.title ?? path.posix.basename(file), target, kind, anchor, targetTitle });
      if (!here && !isThere(to)) { found(fs.existsSync(to) ? "case" : "missing"); continue; }
      let anchor = link.tail.includes("#") ? link.tail.slice(link.tail.indexOf("#") + 1) : "";
      try { anchor = decodeURIComponent(anchor); } catch { /* as written */ }
      if (!anchor || /^L\d+/.test(anchor)) continue;
      try {
        if (fs.statSync(to).isDirectory()) to = path.join(to, "README.md");
        if (!to.toLowerCase().endsWith(".md")) continue;
        const other = read(to);
        if (!other.anchors.has(anchor.toLowerCase())) found("heading", anchor, other.title);
      } catch {
        found("heading", anchor); // a folder with no README has no heading
      }
    }
    yield;
  }
  return { broken, files: files.length };
}

/** { broken: [{ file, title, target, kind: "missing" | "case" | "heading", anchor, targetTitle }], files } */
export function brokenMarkdownLinks(ws, { cache = new Map() } = {}) {
  const steps = check(ws, cache);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** How long one piece of the Async form runs before it gives the turn back. */
const SLICE_MS = 20;
const running = new Map();

async function inSlices(steps, sliceMs) {
  let from = performance.now();
  for (let step = steps.next(); ; step = steps.next()) {
    if (step.done) return step.value;
    if (performance.now() - from >= sliceMs) {
      await new Promise((resolve) => setImmediate(resolve));
      from = performance.now();
    }
  }
}

/** The same result without holding the process; calls made while one is running share it. */
export function brokenMarkdownLinksAsync(ws, { cache = new Map(), sliceMs = SLICE_MS } = {}) {
  const key = path.resolve(ws);
  let run = running.get(key);
  if (!run) running.set(key, run = inSlices(check(ws, cache), sliceMs).finally(() => running.delete(key)));
  return run;
}
