"use client";

// The workspace's time zone for client components (lib/zone-time.ts). The root layout reads it on the server
// (workspaceTimeZone) and provides it here, so a browser in another zone still counts today, overdue and
// capture times on the workspace's clock, and the server render and hydration produce the same text.

import { createContext, use, type ReactNode } from "react";
import { dateInZone } from "@/lib/zone-time";

const Zone = createContext<string | undefined>(undefined);

export function WorkspaceClock({ timeZone, children }: { timeZone: string; children: ReactNode }) {
  return <Zone.Provider value={timeZone}>{children}</Zone.Provider>;
}

/** The workspace's IANA zone; undefined outside the provider (the zone the code runs in). */
export function useWorkspaceZone(): string | undefined {
  return use(Zone);
}

/** The workspace's date now (YYYY-MM-DD): the day workspaceToday() gives the server. Reads the context with
 *  React's use(), so a component may call it after an early return. */
export function useWorkspaceToday(): string {
  return dateInZone(new Date(), use(Zone));
}
