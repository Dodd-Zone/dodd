// What the page says of a link in a report or app that leads nowhere it may go (`navigationTarget` in project-bridge.ts gave none).

import { isDodd } from "./frame-links";

/** `address`: to be shown and copied. `text`: there is none to show, only what to do. */
export type RefusedLink = { address: string } | { text: string };

/**
 * `href` is what the frame sent: a path, a full address, or nothing where the link leads to a file or to something else that no page here
 * could follow. An address is shown as the browser writes it, so it holds no words of the document, and never one with a password in it.
 */
export function refusedLink(href: string, mode: "report" | "app", origin: string): RefusedLink {
  const cant = `This link can't be opened from ${mode === "report" ? "a report" : "an app"}.`;
  let url: URL | null = null;
  try { url = new URL(href); } catch { /* a path, or nothing */ }
  const file = { text: `${cant} ${mode === "report" ? "To follow it, open the report's file in a browser." : "An app can only open pages of Dodd and addresses in the web."}` };
  if (href.startsWith("/") || (url && isDodd(url, origin))) {
    // No page of Dodd ends like a file name: a link from the root to such a name means a file.
    return /\.[a-z0-9]{1,8}$/i.test(url ? url.pathname : href.split(/[?#]/)[0]!) ? file : { text: `${cant} Open that page of Dodd from the menu.` };
  }
  if (url?.protocol === "http:" && !url.username && !url.password) return { address: url.href };
  return file;
}
