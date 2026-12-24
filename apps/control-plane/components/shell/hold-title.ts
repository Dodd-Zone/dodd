/**
 * Writes `title` into the browser's tab and keeps it there. Next writes the server's title late on a first load and again with each new
 * reading of the page: ours is put back then, as long as the address stays. Returns what ends it; `giveBack` also puts back the title that
 * would stand there without ours, because React doesn't write a title again that has not changed for it.
 */
export function holdTitle(title: string): (giveBack?: boolean) => void {
  // Compared with what the browser made of our own words, not with the words: it drops spaces, for one, and an answer to that would never end.
  // null until our first write: a document can be without a title just now, and "" would read as ours already.
  let wrote: string | null = null;
  let theirs = document.title;
  const put = () => {
    if (document.title === wrote) return;
    theirs = document.title;
    document.title = title;
    wrote = document.title;
  };
  put();
  // On the way to another page the title is that page's.
  const at = () => window.location.pathname + window.location.search;
  const here = at();
  // Not only <head> is watched: when the server's title comes after the page's frame, Next streams it into <body>.
  const inTitle = (node: Node) => node.nodeName === "TITLE" || node.parentNode?.nodeName === "TITLE";
  const holdsTitle = (node: Node) => node.nodeName === "TITLE" || (node instanceof Element && node.querySelector("title") !== null);
  const written = new MutationObserver((records) => {
    if (at() === here && records.some((r) => inTitle(r.target) || [...r.addedNodes, ...r.removedNodes].some(holdsTitle))) put();
  });
  written.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  return (giveBack = false) => {
    written.disconnect();
    if (giveBack && document.title === wrote) document.title = theirs;
  };
}
