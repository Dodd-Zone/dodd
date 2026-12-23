"use client";

import { getAppBuildId } from "next/dist/client/app-build-id";
import { useRouter } from "next/navigation";
import { useEffect, useReducer, useTransition } from "react";
import { holding, kept } from "@/components/shell/not-saved";

const AGAIN_MS = 250;
const ANSWER_MS = 3000;
/** How long after a try that nobody answered the dashboard is asked again. */
export const LOOK_MS = 3000;

/**
 * router.refresh() that always arrives, and does nothing while the dashboard is away. Now and then React does not notice that the answer it waits for is there: the refresh stays
 * suspended, and the page on "Retrying…", until something else on the page changes. So something changes while it is on its way.
 */
export function useRefresh(): [refreshing: boolean, refresh: () => void, refreshNow: () => void] {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [, change] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!refreshing) return;
    const again = setInterval(change, AGAIN_MS);
    return () => clearInterval(again);
  }, [refreshing]);
  const refreshNow = () => start(() => router.refresh());
  return [refreshing, () => start(async () => { if ((await askDashboard()) !== "away") refreshNow(); }), refreshNow];
}

/**
 * Whether the dashboard answers, and with the build this page came from. Ask before every refresh: when one fails, Next loads the whole page
 * anew, which is the browser's own error then, and what was typed is gone. When another build answers it Next does so, too: that is for a
 * press of the user, not for a refresh that nobody asked for. A sign-in in front of the dashboard, which only a whole page can lead to, counts as
 * another build.
 */
export async function askDashboard(): Promise<"same" | "other" | "away"> {
  try {
    const answer = await fetch("/api/health?scope=web", { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(ANSWER_MS) });
    if (answer.type === "opaqueredirect") return "other";
    if (!answer.ok) return "away";
    const { buildId, roles } = (await answer.json()) as { buildId: string | null; roles: { web: { dev: boolean } } };
    return roles.web.dev || buildId === getAppBuildId() ? "same" : "other";
  } catch {
    return "away";
  }
}

export const sameDashboard = async () => (await askDashboard()) === "same";

/** Another build loads the whole page anew. After a change of one's own that waits while something typed stands in the page, after a press it doesn't. */
const readable = (answer: Awaited<ReturnType<typeof askDashboard>>, pressed: boolean) => answer === "same" || (answer === "other" && (pressed || !(holding().length || kept.size)));
/** After a change of one's own: may the page be read now? */
export const mayRead = async () => readable(await askDashboard(), false);

let looking = false;
let asked = false;
/**
 * router.refresh() after a change, on the page that is there by then: at once, or as soon as the dashboard is back. Until that the page stays as
 * it is, with what was typed. `pressed`: the user asked for it (Refresh, Reload), so another build is loaded, too, and the browser asks about typed text.
 */
export async function refreshWhenBack(router: { refresh: () => void }, pressed = false) {
  asked ||= pressed;
  if (looking) return; // the one that waits reads all of it
  looking = true;
  while (!readable(await askDashboard(), asked)) await new Promise((next) => setTimeout(next, LOOK_MS));
  looking = asked = false;
  router.refresh();
}
