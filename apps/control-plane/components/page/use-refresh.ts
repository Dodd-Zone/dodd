"use client";

import { getAppBuildId } from "next/dist/client/app-build-id";
import { useRouter } from "next/navigation";
import { useEffect, useReducer, useTransition } from "react";

const AGAIN_MS = 250;
const ANSWER_MS = 3000;

/**
 * router.refresh() that always arrives. Now and then React does not notice that the answer it waits for is there: the refresh stays
 * suspended, and the page on "Retrying…", until something else on the page changes. So something changes while it is on its way.
 */
export function useRefresh(): [refreshing: boolean, refresh: () => void] {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [, change] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!refreshing) return;
    const again = setInterval(change, AGAIN_MS);
    return () => clearInterval(again);
  }, [refreshing]);
  return [refreshing, () => start(() => router.refresh())];
}

/**
 * Whether the dashboard answers, with the build this page came from. Ask before a refresh that nobody asked for: when one fails, or another
 * build answers it, Next loads the whole page anew, and what was typed is gone. The next press of the user loads the new build.
 */
export async function sameDashboard(): Promise<boolean> {
  try {
    const answer = await fetch("/api/health?scope=web", { cache: "no-store", signal: AbortSignal.timeout(ANSWER_MS) });
    if (!answer.ok) return false;
    const { buildId, roles } = (await answer.json()) as { buildId: string | null; roles: { web: { dev: boolean } } };
    return roles.web.dev || buildId === getAppBuildId();
  } catch {
    return false;
  }
}
