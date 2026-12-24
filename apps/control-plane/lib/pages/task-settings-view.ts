// What the loader of Task settings (lib/pages/task-settings.ts) hands to its page.

import type { LoadedSettings, TaskUsage } from "@dodd/tasks";

export interface TrashedRecord {
  kind: "task" | "note";
  id: string;
  recordKey?: string;
  title: string;
  /** When it was deleted. */
  deleted: string;
}

export interface TaskSettingsPage {
  settings: LoadedSettings | null;
  /** Of the settings, from before they were read: of two readings, the later one is what is stored. */
  readAt: string;
  usage: TaskUsage | null;
  /** Last deleted first. `null` could not be read. */
  trash: TrashedRecord[] | null;
}

export const NO_SETTINGS: TaskSettingsPage = { settings: null, readAt: "", usage: null, trash: null };
