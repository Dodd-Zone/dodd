"use client";

// What the two error pages share (app/error.tsx, app/global-error.tsx): what happened and what to do, Retry, a way out, and the details in a
// fold, to hand on. It reads no context of the app: the page for the whole app stands where the frame with all of them has failed.
// Pinned by scripts/error-pages.selftest.ts; in a browser by e2e/specs/45-error-pages.spec.mjs.

import { startTransition, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { CopyButton, Disclosure, InlineAlert, LinkButton } from "@dodd/ui";
import { notAnswering } from "@/components/page/away";
import { askDashboard } from "@/components/page/page-asks";
import { detailsText, errorDetails } from "@/lib/error-details";
import { SITE_TITLE } from "@/lib/page-titles";
import { holdTitle } from "./hold-title";

const WHAT = "Dodd could not show this page.";

/** Refresh the route's server render, then clear the boundary, in one transition. Next's reset() alone draws the answer again that the boundary
 *  already holds, so an error of the server would never go away. */
export function retryRoute(router: { refresh: () => void }, reset: () => void, start: (go: () => void) => void = startTransition) {
  start(() => {
    router.refresh();
    reset();
  });
}

/** A script of the page did not arrive, as when the dashboard ends while the page loads. React keeps that answer for as long as the page is open,
 *  so reading the route again shows the same error: only a whole load asks for the script once more. */
export const scriptMissing = (error: unknown) => (error as Error | null)?.name === "ChunkLoadError";

/** Goes on only when the dashboard answers: without it a load of a page ends on the browser's own error page, and the details are gone. */
export function useAsked(): { asking: boolean; away: boolean; ask: (go: () => void) => void } {
  const [{ asking, away }, set] = useState({ asking: false, away: false });
  const ask = async (go: () => void) => {
    set({ asking: true, away });
    const now = await askDashboard();
    set({ asking: false, away: now === "away" });
    if (now !== "away") go();
  };
  return { asking, away, ask: (go) => void ask(go) };
}

/** To Overview by a whole load, where the router can't lead there. */
export const WholeWay = ({ ask }: { ask: (go: () => void) => void }) => (
  <LinkButton href="/" label="Go to Overview" onClick={(e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab or window
    e.preventDefault();
    ask(() => window.location.assign("/"));
  }} />
);

/** The version of Dodd, asked for only now: nothing of the page that failed is needed for it. null: not known. undefined: not yet. */
function useVersion(): string | null | undefined {
  const [version, setVersion] = useState<string | null>();
  useEffect(() => {
    const left = new AbortController();
    fetch("/api/feedback/context", { signal: left.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((said: { dodd?: unknown } | null) => setVersion(typeof said?.dodd === "string" ? said.dodd : null))
      .catch(() => { if (!left.signal.aborted) setVersion(null); });
    return () => left.abort();
  }, []);
  return version;
}

export interface ErrorScreenProps {
  error: unknown;
  /** The title of the browser's tab, without the product's name. */
  title: string;
  /** What to do when Retry doesn't help. */
  advice: string;
  /** Retry was pressed, and the dashboard didn't answer. */
  away: boolean;
  /** The way to Overview. */
  way: ReactNode;
  retrying: boolean;
  onRetry: () => void;
}

export function ErrorScreen({ error, title, advice, away, way, retrying, onRetry }: ErrorScreenProps) {
  const version = useVersion();
  // Of the moment it happened, and of the browser: the server draws this page only when the whole app fails there.
  const [seen, setSeen] = useState<{ error: unknown; page: string; at: Date } | null>(null);
  useEffect(() => setSeen({ error, page: window.location.pathname, at: new Date() }), [error]);
  useEffect(() => {
    const end = holdTitle(`${title} · ${SITE_TITLE}`);
    return () => end(true);
  }, [title]);
  const rows = seen && errorDetails({ ...seen, version });
  return (
    <div className="dodd-page dodd-error-page">
      <InlineAlert tone="error" takeFocus text={`${WHAT} Nothing that was saved has changed. ${away ? notAnswering(false) : `Retry first. ${advice}`}`} action={way} retrying={retrying} onRetry={onRetry} />
      {rows ? (
        <Disclosure variant="box" label="Details">
          {/* The message is free text: what is left of it can still name something (lib/error-details.ts). */}
          <p>Read them before you hand them on.</p>
          <dl>
            {rows.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd dir="auto">{value}</dd>
              </div>
            ))}
          </dl>
          <CopyButton label="Copy details" words value={detailsText(WHAT, rows)} />
        </Disclosure>
      ) : null}
    </div>
  );
}
