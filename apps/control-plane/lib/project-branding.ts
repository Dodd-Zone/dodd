// A project's branding, resolved for display (G3; contract 4.1). Per field the Carbon defaults come first
// and the project's `branding` second: there is no other layer. A field that cannot be used (a missing or
// linked or oversized or mistyped logo, an unknown font) falls back to the default for that field alone and
// is listed on the Settings tab; branding never fails a page. Nothing here reads outside the project folder
// and no author string reaches a stylesheet: a font is chosen from a fixed table.

import fs from "node:fs";
import path from "node:path";

export const LOGO_MAX_BYTES = 256 * 1024;

/** The fonts the dashboard ships, and the generic families a project may name. Anything else falls back. */
const FONT_STACKS: Record<string, string> = {
  "space grotesk": '"Space Grotesk", system-ui, sans-serif',
  inter: '"Inter", system-ui, sans-serif',
  "jetbrains mono": '"JetBrains Mono", ui-monospace, Consolas, monospace',
  serif: "Georgia, serif",
  "sans-serif": "system-ui, sans-serif",
  "system-ui": "system-ui, sans-serif",
  monospace: "ui-monospace, Consolas, monospace",
};
export const FONT_NAMES = ["Space Grotesk", "Inter", "JetBrains Mono", "serif", "sans-serif", "system-ui", "monospace"] as const;

export type LogoType = "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/svg+xml";

/** The type of an image by its first bytes (never by its name), or null. */
export function sniffImage(bytes: Uint8Array): LogoType | null {
  const at = (i: number, ...sig: number[]) => sig.every((b, k) => bytes[i + k] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  const head = Buffer.from(bytes.subarray(0, 512)).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  if (/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}

export type LogoRead = { ok: true; bytes: Buffer; type: LogoType } | { ok: false; reason: string };

/** Read a logo named by the manifest. `lstat` every component: a link anywhere refuses it. */
export function readProjectLogo(projectDir: string, relative: string): LogoRead {
  // Forward slashes only: a backslash or a drive colon would make a Windows path that leaves the folder.
  const parts = relative.split("/");
  if (/[\\:\0]/.test(relative) || !parts.length || parts.some((p) => !p || p === "." || p === "..")) return { ok: false, reason: "the path leaves the project folder" };
  let current = projectDir;
  let stat: fs.Stats | undefined;
  try {
    for (const part of parts) {
      current = path.join(current, part);
      stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) return { ok: false, reason: "a link is in the path" };
    }
    if (!stat?.isFile()) return { ok: false, reason: "it is not a file" };
    const base = fs.realpathSync(projectDir);
    if (!fs.realpathSync(current).startsWith(base + path.sep)) return { ok: false, reason: "the path leaves the project folder" };
    if (stat.size > LOGO_MAX_BYTES) return { ok: false, reason: `it is larger than ${LOGO_MAX_BYTES / 1024} KiB` };
    const bytes = fs.readFileSync(current);
    if (bytes.length > LOGO_MAX_BYTES) return { ok: false, reason: `it is larger than ${LOGO_MAX_BYTES / 1024} KiB` };
    const type = sniffImage(bytes);
    return type ? { ok: true, bytes, type } : { ok: false, reason: "it is not a PNG, JPEG, WebP, GIF or SVG image" };
  } catch (error) {
    return { ok: false, reason: (error as NodeJS.ErrnoException).code === "ENOENT" ? "the file does not exist" : "the file cannot be read" };
  }
}

export interface Branding {
  accent?: string;
  /** Set when the logo is usable; the page shows it through an <img> at the logo route. */
  hasLogo: boolean;
  /** CSS custom properties for the page's content region (the accent and the chosen fonts), in a fixed vocabulary. */
  vars: Record<string, string>;
  /** Fields that fell back to the default, each with the reason, for the Settings tab. */
  fallbacks: { field: string; reason: string }[];
}

export function resolveBranding(projectDir: string, branding: { logo?: string; accent?: string; fonts?: { display?: unknown; body?: unknown; mono?: unknown } } | undefined): Branding {
  const out: Branding = { hasLogo: false, vars: {}, fallbacks: [] };
  if (!branding) return out;
  if (branding.accent) {
    out.accent = branding.accent;
    out.vars["--project-accent"] = branding.accent;
  }
  if (branding.logo) {
    const logo = readProjectLogo(projectDir, branding.logo);
    if (logo.ok) out.hasLogo = true;
    else out.fallbacks.push({ field: "logo", reason: logo.reason });
  }
  const slots = { display: "--font-display", body: "--font-sans", mono: "--font-mono" } as const;
  for (const [slot, variable] of Object.entries(slots)) {
    const value = branding.fonts?.[slot as keyof typeof slots];
    if (value === undefined) continue;
    const stack = typeof value === "string" ? FONT_STACKS[value.trim().toLowerCase()] : undefined;
    if (stack) out.vars[variable] = stack;
    else out.fallbacks.push({ field: `fonts.${slot}`, reason: typeof value === "string" ? `“${value.slice(0, 40)}” is not a font the dashboard ships` : "it is not a font name" });
  }
  return out;
}
