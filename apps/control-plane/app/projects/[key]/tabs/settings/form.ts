// The Settings form as text fields, and what a save of them sends (PUT /api/projects/<KEY>/settings, lib/project-settings-form.ts).
// Pinned by scripts/project-settings-tab.selftest.ts.

import type { Issue, ProjectSettingsForm } from "@/lib/project-settings-form";

export type Draft = {
  name: string;
  /** One more name; those that are there can't be taken away. */
  alias: string;
  description: string;
  status: string;
  /** The path in the project's folder, or a picked picture as a data: address. */
  logo: string;
  color: string;
  defaultTab: string;
};
export interface FirstTab { id: string; name: string }

/** What each field is called in the Save bar. */
export const NAMES: Record<keyof Draft, string> = { name: "name", alias: "other name", description: "description", status: "status", logo: "logo", color: "colour", defaultTab: "default tab" };

export const STATUS = [{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }, { value: "archived", label: "Archived" }];
/** A value as its field shows it. */
export function shownAs(name: keyof Draft, value: string, tabs: readonly FirstTab[]): string {
  if (name === "status") return STATUS.find((s) => s.value === value)?.label ?? value;
  if (name === "defaultTab") return tabs.find(({ id }) => id === value)?.name ?? (value === "settings" ? "Settings (the project opens with Overview)" : `${value} (not there now)`);
  return value || (name === "logo" ? "No logo" : name === "color" ? "None" : "");
}

/** A picture may be as large as the server reads it (lib/project-branding.ts). */
export const LOGO_MAX_KIB = 256;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];

export const draftOf = ({ values, logo }: ProjectSettingsForm): Draft => ({
  name: values.name,
  alias: "",
  description: values.description ?? "",
  status: values.status ?? "active",
  logo: logo?.path ?? "",
  color: (values.color ?? "").toUpperCase(),
  defaultTab: values.defaultTab ?? "overview",
});

/** The tabs a project can open with. Where an id of its page is one of Dodd's by now, project.yaml still means the page by it. */
export function firstTabs(own: readonly FirstTab[], { tabs, moved }: { tabs: readonly FirstTab[]; moved: ReadonlyMap<string, string> }, stored: string | null): FirstTab[] {
  const word = new Map([...moved].map(([was, id]) => [id, was]));
  return [...own.filter(({ id }) => !moved.has(id)), ...tabs.map(({ id, name }) => ({ id: id === stored ? id : word.get(id) ?? id, name }))];
}

/** The body of a save: only what changed. */
export function saveOf(form: ProjectSettingsForm, { alias, logo, defaultTab, ...changed }: Partial<Draft>) {
  const picture = logo && /^data:([^;,]*)[^,]*,(.*)$/.exec(logo);
  return {
    ifRevision: form.revision,
    patch: { ...changed, ...(alias?.trim() ? { aliases: [...form.values.aliases, alias] } : {}), ...(defaultTab === undefined ? {} : { defaultTab: defaultTab === "overview" ? null : defaultTab }) },
    ...(logo === undefined ? {} : { logo: picture ? { type: picture[1], data: picture[2] } : null }),
  };
}

/** After "Remove project", when nobody could look whether its tasks moved. `tasks`: as many as the page knew; `to`: where they were to go. */
export const removedUnsure = ({ key, name }: { key: string; name: string }, tasks: number, to = "no project"): string =>
  `${name} was removed. It is not known whether ${tasks > 1 ? `all of its ${tasks} tasks` : tasks ? "its task" : "every task under it"} moved to ${to}: look in Tasks for what is still under ${name} or ${key}.`;

const sentence = (text: string) => `${text[0]!.toUpperCase()}${text.slice(1)}`;

/** Why a save was refused: at the fields it names, and in words for the Save bar. */
export function refusalOf(issues: readonly Issue[], error: string): { fields: Partial<Draft>; words: string } {
  const fields: Partial<Draft> = {};
  const rest: string[] = [];
  for (const { field, message } of issues) {
    const name = field === "aliases" ? "alias" : field;
    if (Object.hasOwn(NAMES, name)) fields[name as keyof Draft] ??= sentence(message);
    else rest.push(message);
  }
  const named = (Object.keys(fields) as (keyof Draft)[]).map((name) => NAMES[name]);
  return { fields, words: rest[0] ?? (named.length ? `see the ${named.join(", ")}` : error) };
}

/** Whether the file still says what stood in the changed fields when somebody began to change them. */
export const untouched = (now: ProjectSettingsForm, from: Partial<Draft>) => Object.entries(from).every(([name, was]) => draftOf(now)[name as keyof Draft] === was);

/** Under what name this browser keeps what is typed in a project's Settings and not saved. */
export const typedFor = (key: string) => `project-settings:${key}`;
