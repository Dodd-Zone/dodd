import type { ReactNode } from "react";
import { Button } from "@dodd/ui";

/**
 * The frame around a document that somebody else wrote (frames 0064, 0065): a line that says whose it is and how old, with Reload, and the
 * document under it. What the document may do is the business of whoever draws it. Styles: app/styles/dodd-document.css.
 */
export function DocumentFrame({ label, about, onReload, reloading, children }: { label: string; about: ReactNode; onReload: () => void; reloading: boolean; children: ReactNode }) {
  return (
    <section className="dodd-document-frame" aria-label={label}>
      <header>
        <p>{about}</p>
        <Button icon="refresh" busy={reloading} busyLabel="Reloading…" onClick={onReload}>Reload</Button>
      </header>
      {children}
    </section>
  );
}
