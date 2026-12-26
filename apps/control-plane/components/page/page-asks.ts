"use client";

// What a page asks the dashboard for, while nobody answers. When the read of a page fails, Next leaves for the address as a browser does,
// and that ends on the browser's own error page, with everything on this one gone. So a read that fails waits here until the dashboard is
// back: the page stays, a message says why nothing happens, and the page that was asked for opens by itself.
// In a browser: e2e/specs/46-server-away.spec.mjs.

import { getAppBuildId } from "next/dist/client/app-build-id";
import { NEXT_ROUTER_PREFETCH_HEADER, RSC_HEADER } from "next/dist/client/components/app-router-headers";
import { address, free, giveUpFor, guards, holding, kept } from "@/components/shell/not-saved";
import { toast } from "@/components/shell/ToastHost";
import { answered, notAnswering, tookLong, TYPED } from "./away";

const ANSWER_MS = 3000;
/** How long after a try that nobody answered the dashboard is asked again. */
export const LOOK_MS = 3000;

/**
 * Whether the dashboard answers, and with the build this page came from. Ask before every refresh: when another build answers it, Next loads
 * the whole page anew, and what was typed is gone. That is for a press of the user, not for a refresh that nobody asked for. A sign-in in
 * front of the dashboard, which only a whole page can lead to, counts as another build, and so does an error: it answers, and nobody knows with
 * which build. From 502 on the error is of what stands in front of a dashboard that is away.
 */
export async function askDashboard(): Promise<"same" | "other" | "away"> {
  try {
    const answer = await fetch("/api/health?scope=web", { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(ANSWER_MS) });
    tookLong(false);
    if (answer.type === "opaqueredirect") return "other";
    if (!answer.ok) return answer.status < 502 ? "other" : "away";
    const { buildId, roles } = (await answer.json()) as { buildId: string | null; roles: { web: { dev: boolean } } };
    return roles.web.dev || buildId === getAppBuildId() ? "same" : "other";
  } catch (err) {
    tookLong((err as Error).name === "TimeoutError");
    return "away";
  }
}

let back: Promise<"same" | "other"> | null = null;
let lookNow = () => {};
let pressed = false;
let takeAway: (() => void) | null = null;
let said = "";
/** The message about a dashboard that is away has come: what was pressed is not on its way any more, it waits. */
export const WAITS_EVENT = "dodd:waits";

/** The last Back or Forward. A page that Next no longer holds is read in the same moment. */
let moved: { to: string; at: number } | null = null;
const MOVED_MS = 1000;
/** The address of such a page, while it is read. The page of before still stands there, but it takes nothing, and what was typed on it is given up. */
let coming: string | null = null;
const isComing = () => coming === window.location.href;

/** What was given up for the page that is waited for is still here, but not for long. */
const words = () => notAnswering(!isComing() && (kept.size > 0 || holding().some((g) => g.gone === undefined)));
function say() {
  takeAway?.();
  window.dispatchEvent(new Event(WAITS_EVENT));
  takeAway = toast(said = words(), { tone: "error", action: { label: "Retry", onSelect: () => { pressed = true; lookNow(); } } });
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
      // A press on Retry has closed the message, or it is another one by now: slow, away, or an update that never came back.
      if (pressed || (takeAway && said.replace(TYPED, "") !== words().replace(TYPED, ""))) say();
      pressed = false;
    }
  })());
}

const here = (to: URL) => address(to) === address(window.location);

/** The link that was pressed last, until the address changes. `had`: the texts that their records kept then, which hold its page not back. One that is changed later is another one (leave-guard.ts). */
let link: { to: string; from: string; had: Set<object> } | null = null;
/** Counts each move that somebody makes: a page that was asked for before the last one may have been left since. */
let moves = 0;
const isPressed = (to: URL) => link?.to === address(to) && link.from === window.location.href;
/** A link was pressed. Next may wait for a read that it began before the press, so that nothing is asked for that could fail now. */
export function pagePressed(to: URL): void {
  moves++;
  link = { to: address(to), from: window.location.href, had: new Set(kept) };
  giveUpFor(to);
  if (back) say();
}

/**
 * Whether somebody has begun to write here what the page that was asked for would take away, or take from under their hands: a text that its
 * record keeps counts for another page, not for a filter of this one. Not after Back: only the answer brings a page there.
 */
