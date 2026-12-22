// Pictures from other websites in rendered Markdown load only after a click. Asking for a picture tells
// its website that the note was opened, when, and from where, so opening a note asks for none.
//
// Two halves, both without dependencies:
//   server   outsideAddress() finds such an address and placeholderHtml() draws what stands in for the
//            picture. lib/marked-safe.ts calls them while it renders. The address waits in a data
//            attribute, where no browser (its preloader included) looks for something to fetch.
//   browser  watchPictures() on the element that holds the HTML: one listener, because the HTML arrives
//            through innerHTML and an inline handler is refused by the page's policy (lib/csp.ts).
//            components/ui/RenderedMarkdown.tsx calls it.
//
// The dashboard's own host counts as the owner's: only the browser knows that name (a tunnel gives the
// server another one), so watchPictures() puts those pictures back by itself.
// Pinned by scripts/outside-pictures.selftest.ts and e2e/specs/25-outside-pictures.spec.mjs.

export interface OutsidePicture {
  /** The whole address, as the browser will ask for it. */
  address: string;
  description: string;
  title?: string | null;
  /** The link beside it says the description already, so the button does not. */
  named?: boolean;
  /** `box`: the picture stands alone on its line. `line`: it is part of a line of text, or beside its link. */
  place: "box" | "line";
}

const HERE = "here.invalid";

/** The whole address when a browser would ask another host for it, else null. The browser's own parser
 *  decides, for a page on https and one on http, so `//host`, `\\host` and `https:host` count too. */
export function outsideAddress(address: string): string | null {
  for (const scheme of ["https", "http"]) {
    try {
      const url = new URL(address, `${scheme}://${HERE}/`);
      if (/^https?:$/.test(url.protocol) && url.host !== HERE) return url.href;
    } catch {
      /* not an address: nothing would be asked */
    }
  }
  return null;
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** The author's words: an entity they wrote stays one, as in every other text `marked` writes. */
const escapeWords = (s: string) => escape(s).replace(/&amp;(#\d{1,7};|#[xX][0-9a-fA-F]{1,6};|\w+;)/g, "&$1");

/** What stands in for the picture: spans and a button, so it is valid inside a paragraph. */
export function placeholderHtml({ address, description, title, place, named }: OutsidePicture): string {
  const site = escape(new URL(address).host);
  const name = escapeWords(description);
  const data = `data-place="${place}" data-address="${escape(address)}" data-description="${name}"${title ? ` data-title="${escapeWords(title)}"` : ""}`;
  const state = '<span data-part="state" role="status"></span>';
  const button = (label: string, text: string) => `<button type="button" class="c-btn" aria-label="${label}">${text}</button>`;
  if (place === "box") {
    return `<span class="outside-picture" ${data}><span data-part="name">${name || "Picture"}</span><span data-part="site">From ${site}</span>${button(`Load picture from ${site}`, "Load picture")}${state}</span>`;
  }
  // The words on the button are part of its name, so it can be reached by saying them.
  const more = name && !named ? name : "";
  return `<span class="outside-picture" ${data}>${button(`Load picture from ${site}${more && `: ${more}`}`, `<span><span data-part="site">Picture from ${site}${more && ":"}</span>${more && ` ${more}`}</span>`)}${state}</span>`;
}

const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;
/** The host this page came from, under the name the browser knows it by. */
const isOwn = (url: URL) => url.host === location.host || (url.port === location.port && LOOPBACK.test(url.hostname) && LOOPBACK.test(location.hostname));

function pictureFor(holder: HTMLElement): HTMLImageElement {
  const img = document.createElement("img");
  img.alt = holder.dataset.description ?? "";
  img.referrerPolicy = "no-referrer"; // the other website doesn't learn the dashboard's address
  if (holder.dataset.title) img.title = holder.dataset.title;
  return img;
}

function load(holder: HTMLElement, button: HTMLButtonElement): void {
  if (button.getAttribute("aria-busy") === "true") return; // asked already
  const state = holder.querySelector<HTMLElement>('[data-part="state"]');
  button.setAttribute("aria-busy", "true");
  if (state) state.textContent = "";
  const img = pictureFor(holder);
  img.className = "outside-picture-image";
  img.tabIndex = -1;
  img.onload = () => {
    // The picture takes the focus of the button it replaces, but not from something the reader has moved on to.
    const focus = document.activeElement === button || document.activeElement === document.body;
    holder.replaceWith(img);
    if (focus) img.focus({ preventScroll: true });
  };
  img.onerror = () => {
    button.removeAttribute("aria-busy");
    if (state) state.textContent = "Picture could not be loaded";
  };
  img.src = holder.dataset.address ?? "";
}

/** Makes the placeholders inside `root` work. Returns the clean-up. */
export function watchPictures(root: HTMLElement): () => void {
  for (const holder of root.querySelectorAll<HTMLElement>(".outside-picture[data-address]")) {
    const address = holder.dataset.address ?? "";
    if (!isOwn(new URL(address))) continue;
    const img = pictureFor(holder);
    img.src = address;
    holder.replaceWith(img);
  }
  const onClick = (e: MouseEvent) => {
    const button = (e.target as Element).closest<HTMLButtonElement>(".outside-picture button");
    const holder = button?.closest<HTMLElement>(".outside-picture");
    if (!button || !holder) return;
    e.preventDefault(); // a link left open in the source may still surround the button
    load(holder, button);
  };
  root.addEventListener("click", onClick);
  return () => root.removeEventListener("click", onClick);
}
