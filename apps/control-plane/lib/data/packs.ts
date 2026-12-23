import "server-only";

// Packs in the rail (core 0.12.0). A pack is a checkout outside the core that
// holds module roots (dodd.config.yaml moduleRoots), such as an org pack. Each
// one gets a group in the rail's Packs section: an About page (generated from
// its modules, jobs and config) and the pages its modules declare
// (contributes.pages), each showing the module sources it lists.
//
// A pack's folder is the nearest folder above a module root that has a
// dodd.pack.yaml or a package.json. dodd.pack.yaml may say:
//   id: acme          # the URL segment, /packs/acme (default: the folder name)
//   label: Acme       # the rail heading (default: package.json name, else the id)
//   description: ...  # a line on the About page
// The core's own modules/ is not a pack.

import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { ROOT } from "@/lib/config";
import { contributions } from "@/lib/data/contributions";

export interface PackPage {
  id: string;
  label: string;
  description?: string;
  /** Inbound source ids the page shows. */
  sources: string[];
  snapshot?: boolean;
  today?: boolean;
  module: string;
  href: string;
}

export interface PackInfo {
  id: string;
  label: string;
  description?: string;
  dir: string;
  /** package.json version, when there is one. */
  version: string | null;
  modules: { name: string; secrets: string[] }[];
  pages: PackPage[];
}

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** The pack folder around a module root, or null for the core's own modules. */
function packDirOf(root: string): string | null {
  let dir = path.resolve(root);
  for (let i = 0; i < 4; i++) {
    if (same(dir, ROOT) || same(dir, path.join(ROOT, "modules"))) return null;
    if (fs.existsSync(path.join(dir, "dodd.pack.yaml")) || fs.existsSync(path.join(dir, "package.json"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

function readJson(file: string): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** What a pack says of itself, also one that does not run. */
export function identityOf(dir: string): { id: string; label: string; description?: string; version: string | null } {
  let meta: Record<string, unknown> = {};
  try {
    const raw = yaml.load(fs.readFileSync(path.join(dir, "dodd.pack.yaml"), "utf8"));
    if (raw && typeof raw === "object") meta = raw as Record<string, unknown>;
  } catch {
    /* no file, or unreadable: the defaults */
  }
  const pkg = readJson(path.join(dir, "package.json"));
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const id = (str(meta.id) ?? path.basename(dir)).toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  return {
    id,
    label: str(meta.label) ?? str(pkg.name) ?? id,
    description: str(meta.description) ?? str(pkg.description),
    version: str(pkg.version) ?? null,
  };
}

/** Every pack with its modules and pages, in moduleRoots order. */
export function listPacks(): PackInfo[] {
  const c = contributions();
  const byDir = new Map<string, PackInfo>();
  const packOfRoot = new Map<string, PackInfo | null>();
  const packFor = (root: string): PackInfo | null => {
    const key = path.resolve(root).toLowerCase();
    if (packOfRoot.has(key)) return packOfRoot.get(key)!;
    const dir = packDirOf(root);
    let pack: PackInfo | null = null;
    if (dir) {
      pack = byDir.get(dir.toLowerCase()) ?? null;
      if (!pack) {
        pack = { ...identityOf(dir), dir, modules: [], pages: [] };
        byDir.set(dir.toLowerCase(), pack);
      }
    }
    packOfRoot.set(key, pack);
    return pack;
  };
  for (const m of c.modules) packFor(m.root)?.modules.push({ name: m.name, secrets: m.secrets });
  const ordered = [...c.pages].sort((a, b) => (a.decl.order ?? 100) - (b.decl.order ?? 100));
  for (const p of ordered) {
    const pack = packFor(p.root);
    if (!pack || pack.pages.some((x) => x.id === p.decl.id) || p.decl.id === "about") continue;
    pack.pages.push({ ...p.decl, module: p.module, href: `/packs/${pack.id}/${p.decl.id}` });
  }
  return [...byDir.values()];
}

/** The pack page that lists a source: its records are there, never on an Inbound tab. Null when no
 *  installed pack page lists it; never throws (a broken pack is read as no page). */
export function packPageOfSource(source: string): PackPage | null {
  try {
    return listPacks().flatMap((p) => p.pages).find((p) => p.sources.includes(source)) ?? null;
  } catch {
    return null;
  }
}

/** For the rail: each pack with its pages (About first). */
export function packNav(): { id: string; label: string; pages: { id: string; label: string; href: string }[] }[] {
  try {
    return listPacks().map((p) => ({
      id: p.id,
      label: p.label,
      pages: [{ id: "about", label: "About", href: `/system?tab=versions&pack=${p.id}` }, ...p.pages.map((x) => ({ id: x.id, label: x.label, href: x.href }))],
    }));
  } catch {
    return []; // the rail never fails on a broken pack
  }
}
