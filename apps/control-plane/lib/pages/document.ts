// The loader of one document of the Library, for its panel and its own page: the file, and what is tied to it. It is read from the file and
// not from the list's row, so a document that the list doesn't have (another file of a session) is as whole as the others.
// Pinned by scripts/document-record.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { parseSessionPath } from "@dodd/lessons/session-roots";
import type { CleanHtml } from "@dodd/ui/document/html";
import { VAULT_DIRS } from "@/lib/config";
import { readDoc } from "@/lib/data/doc-cache";
import { missionSlugs, readMission } from "@/lib/data/missions";
import { why } from "@/lib/data/read-error";
import { workspaceTimeZone } from "@/lib/data/tasks";
import { entriesIn, statOf } from "@/lib/data/ties";
import { displayTitle, summaryText } from "@/lib/format/display";
import { isMarkdownPath, itemRealRoots, realPathInside, safeResolveItem } from "@/lib/fs-utils";
import { noteStamp } from "@/lib/inbox-notes";
import { renderMarkdown, type Nearby } from "@/lib/markdown";
import { sniffImage } from "@/lib/project-branding";
import { buildRenderExtras, listSessionSiblings, sessionContext, type RenderExtrasMission, type SourceRef } from "@/lib/render-extras";
import { buildItem, classifyItem } from "@/lib/scan";
import { listed, taskStates, type ListedDocument } from "./library";
import { itemHref, placeOf } from "./library-fields";
import type { PageError } from "./page-view";
import { recordLoader } from "./record-view";

/** Another document. Without an `id` nothing has this name. */
export interface OtherDocument {
  id: string | null;
  title: string;
  /** A day, where it has one. */
  date?: string;
}
export interface LoggedSession extends OtherDocument {
  summary: string;
  /** How many files it has beside its summary. */
  files: number;
}
export interface DocumentRecord extends ListedDocument {
  html: CleanHtml;
  /** What stands at the top of its file, without what the page says elsewhere. */
  fields: { name: string; value: unknown }[];
  /** The mission it belongs to. */
  mission?: { slug: string; title: string };
  /** Of a mission, the newest first. */
  sessions?: LoggedSession[];
  /** Of a file in a session's folder: the sessions before and after it, and the other files. */
  session?: { older?: OtherDocument; newer?: OtherDocument; files: OtherDocument[] };
  replacedBy: OtherDocument[];
  replaces: OtherDocument[];
  sources: SourceRef[];
  citedBy: OtherDocument[];
  linksTo: OtherDocument[];
  linkedFrom: OtherDocument[];
}

/** They stand in the header, above the text or among the sources. */
const ELSEWHERE = new Set(["title", "status", "superseded_by", "supersedes", "sources"]);
const isBlank = (value: unknown): boolean => value == null || value === "" || (typeof value === "object" && !(value instanceof Date) && Object.values(value).every(isBlank));

/** A value of the header for the page: an instant on the workspace's clock, `[[a]], [[b]]`, which YAML reads as lists in lists, as one list. */
function shown(value: unknown, zone: string): unknown {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : shown(value.toISOString(), zone);
  // A day without a time is midnight in UTC, and west of it would become the day before.
  if (typeof value === "string") return /^\d{4}-\d{2}-\d{2}T00:00(:00(\.0+)?)?(Z|[+-]00:?00)$/.test(value) ? value.slice(0, 10) : noteStamp(value, zone);
  if (Array.isArray(value)) return value.flat(Infinity).filter((v) => !isBlank(v)).map((v) => shown(v, zone));
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shown(v, zone)])) : value;
}

const other = ({ id, title, date }: { id: string | null; title: string; date?: string | null }): OtherDocument =>
  ({ id, title: id ? displayTitle({ title, id }) : title, ...(date ? { date: String(date).slice(0, 10) } : {}) });

const fileAt = (id: string): string | null => {
  const file = safeResolveItem(id);
  return file && statOf(file)?.isFile() && realPathInside(file, itemRealRoots()) ? file : null;
};

/** In a folder that the Library reads. Beside those stands Dodd's own code, which has a README.md, too. */
export const onShelf = (id: string) => VAULT_DIRS.includes(id.split("/")[0]!);

/** The largest picture that a document shows. */
const PICTURE_MAX = 10 * 1024 * 1024;

/** The file of a picture beside a document, or null. It is one by its first bytes, whatever its name says. */
function pictureAt(id: string): string | null {
  const file = onShelf(id) ? fileAt(id) : null;
  if (!file || fs.statSync(file).size > PICTURE_MAX) return null;
  const head = Buffer.alloc(512), open = fs.openSync(file, "r");
  try {
    return sniffImage(head.subarray(0, fs.readSync(open, head, 0, head.length, 0))) ? file : null;
  } finally {
    fs.closeSync(open);
  }
}

