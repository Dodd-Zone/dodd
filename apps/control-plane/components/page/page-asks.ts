"use client";

// What a page asks the dashboard for, while nobody answers. When the read of a page fails, Next leaves for the address as a browser does,
// and that ends on the browser's own error page, with everything on this one gone. So a read that fails waits here until the dashboard is
// back: the page stays, a message says why nothing happens, and the page that was asked for opens by itself.
// In a browser: e2e/specs/46-server-away.spec.mjs.

import { getAppBuildId } from "next/dist/client/app-build-id";
import { NEXT_ROUTER_PREFETCH_HEADER, RSC_HEADER } from "next/dist/client/components/app-router-headers";
import { holding, kept } from "@/components/shell/not-saved";
import { toast } from "@/components/shell/ToastHost";
import { answered, notAnswering } from "./away";

const ANSWER_MS = 3000;
/** How long after a try that nobody answered the dashboard is asked again. */
export const LOOK_MS = 3000;

/**
 * Whether the dashboard answers, and with the build this page came from. Ask before every refresh: when another build answers it, Next loads
 * the whole page anew, and what was typed is gone. That is for a press of the user, not for a refresh that nobody asked for. A sign-in in
 * front of the dashboard, which only a whole page can lead to, counts as another build.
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

let back: Promise<"same" | "other"> | null = null;
let lookNow = () => {};
let pressed = false;
let takeAway: (() => void) | null = null;

function say() {
  takeAway?.();
  takeAway = toast(notAnswering(), { tone: "error", action: { label: "Retry", onSelect: () => { pressed = true; lookNow(); } } });
}

/** Done when the dashboard answers again. Until then a message says that it doesn't, if somebody has pressed something (`aloud`). */
export function untilBack(aloud = true): Promise<"same" | "other"> {
  if (aloud) say();
  return (back ??= (async () => {
    for (;;) {
      await new Promise<void>((next) => { lookNow = next; setTimeout(next, LOOK_MS); });
      const answer = await askDashboard();
      if (answer !== "away") {
        back = null;
        takeAway?.();
        takeAway = null;
        answered();
        return answer;
      }
      if (pressed) say(); // a press on Retry has closed the message
      pressed = false;
    }
  })());
}

const address = (to: URL | Location) => to.pathname + to.search;
const here = (to: URL) => address(to) === address(window.location);

/** The link that was pressed last, until the address changes. */
let link: { to: string; from: string } | null = null;
const isPressed = (to: URL) => link?.to === address(to) && link.from === window.location.href;
/** A link was pressed. Next may wait for a read that it began before the press, so that nothing is asked for that could fail now. */
export function pagePressed(to: URL): void {
  link = { to: address(to), from: window.location.href };
  if (back) say();
}

/** Whether somebody has begun to write here what the page that was asked for would take away. */
const written = (to: URL, build: "same" | "other") => (here(to) ? build === "other" && holding().length + kept.size > 0 : holding(to).length > 0);
/** Next gives up the move that is on its way when the address is written. */
function stay(): void {
  link = null;
  window.history.replaceState(null, "", window.location.href);
}
const never = () => new Promise<Response>(() => {});

/** One read of a page: `send` again and again until the dashboard answers. `ahead`: before anybody has asked for the page. */
async function readPage(send: () => Promise<Response>, to: URL, ahead: boolean, stopped: () => boolean): Promise<Response> {
  const wanted = () => !ahead || isPressed(to);
  /** Which build has answered, once this read has failed: from then on it takes longer than the press that asked for it. */
  let waited: "same" | "other" | null = null;
  for (let twice = false; ; ) {
    let answer: Response | null = null;
    let failed: unknown;
    try {
      answer = await send();
      // What stands between the browser and the dashboard speaks for itself with these.
      if (answer.status < 502) {
        // Somebody may have begun to write while the answer was on its way.
        if (!waited || !wanted() || !written(to, waited)) return answer;
        stay();
        return ahead ? answer : never();
      }
    } catch (err) {
      failed = err;
    }
    const now = stopped() ? "same" : await askDashboard();
    if (now !== "away") {
      // It answers, and only this read has failed: once more, and then it is Next's.
      if (twice || stopped()) { if (answer) return answer; throw failed; }
      twice = true;
      waited = now;
      continue;
    }
    waited = await untilBack(wanted());
    // Meanwhile somebody may have begun to write here. That page stays, and nothing waits for the other one any more.
    if (wanted() && written(to, waited)) {
      stay();
      if (!ahead) return never();
    }
  }
}

let installed = false;
/** Watches the reads of Next's router. It changes nothing about one that is answered, or about any other request. */
export function holdPages(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const real = window.fetch;
  window.fetch = (input, init) => {
    const send = () => real.call(window, input, init);
    const headers = init?.headers as Record<string, string> | undefined;
    if (!headers?.[RSC_HEADER]) return send();
    const to = new URL(String(input), window.location.href);
    to.searchParams.delete("_rsc");
    return readPage(send, to, Boolean(headers[NEXT_ROUTER_PREFETCH_HEADER]), () => Boolean(init?.signal?.aborted));
  };
}
