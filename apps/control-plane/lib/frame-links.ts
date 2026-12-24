// What an address of the dashboard is, for links that a project's report or app (lib/project-bridge.ts) or a pack's page
// (lib/snapshot-document.ts) brings. Both give it the address as the browser resolved it. Pure.
// Pinned by scripts/frame-links.selftest.ts.

/** A frame in such a document's markup is a document of its own, in which nobody asks this file. So it is only shown: it takes no press and no focus. */
export const onlyShown = (markup: string): string => markup.replace(/<iframe(?=[\s/>])/gi, "$& inert");

/** The origin of an address. A host with a dot at its end is the same host. */
export const originOf = (address: string | URL): string => new URL(address).origin.replace(/\.(?=(:\d+)?$)/, "");

/** Whether it is Dodd's own address: the one that the page is open at (`here`), or the one on this computer, as reports name it. */
export function isDodd(address: string | URL, here?: string): boolean {
  const from = originOf(address);
  return (here !== undefined && from === originOf(here)) || /^http:\/\/(localhost|127\.0\.0\.1):38472$/.test(from);
}

/** How often a path may be encoded. More than that is no name of anything, and a long one would take long to read. */
const MOST_READINGS = 5;

/**
 * The path of a page as the dashboard's own table of moved pages reads it: capitals count for nothing. More than one for a path that is
 * encoded more than once. Null for one that is written in no usual way: it could lead elsewhere than it says.
 */
export function pathsOf({ pathname }: URL): string[] | null {
  const read: string[] = [];
  let path = pathname;
  for (let last = ""; path !== last; ) {
    if (read.length > MOST_READINGS) return null;
    last = path;
    try {
      path = decodeURIComponent(path);
    } catch {
      break; // a name with a "%" in it
    }
    if (path !== last || !read.length) read.push(path.toLowerCase());
  }
  return !read.length || /\/\/|\\/.test(read[0]) || read.some((p) => /(^|[\\/])\.{1,2}([\\/]|$)/.test(p)) ? null : read;
}

/** The Review list may be opened, but not one approval, nor the lessons, nor a project's Settings (access and configuration are its old names), where rights are given. */
export function givesRights(url: URL): boolean {
  const tab = url.searchParams.get("tab") ?? "", paths = pathsOf(url);
  return !paths || paths.some((read) => {
    const path = read.replace(/[\\/]+/g, "/");
    return /^\/(review\/|library\/(lessons|project-context\/updates))/.test(path) || (/^\/(review|today|overview)?\/?$/.test(path) && url.search !== "") || (path.startsWith("/projects/") && ["access", "settings", "configuration"].includes(tab));
  });
}
