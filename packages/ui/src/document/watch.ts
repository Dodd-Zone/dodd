// The browser's half of a document: pictures from other websites, and which code and tables can be scrolled.
import { addressesIn, HELD, heldNames } from './hold.ts';
import { outsideAddress, pictureHtml, type OutsidePictureOptions, type PictureState } from './pictures.ts';

/** A website that has not answered by then counts as failed, so that a picture never loads forever. */
const ANSWER_MS = 30_000;
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;

/** The host this page came from, under the name only the browser knows (a tunnel gives the server another one). */
const isOwn = (url: URL) => url.host === location.host || (url.port === location.port && LOOPBACK.test(url.hostname) && LOOPBACK.test(location.hostname));
/** The whole address when another host would be asked for it. */
function askedElsewhere(address: string): string | null {
  try {
    const url = new URL(address, document.baseURI);
    return /^https?:$/.test(url.protocol) && !isOwn(url) ? url.href : null;
  } catch {
    return null; // not an address: nothing would be asked
  }
}

const optionsOf = ({ dataset: d }: HTMLElement): OutsidePictureOptions => ({
  address: d.address ?? '', description: d.description, title: d.title, place: d.place === 'box' ? 'box' : 'line', named: d.named !== undefined,
});
function made(options: OutsidePictureOptions): HTMLElement {
  const template = document.createElement('template');
  template.innerHTML = pictureHtml(options); // it escapes every text
  return template.content.firstElementChild as HTMLElement;
}

/** Draws another state. The button and the live region stay the same elements: one keeps focus, the other is only so announced. */
function draw(holder: HTMLElement, state: PictureState): void {
  const next = made({ ...optionsOf(holder), state });
  const pairs = ["[data-part='control']", "[data-part='state']"].map((part) => [holder.querySelector(part), next.querySelector(part)] as const);
  for (const [old, fresh] of [[holder, next], [holder.querySelector('.dodd-button'), next.querySelector('.dodd-button')], ...pairs] as const) {
    if (!old || !fresh) continue;
    for (const { name } of [...old.attributes]) if (!fresh.hasAttribute(name)) old.removeAttribute(name);
    for (const { name, value } of fresh.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  }
  for (const [old, fresh] of pairs) if (fresh) old?.replaceChildren(...fresh.childNodes);
}

function imageOf({ address, description, title }: OutsidePictureOptions): HTMLImageElement {
  const img = document.createElement('img');
  img.alt = description?.trim() || `Picture from ${new URL(address).host}`;
  if (title) img.title = title;
  return img;
}

function load(holder: HTMLElement, button: Element): void {
  if (holder.dataset.state === 'loading') return;
  draw(holder, 'loading');
  const options = optionsOf(holder);
  const img = imageOf(options);
  img.className = 'dodd-picture-image dodd-focus';
  img.referrerPolicy = 'no-referrer'; // the website does not learn which page shows it
  img.tabIndex = -1;
  const end = (then: () => void) => () => {
    clearTimeout(timer);
    img.onload = img.onerror = null;
    then();
  };
  const fail = end(() => { img.removeAttribute('src'); draw(holder, 'failed'); });
  const timer = setTimeout(fail, ANSWER_MS);
  img.onerror = fail;
  img.onload = end(() => {
    // The picture takes the focus of the button it replaces, but not from something the reader has moved on to.
    const focus = document.activeElement === button || document.activeElement === document.body;
    holder.replaceWith(img);
    if (focus) img.focus({ preventScroll: true });
  });
  img.src = options.address;
}

/** Puts back what belongs to this host, and a placeholder where a picture of another website stood. */
function replaceHeld(root: HTMLElement): void {
  const outside: [img: HTMLImageElement, options: OutsidePictureOptions][] = [];
  for (const e of root.querySelectorAll<HTMLElement>(heldNames.map((name) => `[${name}]`).join())) {
    for (const name of heldNames) {
      const value = e.getAttribute(name);
      if (value === null) continue;
      const what = name.slice(HELD.length);
      const address = addressesIn(what, value).map(askedElsewhere).find(Boolean);
      if (!address) {
        e.removeAttribute(name);
        e.setAttribute(what, value);
      } else if (e instanceof HTMLImageElement && what === 'src') {
        const link = e.closest('a');
        // Alone on its line: nothing but pictures in its paragraph.
        const box = !link && Boolean(e.parentElement?.matches('p, li, div, figure')) && !e.parentElement?.textContent?.trim();
        outside.push([e, { address, description: e.alt, title: e.title, place: box ? 'box' : 'line' }]);
      }
    }
  }
  for (const [img, options] of outside) {
    const link = img.closest('a');
    if (!link || !root.contains(link)) { img.replaceWith(made(options)); continue; }
    // A button can't stand inside a link: it goes beside it, and the link keeps its text or gets the description.
    const named = !link.textContent?.trim();
    if (named) img.replaceWith(options.description?.trim() || 'Picture');
    else img.remove();
    link.after(made({ ...options, named }));
  }
}

function watchPictures(root: HTMLElement): () => void {
  replaceHeld(root);
  for (const holder of root.querySelectorAll<HTMLElement>('.dodd-picture')) {
    const options = optionsOf(holder);
    if (askedElsewhere(options.address) || !outsideAddress(options.address)) continue;
    const img = imageOf(options);
    img.src = options.address;
    holder.replaceWith(img);
  }
  const onClick = (e: MouseEvent) => {
    const button = (e.target as Element).closest('.dodd-picture button');
    const holder = button?.closest<HTMLElement>('.dodd-picture');
    if (!button || !holder) return;
    e.preventDefault(); // a link left open in the source may still surround it
    load(holder, button);
  };
  root.addEventListener('click', onClick);
  return () => root.removeEventListener('click', onClick);
}

/** Boxes with `tabindex` are a stop for the Tab key only while there is something to scroll. */
export function watchScrollers(boxes: Iterable<HTMLElement>): () => void {
  const watched = new Set<Element>(boxes);
  const fit = (box: HTMLElement) => {
    if (box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight || box === document.activeElement) box.tabIndex = 0;
    else box.removeAttribute('tabindex');
  };
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const box = watched.has(target) ? target as HTMLElement : target.parentElement;
      if (box) fit(box); // what was inside may have been taken out by now
    }
  });
  for (const box of watched as Set<HTMLElement>) {
    fit(box);
    sizes.observe(box);
    if (box.firstElementChild) sizes.observe(box.firstElementChild);
  }
  return () => sizes.disconnect();
}

/** Makes a document in the page work: `Document` calls it, a plain host calls it on the element that holds `documentHtml`. Returns the clean-up. */
export function watchDocument(root: HTMLElement): () => void {
  const ends = [watchPictures(root), watchScrollers(root.querySelectorAll<HTMLElement>('pre, [data-part="table"]'))];
  return () => { for (const end of ends) end(); };
}
