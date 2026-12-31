// Where the modules lie: the same folders that job discovery loads (services/jobs/src/discover.ts). It reads
// dodd.config.yaml with the yaml package, as discovery does. The launchers load this file before an install,
// when the package is not there: then a small reader knows the usual ways to write the list, and says so
// when it meets another one.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/** The yaml package's reader, or null before an install. */
export function yamlReader() {
  try {
    const { parse } = createRequire(import.meta.url)("yaml");
    return (text) => parse(text, { logLevel: "error" });
  } catch {
    return null;
  }
}

/** One entry of a list: quoted or plain. null: a form this reader does not know. */
function entryOf(raw) {
  const text = raw.trim();
  const double = /^"((?:[^"\\]|\\["\\/])*)"\s*(?:#.*)?$/.exec(text);
  if (double) return double[1].replace(/\\(.)/g, "$1");
  const single = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(text);
  if (single) return single[1].replace(/''/g, "'");
  const plain = /^([^\s"'[\]{},&*!|>%@`#?~-][^#]*?)(?:\s+#.*)?$/.exec(text)?.[1];
  return plain && !/:(?:\s|$)/.test(plain) ? plain.trim() : null;
}

/** `moduleRoots` without the package: a list on one line or below the key, indented or not. null: another form. */
export function rootsIn(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  // UTF-16, a list or a lone word holds no settings: what it was meant to say is not known.
  const filled = lines.filter((line) => !/^\s*(?:#.*|---|\.\.\.)?\s*$/.test(line));
  if (filled.length && !filled.some((line) => /^(?:["']?[\w-]+["']?\s*:(?:\s|$)|\{)/.test(line))) return null;
  const at = lines.findIndex((line) => /^(["']?)moduleRoots\1\s*:(?=\s|$)/.test(line));
  if (at < 0) return lines.some((line) => /^[^#]*\bmoduleRoots\b/.test(line)) ? null : [];
  const rest = lines[at].slice(lines[at].indexOf(":") + 1).trim();
  let entries = [];
  if (rest.startsWith("[")) {
    // '' inside single quotes reads as two strings here: a second way to read it would double the work with every pair.
    const flow = /^\[((?:"(?:[^"\\]|\\.)*"|'[^']*'|[^"'[\]{}#])*)\]\s*(?:#[^\n]*)?(?:\n|$)/.exec([rest, ...lines.slice(at + 1)].join("\n"));
    if (!flow) return null;
    entries = (flow[1].match(/(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,"'])+/g) ?? []).filter((part) => part.trim()).map(entryOf);
  } else if (!rest || rest.startsWith("#")) {
    let indent = null;
    for (const line of lines.slice(at + 1)) {
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const item = /^( *)-\s+(.*)$/.exec(line);
      if (!item && /^\S/.test(line)) break; // the next key
      indent ??= item?.[1];
      if (!item || item[1] !== indent) return null;
      entries.push(entryOf(item[2]));
    }
  } else if (!/^(?:null|~)\s*(?:#.*)?$/.test(rest)) return null;
  return entries.includes(null) ? null : entries;
}

/**
 * The module roots discovery uses: the core's own `modules/` and the workspace's `moduleRoots`.
 * `unsure`: why some could be missing from it, in words.
 */
export function moduleSources(workspaceRoot, coreRoot, { reader = yamlReader() } = {}) {
  const roots = coreRoot ? [path.join(coreRoot, "modules")] : [];
  const file = path.join(workspaceRoot, "dodd.config.yaml");
  const unsure = [];
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") unsure.push(`${file} can't be read (${e.code ?? "error"})`);
  }
  let listed = [];
  try {
    const read = reader ? reader(text) ?? {} : null;
    listed = !reader ? rootsIn(text) : typeof read === "object" && !Array.isArray(read) ? read.moduleRoots ?? [] : null;
  } catch {
    listed = null;
  }
  if (!Array.isArray(listed) || listed.some((r) => typeof r !== "string")) unsure.push(`moduleRoots in ${file} can't be understood${reader ? "" : " before the packages are installed"}`);
  // Discovery takes a path as it stands, pack-commands.mjs without spaces around it: both places count.
  else for (const r of listed) if (r.trim()) roots.push(path.resolve(workspaceRoot, r), path.resolve(workspaceRoot, r.trim()));
  return { roots: [...new Set(roots)].filter((r) => fs.existsSync(r)), unsure };
}
