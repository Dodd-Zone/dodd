// The host side of the project document bridge (gh-contract 4.3): which frame messages count,
// and where a `navigate` may go. Pure, so the page component and the self-tests share it.

import { givesRights, isDodd } from "./frame-links";

export const BRIDGE_VERSION = "view/1";
export const MAX_MESSAGE = 64 * 1024;
export const READ_ACTIONS = new Set(["task.get", "project.feed.read"]);
const DASHBOARD_PATH = /^\/(projects\/[A-Z][A-Z0-9]{1,9}(\?tab=[a-z0-9_-]{1,64})?|tasks\?task=[A-Za-z0-9-]{1,40}|missions(\/[A-Za-z0-9._-]{1,120})?|roadmaps\/[A-Za-z0-9._-]{1,120}|library(\/[A-Za-z0-9._/-]{0,200})?(\?[A-Za-z0-9=&%._~-]{0,400})?|review)$/;
const ANY = "http://dodd.invalid";


/**
 * Where a `navigate` message may go: a dashboard path, also with this dashboard's own address (`origin`) before it, an https link to
 * confirm, or nowhere. A frame never moves the owner onto an approval page in the middle of what they are doing (`givesRights`). The
 * answer is the address as the browser and the server read it, and that one was checked.
 */
export function navigationTarget(href: unknown, origin?: string): { kind: "dashboard" | "external"; href: string } | null {
  if (typeof href !== "string" || href.length > 2000) return null;
  if (DASHBOARD_PATH.test(href)) {
    const { pathname, search } = new URL(href, ANY);
    const to = pathname.replace(/\/{2,}/g, "/") + search; // the server makes one slash of several
    return DASHBOARD_PATH.test(to) && !givesRights(new URL(to, ANY)) ? { kind: "dashboard", href: to } : null;
  }
  try {
    const url = new URL(href);
    if (url.username || url.password) return null;
    if (isDodd(url, origin)) return navigationTarget(url.pathname + url.search);
    if (url.protocol === "https:") return { kind: "external", href: url.href };
  } catch { /* not a URL */ }
  return null;
}

/** A fresh nonce for one frame's document: 18 random bytes, base64url (24 characters). */
export function frameNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}

/** The window's only accepted message (D28): `ready` carrying this document's nonce. */
export function readyWithNonce(data: unknown, nonce: string): boolean {
  const d = data as Record<string, unknown> | null;
  return Boolean(nonce) && !!d && typeof d === "object" && d.dodd === BRIDGE_VERSION && d.type === "ready" && d.nonce === nonce;
}

/**
 * A fold of a report that the reader opened or closed, as the kit names it (kit.js, readFolds): what stands for it, which one it is among
 * those of the same name and how many those are, and 1 where it is open. No words of the report.
 */
export type Fold = [key: string, n: number, of: number, open: 0 | 1];
/** `all` stands for every fold of the document they are from, and `list` holds those that are not as that document has them. */
export interface Folds { all: string; list: Fold[] }
const MOST_FOLDS = 200;
const stands = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{16}$/.test(value);
const count = (value: unknown, from: number) => Number.isInteger(value) && (value as number) >= from && (value as number) < 100_000;
const isFold = (fold: unknown): fold is Fold => Array.isArray(fold) && fold.length === 4
  && stands(fold[0]) && count(fold[1], 0) && count(fold[2], 1) && (fold[1] as number) < (fold[2] as number) && (fold[3] === 0 || fold[3] === 1);
/**
 * The list of a frame, built anew: nothing is kept of what came but its four values each. A port carries holes and named fields of a list,
 * which no size check counts.
 */
function foldList(value: unknown): Fold[] | null {
  if (!Array.isArray(value) || value.length > MOST_FOLDS) return null;
  const list: unknown[] = Array.from(value); // a hole is a value of its own then, and no fold
  return list.every(isFold) ? list.map(([key, n, of, open]): Fold => [key, n, of, open]) : null;
}

/** So often in a second a frame may say its folds. A reader presses one at a time; what comes beyond is dropped. */
export function foldsGate(most = 50): (now: number) => boolean {
  let from = -Infinity, said = 0;
  return (now) => {
    if (now - from >= 1000) { from = now; said = 0; }
    return ++said <= most;
  };
}

/** A frame message the host accepts, or null. Size, source and origin are checked by the caller. */
export function bridgeMessage(data: unknown): { id: string; type: "ready" | "resize" | "navigate" | "action" | "folds"; height?: number; fills?: boolean; href?: string; action?: string; input?: unknown; all?: string; folds?: Fold[] } | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.dodd !== BRIDGE_VERSION || typeof d.id !== "string" || d.id.length > 100) return null;
  switch (d.type) {
    case "ready": return { id: d.id, type: "ready" };
    case "resize": return typeof d.height === "number" && Number.isFinite(d.height) ? { id: d.id, type: "resize", height: d.height, fills: d.fills === true } : null;
    case "navigate": return typeof d.href === "string" ? { id: d.id, type: "navigate", href: d.href } : null;
    // Only the action name and its input pass; a confirmation, route, method or header the frame adds is dropped.
    case "action": return typeof d.action === "string" && d.action.length <= 64 ? { id: d.id, type: "action", action: d.action, input: d.input ?? null } : null;
    case "folds": {
      const folds = foldList(d.folds);
      return folds && stands(d.all) ? { id: d.id, type: "folds", all: d.all, folds } : null;
    }
    default: return null;
  }
}
