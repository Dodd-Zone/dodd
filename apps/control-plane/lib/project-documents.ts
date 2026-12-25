import "server-only";

// Project-supplied markup as documents (gh-contract 4.2, 4.3, 4.4, 4.9). Project markup and
// code never run in the dashboard's origin: each report or app is its own document, served
// by /api/projects/<KEY>/documents/<tab> with a header policy that includes `sandbox`, so it
// has an opaque origin even when opened directly in a tab. The host builds the document: its
// own head, the View Kit, then the file's markup. Only the kit's script (and, for an app, the
// approved scripts view.yaml lists) match a hash; anything the file carries does not run.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ManifestRecord } from "@dodd/core-lib/project-identity";
import { approvedApp } from "@dodd/project-context/project-views";
import { projectPath, readProjectFile, ProjectFileError } from "@dodd/project-context/project-files";
import { kitAssets } from "@dodd/view-kit";
import { onlyShown } from "@/lib/frame-links";
import { pausedLine } from "@/lib/review-paused";

export const REPORT_MAX_BYTES = 1024 * 1024;
export const KIT_CSS_MAX_BYTES = 64 * 1024;
/** Tab ids a project file can never take. */
export const RESERVED_TABS = new Set(["overview", "tasks", "missions", "roadmaps", "context", "settings", "configuration", "access", "app"]);
/** The ones a project could take until 0.65: its page keeps its place under another id. */
const TAKEN_LATER = new Set(["missions", "roadmaps", "context", "configuration"]);
const TAB_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface Mount {
  id: string;
  label: string;
  /** Project-relative path. */
  path: string;
  state: "ok" | "unavailable";
  reason?: string;
  /** There is no such file; else it is there and can't be shown. */
  missing?: boolean;
  /** It is there, and over the limit: it may be saved smaller. */
  large?: boolean;
  provenance?: { sha256: string; bytes: number; modifiedAt: string };
  /** The id it had in project.yaml or by its file name, where that is now the name of one of Dodd's own tabs. */
  was?: string;
}

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const provenanceOf = ({ bytes, modifiedAt }: { bytes: Buffer; modifiedAt: string }) => ({ sha256: sha256(bytes), bytes: bytes.length, modifiedAt });
const reasonOf = (error: unknown) => {
  const code = error instanceof ProjectFileError ? error.code : "unreadable";
  return ({ missing: "The file does not exist.", linked: "The path runs through a link; links are not followed.", outside: "The path leaves the project folder.",
    "too-large": "The file is over 1 MB.", invalid: "The path is not a plain file inside the project folder." } as Record<string, string>)[code] ?? "The file cannot be read.";
};

/** One mount, resolved with the project-folder rule; a refused path never falls through to another file. */
function mount(dir: string, id: string, label: string, relative: string): Mount {
  try {
    if (!relative.endsWith(".html")) throw new ProjectFileError("invalid");
    return { id, label, path: relative, state: "ok", provenance: provenanceOf(readProjectFile(dir, relative, REPORT_MAX_BYTES)) };
  } catch (error) {
    return { id, label, path: relative, state: "unavailable", reason: reasonOf(error), missing: error instanceof ProjectFileError && error.code === "missing", large: error instanceof ProjectFileError && error.code === "too-large" };
  }
}

/**
 * The report tabs of a project, in order: `ui.nav[]` as written, then every other `*.html`
 * in the project folder or its `views/` folder by name. Reserved ids are not mounted and are
 * listed in `refused`, except those that were free until 0.65.
 */
export function projectMounts(workspaceRoot: string, record: ManifestRecord): { mounts: Mount[]; refused: { id: string; path: string; reason: string }[] } {
  const dir = path.join(workspaceRoot, record.directory);
  const mounts: Mount[] = [], refused: { id: string; path: string; reason: string }[] = [];
  const taken = new Set<string>(), used = new Set<string>();
  const written = new Set((record.manifest.ui?.nav ?? []).map((nav) => nav.id));
  for (const nav of record.manifest.ui?.nav ?? []) {
    if (TAKEN_LATER.has(nav.id) && !taken.has(nav.id)) {
      let id = `${nav.id}-page`;
      for (let n = 2; written.has(id); n++) id = `${nav.id}-page-${n}`;
      taken.add(nav.id).add(id); used.add(nav.path);
      mounts.push({ ...mount(dir, id, nav.label, nav.path), was: nav.id });
      continue;
    }
    if (RESERVED_TABS.has(nav.id) || !TAB_ID.test(nav.id) || taken.has(nav.id)) { refused.push({ id: nav.id, path: nav.path, reason: RESERVED_TABS.has(nav.id) ? "reserved tab id" : "duplicate or invalid tab id" }); continue; }
    taken.add(nav.id); used.add(nav.path);
    mounts.push(mount(dir, nav.id, nav.label, nav.path));
  }
  for (const folder of ["", "views"]) {
    let names: string[] = [];
    try {
      const base = folder ? projectPath(dir, folder) : dir;
      names = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.name.endsWith(".html") && !d.isDirectory()).map((d) => d.name).sort();
    } catch { continue; }
    for (const name of names) {
      const relative = folder ? `${folder}/${name}` : name;
      if (used.has(relative)) continue;
      const base = `${folder ? `${folder}-` : ""}${name.slice(0, -5)}`.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 60) || "page";
      let id = base;
      for (let n = 2; RESERVED_TABS.has(id) || taken.has(id); n++) id = `${base}-${n}`;
      const was = TAKEN_LATER.has(base) && !taken.has(base) ? base : undefined;
      taken.add(base).add(id);
      mounts.push({ ...mount(dir, id, name, relative), ...(was ? { was } : {}) });
    }
  }
  return { mounts, refused };
}

