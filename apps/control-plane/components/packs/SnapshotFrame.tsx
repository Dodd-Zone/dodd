"use client";

// The document that a pack wrote. It can run nothing (lib/snapshot-document.ts), so this page asks how tall it is, by the rule of a project's
// own report (packages/view-kit/height.js), and follows its links. Pinned by e2e/specs/42-pack-pages.spec.mjs.

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useReducer, useRef } from "react";
import { watchHeight } from "@dodd/view-kit/height";
import { snapshotDocument, snapshotLink, SNAPSHOT_SANDBOX } from "@/lib/snapshot-document";

const OWN = "about:srcdoc";

/** An element of the document can have the name of something that a document has: `<img name="URL">` stands for `document.URL` then, but not here. */
const plain = (doc: Document): Document =>
  new Proxy(doc, {
    get(_, key) {
      const value: unknown = Reflect.get(Document.prototype, key, doc);
      return typeof value === "function" ? value.bind(doc) : value;
    },
  });

/**
 * The address of the link that was pressed; undefined for a press on anything else. A link can stand in a picture (SVG) or a formula, too.
 * Null for a link in a picture that has none written: an animation can give it one, which only the browser knows. In the text a link without an
 * address is a mark for a place, and a fold or a field can stand in it.
 * Null as well for a part that a picture draws with `use`, if a picture has links: a press on it stays on the page.
 */
function linkOf(e: Event, doc: Document): string | null | undefined {
  let link: null | undefined;
  for (const at of e.composedPath() as Element[]) {
    if (at.nodeType !== 1) continue;
    if (at.localName === "use" && doc.querySelector("svg a")) link = null;
    const named = at.localName === "a" || at.localName === "area";
    if (!named && at.namespaceURI !== "http://www.w3.org/1998/Math/MathML") continue;
    const href = at.getAttribute("href") ?? at.getAttributeNS("http://www.w3.org/1999/xlink", "href");
    if (href !== null) return href;
    if (named && at.namespaceURI === "http://www.w3.org/2000/svg") link = null;
  }
  return link;
}

function placeIn(doc: Document, address: string): Element | undefined {
  let name = address;
  try {
    name = decodeURIComponent(address);
  } catch {
    /* as it is written */
  }
  return doc.getElementById(name) ?? doc.getElementsByName(name)[0] ?? (/^(top)?$/i.test(name) ? doc.documentElement : undefined);
}

/** Give it a `key` of the snapshot's time: a new document in the same frame would be a step of its own for Back. */
export function SnapshotFrame({ title, html }: { title: string; html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const router = useRouter();
  const [turn, again] = useReducer((n: number) => n + 1, 0);
  const text = useMemo(() => snapshotDocument(html), [html]);

  useEffect(() => {
    const el = frame.current!;
    const now = () => el.contentDocument && plain(el.contentDocument);
    let end = () => {};
    const begin = () => {
      end();
      const doc = now();
      // It left for another address all the same: its own document once more.
      if (doc?.URL !== OWN) return turn < 3 ? again() : undefined;
      const press = (e: MouseEvent) => {
        const link = e.button === 2 ? undefined : linkOf(e, doc); // the right button opens the browser's own menu
        if (link === undefined) return;
        e.preventDefault();
        const to = link === null ? null : snapshotLink(link, window.location.href);
        if (to?.kind === "place") placeIn(doc, to.to)?.scrollIntoView();
        else if (to?.kind === "website" || (to && (e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey))) window.open(to.to, "_blank", "noopener,noreferrer");
        else if (to) router.push(to.to);
      };
      for (const type of ["click", "auxclick"] as const) doc.addEventListener(type, press, true);
      // One that uses its window has the height that the styles give the frame, and scrolls inside.
      const say = (height: number, fills: boolean) => { el.style.height = fills ? "" : `${Math.max(120, height)}px`; };
      let still = () => {};
      try {
        still = watchHeight(el.contentWindow!, doc, say);
      } catch {
        say(0, true); // an element with a name that the rule asks for
      }
      end = () => {
        still();
        for (const type of ["click", "auxclick"] as const) doc.removeEventListener(type, press, true);
      };
    };
    el.addEventListener("load", begin);
    // The page's own HTML has the frame already, so it may have been there before this.
    const there = now();
    if (there?.URL === OWN && there.readyState === "complete") begin();
    return () => {
      el.removeEventListener("load", begin);
      end();
    };
  }, [text, turn, router]);

  return <iframe key={turn} ref={frame} title={title} sandbox={SNAPSHOT_SANDBOX} referrerPolicy="no-referrer" srcDoc={text} />;
}
