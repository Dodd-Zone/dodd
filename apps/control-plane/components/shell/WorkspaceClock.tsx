"use client";

// The workspace's time zone for client components (lib/zone-time.ts). The root layout reads it on the server
// (workspaceTimeZone) and provides it here, so a browser in another zone still counts today, overdue and
// capture times on the workspace's clock, and the server render and hydration produce the same text.

import { createContext, use, type ReactNode } from "react";
import { rememberZoneOffset } from "@/lib/zone-time";

const Zone = createContext<string | undefined>(undefined);

/** `offsetMinutes`: the zone's offset on the server when the page was made, used where the browser lacks the zone. */
export function WorkspaceClock({ timeZone, offsetMinutes, children }: { timeZone: string; offsetMinutes: number; children: ReactNode }) {
  rememberZoneOffset(timeZone, offsetMinutes);
  return <Zone.Provider value={timeZone}>{children}</Zone.Provider>;
}

const Names = createContext<Readonly<Record<string, string>>>({});

/** What the projects are called, by key, for every list that offers their keys. */
export function ProjectNames({ names, children }: { names: Readonly<Record<string, string>>; children: ReactNode }) {
  return <Names.Provider value={names}>{children}</Names.Provider>;
}
export const useProjectNames = () => use(Names);

/** The workspace's IANA zone; undefined outside the provider (the zone the code runs in). */
export function useWorkspaceZone(): string | undefined {
  return use(Zone);
}
