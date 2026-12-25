// Wiki-link index + backlinks + marked extension for [[name]] rendering.
// Importing this module registers the wiki-link extension with `marked` as a
// side effect. It must be imported once at boot, BEFORE any `marked.parse()`
// call. server.js wires that ordering.

import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import { marked } from "marked";
import "./marked-safe"; // side effect: raw HTML as text, safe link addresses

import { readDoc } from "./data/doc-cache";
import { safeResolveItem } from "./fs-utils";
import { itemRoots, itemsList } from "./scan";
import { bumpContentGeneration, reuseWhileUnchanged } from "./content-watch";
import { makeLogger } from "./logger";

// An item record as produced by `itemsList()` (see scan.ts). Only the fields
// consumed by this module are typed precisely; the rest stay open via index
// signature so the runtime shape is preserved byte-for-byte.
export interface LinkItem {
  id: string;
  slug?: string;
  session?: string;
  mission?: string;
  filename?: string;
  title?: string;
  aliases?: string[];
  mtime: number;
  [key: string]: unknown;
}

// The link index returned by getLinkIndex()/buildLinkIndex().
export interface LinkIndex {
  nameIndex: Map<string, LinkItem[]>;
  outbound: Map<string, Set<string>>;
  backlinks: Map<string, Set<string>>;
  itemsById: Map<string, LinkItem>;
}

// The marked token emitted by the wiki-link tokenizer.
export interface WikiLinkToken {
  type: "wikilink";
  raw: string;
  target: string;
  display: string;
}

const log = makeLogger("links");

/** Called by every dashboard write: the link index and the item scan are
 *  rebuilt on the next read, without waiting for the file watcher. */
export function invalidateLinkCache(): void {
  log.debug("link cache invalidated");
  bumpContentGeneration();
}

/** Reused until a scanned folder changes (lib/content-watch.ts); it reads
 *  every document body, so rebuilding it on a timer cost every page. */
export function getLinkIndex(): LinkIndex {
  return reuseWhileUnchanged("link-index", itemRoots().map((r) => r.dir), buildLinkIndex);
}

