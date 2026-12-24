import "server-only";

// Per-workspace settings from <workspace>/dodd.config.yaml (identity, display),
// with neutral defaults so a fresh workspace shows nothing org-specific. Values
// that belong to a module (the GitHub owner) are that module's
// config: see contributions() in lib/data/contributions.ts. The file is read through the same loader the scheduler
// uses (mtime-cached), so edits apply on the next request.

import os from "node:os";
import { loadWorkspaceConfig } from "@dodd/jobs";
import { WORKSPACE_ROOT } from "./config";
import { configureAcronyms } from "./format/display";

export interface WorkspaceSettings {
  identity: { name: string; initials: string; email: string | null };
  /** Which install this is (instance.name), or null when the config does not say. */
  instance: string | null;
  acronyms: string[];
  /** display.pages: nav page ids in order; null = the default nav. */
  navPages: string[] | null;
}

function initialsOf(name: string): string {
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2);
  return letters.toLowerCase();
}

export function getWorkspaceSettings(): WorkspaceSettings {
  const { config } = loadWorkspaceConfig(WORKSPACE_ROOT);
  let fallbackName = "you";
  try {
    fallbackName = os.userInfo().username || fallbackName;
  } catch {
    /* no user info available */
  }
  const name = config.identity?.name || fallbackName;
  const settings: WorkspaceSettings = {
    identity: {
      name,
      initials: config.identity?.initials || initialsOf(name),
      email: config.identity?.email ?? null,
    },
    instance: config.instance?.name ?? null,
    acronyms: config.display?.acronyms ?? [],
    navPages: config.display?.pages ?? null,
  };
  configureAcronyms(settings.acronyms);
  return settings;
}

// Server-rendered titles format before any component can pass settings down,
// so apply the workspace acronyms as soon as the server data layer loads.
getWorkspaceSettings();
