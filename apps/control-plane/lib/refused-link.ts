// What the page says of a link in a report or app that leads nowhere it may go (`navigationTarget` in project-bridge.ts gave none).

/** Dodd's own address on this computer, as reports name it. */
const DODD = /^http:\/\/(localhost|127\.0\.0\.1):38472$/;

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
  if (href.startsWith("/") || (url && (url.origin === origin || DODD.test(url.origin)))) return { text: `${cant} Open that page of Dodd from the menu.` };
  if (url?.protocol === "http:" && !url.username && !url.password) return { address: url.href };
  return { text: `${cant} ${mode === "report" ? "To follow it, open the report's file in a browser." : "An app can only open pages of Dodd and addresses in the web."}` };
}