function buildLinkIndex(): LinkIndex {
  const t0 = Date.now();
  const items = itemsList() as LinkItem[];
  const itemsById = new Map<string, LinkItem>(items.map((it) => [it.id, it]));

  const nameIndex = new Map<string, LinkItem[]>();
  const addKey = (key: unknown, item: LinkItem): void => {
    if (!key) return;
    const k = String(key).toLowerCase().trim();
    if (!k) return;
    if (!nameIndex.has(k)) nameIndex.set(k, []);
    if (!nameIndex.get(k)!.some((x) => x.id === item.id)) nameIndex.get(k)!.push(item);
  };
  for (const it of items) {
    // By id too ([[inbox/2026-10-22-x]] or with .md): the one name that can
    // never mean two documents, used by links the dashboard writes.
    addKey(it.id, it);
    addKey(it.id.replace(/\.md$/i, ""), it);
    addKey(it.slug, it);
    addKey(it.session, it);
    addKey(it.mission, it);
    if (it.filename) addKey(it.filename.replace(/\.md$/, ""), it);
    addKey(it.title, it);
    if (it.title) addKey(String(it.title).toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, ""), it);
    for (const a of it.aliases ?? []) addKey(a, it);
  }

  const outbound = new Map<string, Set<string>>();
  const backlinks = new Map<string, Set<string>>();
  const wikiRe = /\[\[([^\]|\n]+?)(?:\|[^\]\n]+)?\]\]/g;
  const mdLinkRe = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

  for (const it of items) {
    const absPath = safeResolveItem(it.id);
    if (!absPath) continue;
    const doc = readDoc(absPath);
    if (!doc || doc.headerError) continue;
    const body = doc.content || doc.raw;
    const targets = new Set<string>();

    let m: RegExpExecArray | null;
    while ((m = wikiRe.exec(body)) !== null) {
      const name = m[1].trim().toLowerCase();
      const cands = nameIndex.get(name);
      if (cands && cands.length) {
        const target = pickTarget(cands, name);
        if (target.id !== it.id) targets.add(target.id);
      }
    }

    while ((m = mdLinkRe.exec(body)) !== null) {
      const link = m[1].trim();
      if (!link || /^https?:|^mailto:|^#/.test(link)) continue;
      const dir = path.posix.dirname(it.id);
      // As it is written (C#.md), then without its heading: a link to a heading is one to the document.
      const candidates = [link, link.replace(/#[^#]*$/, "")].flatMap((l) => (dir !== "." && !l.startsWith("/") ? [l, path.posix.normalize(`${dir}/${l}`)] : [l]));
      for (const c of candidates) {
        const normalized = c.replace(/^\.\//, "");
        if (itemsById.has(normalized) && normalized !== it.id) {
          targets.add(normalized);
          break;
        }
      }
    }

    outbound.set(it.id, targets);
    for (const t of targets) {
      if (!backlinks.has(t)) backlinks.set(t, new Set<string>());
      backlinks.get(t)!.add(it.id);
    }
  }

  log.debug(`built link index`, { items: items.length, ms: Date.now() - t0 });
  return { nameIndex, outbound, backlinks, itemsById };
}

/** The item a [[name]] means when several share the key.
 *
 *  Every session is indexed under its mission's folder name too, so ranking by
 *  mtime alone sent [[<mission-folder>]] to the newest session instead of the
 *  mission README. An item whose OWN slug, file name or title is the key wins;
 *  then an item that lists the key in its frontmatter `aliases:`; the most
 *  recently modified breaks the remaining ties. */
function pickTarget(cands: LinkItem[], key: string): LinkItem {
  const own = (it: LinkItem): boolean =>
    it.id.toLowerCase() === key ||
    it.id.replace(/\.md$/i, "").toLowerCase() === key ||
    String(it.slug ?? "").toLowerCase() === key ||
    String(it.filename ?? "").replace(/\.md$/, "").toLowerCase() === key ||
    String(it.title ?? "").toLowerCase().trim() === key;
  const aliased = (it: LinkItem): boolean => (it.aliases ?? []).some((a) => a.toLowerCase().trim() === key);
  const byRecency = (a: LinkItem, b: LinkItem) => b.mtime - a.mtime;
  const owners = cands.filter(own);
  const best = owners.length ? owners : cands.filter(aliased);
  return (best.length ? best : cands).slice().sort(byRecency)[0];
}

export function resolveWikiLink(target: unknown): LinkItem | null {
  const idx = getLinkIndex();
  const cands = idx.nameIndex.get(String(target || "").toLowerCase().trim());
  if (!cands || !cands.length) return null;
  return pickTarget(cands, String(target || "").toLowerCase().trim());
}

export function getBacklinks(id: string): LinkItem[] {
  const idx = getLinkIndex();
  const set = idx.backlinks.get(id);
  if (!set) return [];
  return [...set].map((srcId) => idx.itemsById.get(srcId)).filter(Boolean) as LinkItem[];
}

function _escAttr(s: unknown): string {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}
function _escText(s: unknown): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// marked extension: [[name]] / [[name|display]] → resolved or .broken anchors.
const wikiLinkExtension = {
  name: "wikilink",
  level: "inline" as const,
  start(src: string): number | undefined {
    const i = src.indexOf("[[");
    return i < 0 ? undefined : i;
  },
  tokenizer(src: string): WikiLinkToken | undefined {
    const m = /^\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/.exec(src);
    if (!m) return undefined;
    return {
      type: "wikilink",
      raw: m[0],
      target: m[1].trim(),
      display: (m[2] || m[1]).trim(),
    };
  },
  renderer(token: WikiLinkToken): string {
    const resolved = resolveWikiLink(token.target);
    if (resolved) {
      return `<a class="wiki-link" data-target-id="${_escAttr(resolved.id)}" title="${_escAttr(resolved.title)}">${_escText(token.display)}</a>`;
    }
    return `<a class="wiki-link broken" data-broken-name="${_escAttr(token.target)}" title="Unresolved: ${_escAttr(token.target)}">${_escText(token.display)}</a>`;
  },
};

// Side effect: register once at module load. Must happen before any marked.parse().
marked.use({ extensions: [wikiLinkExtension as never] });