/** The workspace kit override, content/_kit/dodd-kit.css: CSS only, at most 64 KiB, and it may load nothing. */
export function kitOverride(workspaceRoot: string): { css: string; notice?: string } {
  let bytes: Buffer;
  try { bytes = readProjectFile(path.join(workspaceRoot, "content"), "_kit/dodd-kit.css", KIT_CSS_MAX_BYTES).bytes; }
  catch (error) {
    if (error instanceof ProjectFileError && error.code === "missing") return { css: "" };
    return { css: "", notice: error instanceof ProjectFileError && error.code === "too-large" ? "The kit stylesheet is over 64 KB and was not used." : "The kit stylesheet could not be read and was not used." };
  }
  const css = bytes.toString("utf8");
  if (/@import|url\s*\(\s*(?!["']?data:)/i.test(css)) return { css: "", notice: "The kit stylesheet tries to load a file and was not used." };
  return { css };
}

/** The header policy of a project document (frozen interface 4.3). */
export function documentPolicy(scriptHashes: string[]): string {
  return [
    "sandbox allow-scripts", "default-src 'none'", `script-src ${scriptHashes.length ? scriptHashes.map((h) => `'${h}'`).join(" ") : "'none'"}`,
    "style-src 'unsafe-inline'", "img-src data: blob:", "font-src data:", "media-src data: blob:", "connect-src 'none'",
    "form-action 'none'", "base-uri 'none'", "frame-src 'none'", "worker-src 'none'", "frame-ancestors 'self'",
  ].join("; ");
}
export const documentHeaders = (scriptHashes: string[]) => ({
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": documentPolicy(scriptHashes),
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
});

// A <meta> in the body could refresh the frame elsewhere and a <base> could re-point links;
// both are renamed to inert elements. A frame in it is only shown (lib/frame-links.ts).
// Scripts and handlers need no rewrite: no hash matches them.
const inert = (markup: string) => onlyShown(markup.replace(/<(\/?)(meta|base)\b/gi, "<$1x-$2"));
const escapeStyle = (css: string) => css.replace(/<\/style/gi, "<\\/style");
const escapeScript = (js: string) => js.replace(/<\/script/gi, "<\\/script");
const scriptHash = (js: string) => `sha256-${createHash("sha256").update(js, "utf8").digest("base64")}`;

/** Build a document: host head, kit CSS (+ override, + app styles), the markup, the kit, then the app's scripts. */
export function buildDocument(args: { markup: string; mode: "report" | "app"; title: string; accent?: string; overrideCss?: string; styles?: string[]; scripts?: string[] }) {
  const kit = kitAssets();
  const scripts = (args.scripts ?? []).map(escapeScript);
  const accent = args.accent && /^#[0-9a-fA-F]{6}$/.test(args.accent) ? `:root{--project-accent:${args.accent}}` : "";
  const css = [kit.css, args.overrideCss ?? "", ...(args.styles ?? []), accent].map(escapeStyle).join("\n");
  const title = args.title.replace(/[<>&"]/g, "");
  const html = `<!doctype html>\n<html lang="en" data-dodd-mode="${args.mode}"><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head>`
    + `<body><main>${inert(args.markup)}</main><script>${kit.js}</script>${scripts.map((s) => `<script>${s}</script>`).join("")}</body></html>\n`;
  return { html, hashes: [kit.jsHash, ...scripts.map(scriptHash)] };
}

/** A frame's error state: a plain document with no script, under the same header policy. */
export function errorDocument(title: string, reason: string): { html: string; hashes: string[] } {
  const text = (v: string) => v.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
  const css = "body{margin:0;padding:16px;background:var(--surface-1,#151a20);color:var(--fg,#e6e9ee);font:14px/1.5 system-ui,sans-serif}"
    + "h1{margin:0 0 6px;font-size:16px}p{margin:0;color:var(--fg-2,#aab2bd)}";
  return { html: `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${text(title)}</title><style>${css}</style></head><body><main role="alert" data-error><h1>${text(title)}</h1><p>${text(reason)}</p></main></body></html>\n`, hashes: [] };
}

/** The end of what holds only text: a tag in it is none. */
const TEXT_ENDS = Object.fromEntries(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes"].map((name) => [name, new RegExp(`</${name}(?=[\\s/>])`, "gi")]));
/** The tag of a script that only holds data. */
const HOLDS_DATA = /\stype\s*=\s*["']?(?:application\/(?:[\w.+-]*\+)?json|text\/(?:plain|template|x-(?!javascript|ecmascript)))/i;
/** Whether a report brings a script that would run elsewhere: here none does, so what it draws is missing. Read once from start to end. */
export function bringsScript(markup: string): boolean {
  const next = /<!--(?:-?>)?|<(script|style|textarea|title|xmp|iframe|noembed|noframes)(?=[\s/>])[^>]*/gi, comment = /--!?>/g;
  for (let found; (found = next.exec(markup)); ) {
    const tag = found[1]?.toLowerCase();
    if (!tag && found[0] !== "<!--") continue; // "<!-->" is a whole comment
    if (tag === "script" && !HOLDS_DATA.test(found[0])) return true;
    const end = tag ? TEXT_ENDS[tag]! : comment;
    end.lastIndex = next.lastIndex;
    if (!end.test(markup)) return false;
    next.lastIndex = end.lastIndex;
  }
  return false;
}
/** What a document is made of: another one needs a new frame. */
export const versionOf = (html: string) => sha256(html);

/** `version`: of the document. `stamp`: of all that the page says about it, too. */
export interface ReportDocument { ok: true; html: string; hashes: string[]; version: string; stamp: string; provenance: NonNullable<Mount["provenance"]>; ownScript: boolean; kitNotice?: string }

/** A report tab's document and what is said about it, from one reading of its file, or why it cannot be shown. `only`: with this stamp. */
export function reportDocument(workspaceRoot: string, record: ManifestRecord, tab: string, only?: string | null): ReportDocument | { ok: false; status: number; reason: string } {
  const found = projectMounts(workspaceRoot, record).mounts.find((m) => m.id === tab);
  if (!found) return { ok: false, status: 404, reason: "No such tab." };
  if (found.state !== "ok") return { ok: false, status: 409, reason: found.reason ?? "Unavailable." };
  let file: ReturnType<typeof readProjectFile>;
  try { file = readProjectFile(path.join(workspaceRoot, record.directory), found.path, REPORT_MAX_BYTES); } // it can be gone since
  catch (error) { return { ok: false, status: 409, reason: reasonOf(error) }; }
  const markup = file.bytes.toString("utf8"), kit = kitOverride(workspaceRoot);
  const doc = buildDocument({ markup, mode: "report", title: found.label, accent: record.manifest.branding?.accent, overrideCss: kit.css }), version = versionOf(doc.html);
  const stamp = versionOf([version, file.modifiedAt, kit.notice].join("\n"));
  if (only && only !== stamp) return { ok: false, status: 409, reason: "The report has changed since this page was read." };
  return { ok: true, ...doc, version, stamp, provenance: provenanceOf(file), ownScript: bringsScript(markup), kitNotice: kit.notice };
}

/** The app's document from the approved objects only; `rev` must be the approved digest. */
export function appDocument(workspaceRoot: string, record: ManifestRecord, rev: string | null): { ok: true; html: string; hashes: string[] } | { ok: false; status: number; reason: string } {
  const app = approvedApp(workspaceRoot, record.manifest.key);
  if (app.status !== "ok") return { ok: false, status: 409, reason: appReason(app.status) };
  if (rev !== app.digest) return { ok: false, status: 409, reason: "That is not the approved revision of this app." };
  const text = (p: string) => { const b = app.read(p); if (!b) throw new Error(p); return b.toString("utf8"); };
  try {
    const m = app.manifest;
    const doc = buildDocument({ markup: text(m.entry), mode: "app", title: m.label, accent: record.manifest.branding?.accent, overrideCss: kitOverride(workspaceRoot).css, styles: m.styles.map(text), scripts: m.scripts.map(text) });
    return { ok: true, ...doc };
  } catch { return { ok: false, status: 409, reason: appReason("damaged") }; }
}

/** Why the app's document is refused (4.9). The page says it in its own words (lib/project-access.ts). */
export function appReason(status: string): string {
  return ({
    none: pausedLine("activation", false),
    corrupt: pausedLine("activation", true),
    unapproved: "This app has not been approved. Approve it in Review.",
    damaged: "The approved copy of this app is damaged, so it does not run.",
    invalid: "The approved view.yaml is not valid, so the app does not run.",
    timeout: "The app did not start within 5 seconds.",
  } as Record<string, string>)[status] ?? "The app is not available.";
}
