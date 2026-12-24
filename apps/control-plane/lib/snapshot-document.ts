// The document of a pack's own page, and what its frame lets it do. Pure; pinned by scripts/pack-snapshot.selftest.ts, and in a browser by
// e2e/specs/42-pack-pages.spec.mjs.

/**
 * The document has the dashboard's origin, so that the page around it can measure it, and it can run nothing. `allow-scripts` must never
 * stand here too: together they would let a pack's page act as the dashboard.
 */
export const SNAPSHOT_SANDBOX = "allow-same-origin";
/** The same a second time, in the document itself: no script, no request to any address, no form. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";

/** What stands in a closed shadow root nobody outside can see, and so no press on a link in it. Without this attribute there is none. */
const OWN_ROOTS = /shadowrootmode/gi;

/** A pack's own styles come later and win. Without any, its text is light on the dashboard's dark ground. */
export const snapshotDocument = (html: string): string =>
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><meta name="color-scheme" content="dark"><style>body{margin:16px;font:14px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}</style>${html.replace(OWN_ROOTS, "data-root")}`;

/** As for a project's own page (lib/project-bridge.ts): a link of somebody else's leads to the Review list, never to one approval or to where rights are given. */
const givesRights = (pathname: string, { search, searchParams }: URL) =>
  /^\/(review\/|library\/(lessons|project-context\/updates))/.test(pathname) || (/^\/(review|today)?\/?$/.test(pathname) && search !== "") || (pathname.startsWith("/projects/") && ["access", "settings", "configuration"].includes(searchParams.get("tab") ?? ""));

/** The path of a page as the dashboard's own table of moved pages reads it: capitals count for nothing. Null for one that is written in no usual way: it could lead elsewhere than it says. */
function pathOf({ pathname }: URL): string | null {
  try {
    const path = decodeURIComponent(pathname).toLowerCase();
    return /\/\/|\\/.test(path) ? null : path;
  } catch {
    return null;
  }
}

/** Where a link in it leads: to a page of the dashboard, to another website, to a place in the document, or nowhere. `here`: the address of the page around it. */
export function snapshotLink(href: string, here: string): { kind: "page" | "website" | "place"; to: string } | null {
  if (href.startsWith("#")) return { kind: "place", to: href.slice(1) };
  let url: URL;
  try {
    url = new URL(href, here);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null; // a blob: address has the origin of the page that made it
  if (url.origin === new URL(here).origin) {
    const path = pathOf(url);
    return path === null || /^\/(api|_next)(\/|$)/.test(path) || givesRights(path, url) ? null : { kind: "page", to: url.pathname + url.search + url.hash };
  }
  return url.protocol === "https:" ? { kind: "website", to: url.href } : null;
}
