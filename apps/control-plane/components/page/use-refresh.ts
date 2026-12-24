"use client";

import { getAppBuildId } from "next/dist/client/app-build-id";
import { useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState, useTransition } from "react";
import { holding, kept } from "@/components/shell/not-saved";

const AGAIN_MS = 250;
const ANSWER_MS = 3000;
/** How long after a try that nobody answered the dashboard is asked again. */
export const LOOK_MS = 3000;

/**
 * router.refresh() that always arrives, and does nothing while the dashboard is away. Now and then React does not notice that the answer it waits for is there: the refresh stays
 * suspended, and the page on "Retrying…", until something else on the page changes. So something changes while it is on its way.
 */
export function useRefresh(): [refreshing: boolean, refresh: () => void, refreshNow: (also?: () => void) => void] {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [, change] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!refreshing) return;
    const again = setInterval(change, AGAIN_MS);
    return () => clearInterval(again);
  }, [refreshing]);
  /** `also` shows together with what was read. */
  const refreshNow = (also?: () => void) => start(() => { router.refresh(); also?.(); });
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

/** Reads the page that is there now. Says whether that arrived: Next drops a refresh on its way when the address changes, such as with a letter typed in the search. */
let readPage: (() => Promise<boolean>) | null = null;

/** The reader behind refreshWhenBack(). It stands in the frame, once. `source`: something the server hands to the frame, a new one for each reading. */
export function RefreshHost({ source }: { source: object }) {
  const [, , refreshNow] = useRefresh();
  const [ended, end] = useState(0);
  const reading = useRef<{ n: number; from: object; done: (arrived: boolean) => void } | null>(null);
  const latest = useRef({ source, refreshNow });
  useEffect(() => { latest.current = { source, refreshNow }; });
  useEffect(() => {
    const now = reading.current;
    if (now?.n !== ended) return;
    reading.current = null;
    now.done(latest.current.source !== now.from);
  }, [ended]);
  useEffect(() => {
    let n = 0;
    readPage = () => new Promise((done) => {
      const mine = ++n;
      reading.current = { n: mine, from: latest.current.source, done };
      latest.current.refreshNow(() => end(mine));
    });
    return () => {
      readPage = null;
      reading.current?.done(true); // the frame is gone, and with it the page
    };
  }, []);
  return null;
}

/** A dropped refresh is asked for again after this, and after twice as long each time. */
const DROPPED_MS = 100;
const TRIES = 7;
/** One that has brought nothing after this is asked for again, too. */
const LOST_MS = 30_000;
let waiting: Promise<void> | null = null;
let last: Promise<void> = Promise.resolve();
let asked = false;
/**
 * router.refresh() after a change, on the page that is there by then: at once, or as soon as the dashboard is back. Until that the page stays as
 * it is, with what was typed. `pressed`: the user asked for it (Refresh, Reload), so another build is loaded, too, and the browser asks about typed text.
 * Done when the page has been read. One that is asked for while another is on its way follows it, because that one may know nothing of the change.
 */
export function refreshWhenBack(router: { refresh: () => void }, pressed = false): Promise<void> {
  asked ||= pressed;
  if (waiting) return waiting;
  const mine = last.catch(() => {}).then(() => readAgain(router));
  last = mine.then(() => {});
  return waiting = mine.then((left) => left?.to);
}
/** `to`: the reading that this one was left to, before it brought anything. */
async function readAgain(router: { refresh: () => void }): Promise<{ to: Promise<void> } | void> {
  let byHand = false;
  for (let tries = 0; tries < TRIES; tries++) {
    if (tries && waiting) return { to: waiting }; // the one that waits reads all of it
    while (!readable(await askDashboard(), byHand || asked)) await wait(LOOK_MS);
    if (!tries) {
      byHand = asked;
      asked = false;
      waiting = null;
    }
    if (!readPage) return router.refresh();
    // Next can also lose one for good: asked for in the very moment in which a change of the address drops another (lib/use-detail-param.ts).
    if (await Promise.race([readPage(), wait(LOST_MS)])) return;
    await wait(DROPPED_MS * 2 ** tries);
  }
}
const wait = (ms: number) => new Promise<void>((next) => setTimeout(next, ms));