function written(to: URL, build: "same" | "other", had: Set<object>): boolean {
  if (isComing()) return false;
  if (here(to)) return build === "other" && holding().length + kept.size > 0;
  // Given up for this page, or for one that was pressed since: then that one comes, and nothing may stop it.
  const gone = (at?: string) => at !== undefined && (at === address(to) || (at === link?.to && link.from === window.location.href));
  return holding(to).some((g) => !gone(g.gone)) || (to.pathname !== window.location.pathname && [...kept].some((text) => !had.has(text)));
}
/** Next gives up the move that is on its way when the address is written. */
function stay(): void {
  link = null;
  window.history.replaceState(null, "", window.location.href);
}
const never = () => new Promise<Response>(() => {});

/**
 * One read of a page: `send` again and again until the dashboard answers. `ahead`: before anybody has asked for the page. `moved`: after Back or
 * Forward; the address has changed already, so nothing that is written holds this one back.
 */
async function readPage(send: () => Promise<Response>, to: URL, kind: "asked" | "ahead" | "moved", stopped: () => boolean, waits = () => {}): Promise<Response> {
  const ahead = kind === "ahead";
  const wanted = () => !ahead || isPressed(to);
  // Not every place that opens a page says so as a link does (pagePressed).
  const had = new Set(kept);
  if (kind === "asked") giveUpFor(to);
  const stands = (build: "same" | "other") => kind !== "moved" && wanted() && written(to, build, (isPressed(to) && link?.had) || had);
  /** Next has it now. Where another build answers, the browser loads the page, and must not ask once more about what was given up for it. */
  const ends = () => { if (kind !== "moved" && wanted()) for (const g of guards) if (g.gone === address(to)) free(g); };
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
        if (!waited || !stands(waited)) { ends(); return answer; }
        stay();
        return ahead ? answer : never();
      }
    } catch (err) {
      failed = err;
    }
    const now = stopped() ? "same" : await askDashboard();
    if (now !== "away") {
      // It answers, and only this read has failed: once more, and then it is Next's.
      if (twice || stopped()) { ends(); if (answer) return answer; throw failed; }
      twice = true;
      waited = now;
      waits(); // the second try can take long, too
      continue;
    }
    waits();
    waited = await untilBack(wanted());
    twice = false;
    // Meanwhile somebody may have begun to write here. That page stays, and nothing waits for the other one any more.
    if (stands(waited)) {
      stay();
      if (!ahead) return never();
    }
  }
}

let installed = false;
/**
 * Watches the reads of Next's router. It changes nothing about one that is answered, or about any other request, but for one: a page that was
 * left again before it came. `readAgain` reads the page that is there now. Of every request it also notes one that failed without an
 * answer: then the dashboard is taken for gone, not for slow, until a question about its health runs out of time again.
 */
export function holdPages(readAgain: () => Promise<void>): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("popstate", () => { moves++; link = null; moved = { to: window.location.href, at: performance.now() }; });
  const real = window.fetch;
  window.fetch = (input, init) => {
    const send = () => real.call(window, input, init).catch((err: unknown) => {
      if (err instanceof TypeError) tookLong(false);
      throw err;
    });
    const headers = init?.headers as Record<string, string> | undefined;
    if (!headers?.[RSC_HEADER]) return send();
    const to = new URL(String(input), window.location.href);
    to.searchParams.delete("_rsc");
    const ahead = Boolean(headers[NEXT_ROUTER_PREFETCH_HEADER]);
    let late = false;
    const read = (kind: "asked" | "ahead" | "moved") => readPage(send, to, kind, () => Boolean(init?.signal?.aborted), () => { late = true; });
    if (ahead) return read("ahead");
    if (isComing() && !here(to)) link = { to: address(to), from: window.location.href, had: new Set(kept) };
    const mine = window.location.href, before = moves;
    const isBack = here(to) && moved?.to === mine && performance.now() - moved.at <= MOVED_MS;
    if (isBack) [moved, coming] = [null, mine];
    const over = () => { if (isBack && coming === mine) coming = null; };
    const answer = read(isBack ? "moved" : "asked");
    // A link's page can have its loading screen: then its address is there by now, and Next takes the answer without a look at what came after.
    const left = () => (isBack ? window.location.href !== mine || link?.from === mine : late && moves !== before && link?.to !== address(to));
    const next = () => {
      if (!left()) { over(); return answer; }
      // Somebody went on meanwhile. Next would put this answer in the place of the page that came after it, and without an answer it would wait
      // for good when somebody comes back here. What is read anew holds nothing of this one.
      void readAgain().finally(over);
      return never();
    };
    return answer.then(next, next);
  };
}
