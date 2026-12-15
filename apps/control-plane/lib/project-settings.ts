// The Settings tab's values and the patch each section sends (G3). Pure: the form shows `SettingsValues`
// read from the manifest and sends only the keys that changed, to PUT /api/projects/<KEY>. A cleared
// optional field is `null` (the writer removes it); an absent key is kept.

import type { ManifestRecord } from "@dodd/core-lib/project-identity";

export type SettingsSection = "identity" | "lifecycle" | "branding" | "landing";

export interface SettingsValues {
  name: string;
  kind: string;
  purpose: string;
  status: "active" | "paused" | "archived";
  accent: string;
  logo: string;
  fontDisplay: string;
  fontBody: string;
  fontMono: string;
  defaultTab: string;
}

/** The values each section owns: what a successful save makes the new baseline. */
export const SECTION_KEYS: Record<SettingsSection, (keyof SettingsValues)[]> = {
  identity: ["name", "kind", "purpose"],
  lifecycle: ["status"],
  branding: ["accent", "logo", "fontDisplay", "fontBody", "fontMono"],
  landing: ["defaultTab"],
};

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function settingsValues(manifest: ManifestRecord["manifest"]): SettingsValues {
  return {
    name: manifest.name,
    kind: manifest.kind ?? "",
    purpose: manifest.purpose ?? "",
    status: manifest.status ?? "active",
    accent: manifest.branding?.accent ?? "",
    logo: manifest.branding?.logo ?? "",
    fontDisplay: text(manifest.branding?.fonts?.display),
    fontBody: text(manifest.branding?.fonts?.body),
    fontMono: text(manifest.branding?.fonts?.mono),
    defaultTab: manifest.ui?.defaultTab ?? "",
  };
}

const orNull = (value: string) => (value.trim() === "" ? null : value.trim());

/** The patch for one section: only what differs from `was`. `{}` means nothing to save. */
export function settingsPatch(section: SettingsSection, now: SettingsValues, was: SettingsValues): Record<string, unknown> {
  const changed = <K extends keyof SettingsValues>(k: K) => now[k].trim() !== was[k].trim();
  if (section === "identity") {
    return {
      ...(changed("name") ? { name: now.name.trim() } : {}),
      ...(changed("kind") ? { kind: orNull(now.kind) } : {}),
      ...(changed("purpose") ? { purpose: orNull(now.purpose) } : {}),
    };
  }
  if (section === "lifecycle") return changed("status") ? { status: now.status } : {};
  if (section === "landing") return changed("defaultTab") ? { ui: { defaultTab: orNull(now.defaultTab) } } : {};
  const fonts = {
    ...(changed("fontDisplay") ? { display: orNull(now.fontDisplay) } : {}),
    ...(changed("fontBody") ? { body: orNull(now.fontBody) } : {}),
    ...(changed("fontMono") ? { mono: orNull(now.fontMono) } : {}),
  };
  const branding = {
    ...(changed("accent") ? { accent: orNull(now.accent) } : {}),
    ...(changed("logo") ? { logo: orNull(now.logo) } : {}),
    ...(Object.keys(fonts).length ? { fonts } : {}),
  };
  return Object.keys(branding).length ? { branding } : {};
}