/** Where an address leads that counts from the folder of `id`: tried from that folder, then as a place in the workspace, as the link index knows them. */
export function near(id: string): Nearby {
  const find = <T>(address: string, look: (id: string) => T | null): T | null => {
    let name = address.replace(/[?#].*$/, "");
    try {
      name = decodeURIComponent(name);
    } catch { /* it stands there as it is */ }
    for (const at of name ? [path.posix.join(path.posix.dirname(id), name), path.posix.normalize(name)] : []) {
      if (!onShelf(at)) continue;
      try {
        const found = look(at.replace(/\/$/, ""));
        if (found) return found;
      } catch { /* one that can't be looked at is not found */ }
    }
    return null;
  };
  return {
    link: (address) => {
      const to = find(address, (at) => [at, `${at}/README.md`, `${at}/summary.md`].find((file) => isMarkdownPath(file) && fileAt(file)) ?? null);
      return to && itemHref(to);
    },
    picture: (address) => find(address, (at) => (pictureAt(at) ? `/api/library/picture?id=${encodeURIComponent(at)}` : null)),
  };
}

/** Throws where a folder on the way to a file can't be looked into: the file may be there all the same. */
function lookFor(id: string): void {
  const parts = id.split("/");
  for (let i = 1; i < parts.length; i++) {
    const folder = parts.slice(0, i).join("/"), at = safeResolveItem(folder);
    try {
      if (at) entriesIn(at);
    } catch (err) {
      throw new Error(`${placeOf(folder)} can't be read: ${why(err)}. Check the folder, then retry.`);
    }
  }
}

/** Its text without the heading that says the title again. */
export const withoutTitle = (text: string, title: string) => text.replace(/^\s*#[ \t]+([^\r\n]+)(\r?\n|$)/, (all, heading: string) => (displayTitle({ title: heading }) === title ? "" : all));

/** The mission whose folder it stands in, and its project. */
function missionOf(id: string, partial: PageError[]): { slug: string; title: string; project?: string } | undefined {
  const slug = /^missions\/([^/]+)\//.exec(id)?.[1];
  try {
    const mission = slug && missionSlugs().includes(slug) ? readMission(slug) : null;
    if (mission && "unread" in mission) partial.push({ name: `content/missions/${slug}`, reason: mission.unread });
    return !mission ? undefined : "unread" in mission ? { slug: slug!, title: slug! } : mission;
  } catch (err) {
    partial.push({ name: "content/missions", reason: (err as Error).message });
    return undefined;
  }
}

type Tied = Pick<DocumentRecord, "sessions" | "session" | "replacedBy" | "replaces" | "sources" | "citedBy" | "linksTo" | "linkedFrom">;
const UNTIED: Tied = { replacedBy: [], replaces: [], sources: [], citedBy: [], linksTo: [], linkedFrom: [] };

function tiedTo(id: string, kind: string): Tied {
  const { backlinks, outgoing = [], supersede, sources = [], citedBy = [], ...rest } = buildRenderExtras(id);
  const { supersededBy = [], supersedes = [] } = supersede ?? {};
  const session = parseSessionPath(id), around = session && sessionContext(id);
  return {
    sources, replacedBy: supersededBy.map(other), replaces: supersedes.map(other), citedBy: citedBy.map(other), linksTo: outgoing.map(other), linkedFrom: backlinks.map(other),
    ...(kind === "mission" ? { sessions: ((rest as Partial<RenderExtrasMission>).sessions ?? []).map((s) => ({ ...other(s), summary: summaryText(s.summary, 220), files: s.siblings.length })) } : {}),
    ...(around ? {
      session: {
        ...(around.prev ? { older: other(around.prev) } : {}), ...(around.next ? { newer: other(around.next) } : {}),
        files: listSessionSiblings(session.rel, "").filter((file) => file.id !== id).map((file) => ({ id: file.id, title: file.filename })),
      },
    } : {}),
  };
}

export const loadDocument = recordLoader<DocumentRecord>("Document", async (id) => {
  const file = path.posix.normalize(id) === id && !id.includes("\\") && isMarkdownPath(id) ? safeResolveItem(id) : null;
  if (!file) return null;
  let doc: ReturnType<typeof readDoc> = null;
  try {
    const stat = statOf(file);
    // A link inside the folder must not lead out of it.
    if (stat && (!stat.isFile() || !realPathInside(file, itemRealRoots()))) return null;
    doc = stat ? readDoc(file) : null;
    if (stat && !doc) fs.readFileSync(file); // says why
  } catch (err) {
    throw new Error(`${placeOf(id)} can't be read: ${why(err)}. Check the file, then retry.`);
  }
  if (!doc) lookFor(id);
  const item = doc && buildItem(file, id, classifyItem(id) ?? { kind: "doc" });
  if (!doc || !item) return null;

  const partial: PageError[] = [];
  if (doc.headerError) partial.push({ name: placeOf(id), reason: `Its details at the top can't be read: ${doc.headerError.replace(/[:.]$/, "")}. The whole file is shown as text.` });
  const mission = missionOf(id, partial);
  const row = listed(item, () => mission?.project, item.kind === "task" ? taskStates() : new Map());
  let tied = UNTIED;
  try {
    tied = tiedTo(id, item.kind);
  } catch (err) {
    partial.push({ name: "What is tied to it", reason: `The links, the sources and the sessions can't be read: ${why(err)}.` });
  }
  const zone = workspaceTimeZone();
  return {
    ...row, ...tied, partial,
    html: renderMarkdown(withoutTitle(doc.content, row.title), { itemHref, near: near(id) }),
    fields: Object.entries(doc.data).filter(([name, value]) => !ELSEWHERE.has(name) && !isBlank(value)).map(([name, value]) => ({ name: name.replace(/[_-]+/g, " "), value: shown(value, zone) })),
    ...(mission && item.kind !== "mission" ? { mission: { slug: mission.slug, title: mission.title } } : {}),
  };
});

/** A picture beside a document, or null: `id` is its place in the workspace, as in the address that near() wrote. */
export function pictureBytes(id: string): Buffer | null {
  try {
    const file = path.posix.normalize(id) === id && !id.includes("\\") ? pictureAt(id) : null;
    return file === null ? null : fs.readFileSync(file);
  } catch {
    return null;
  }
}
