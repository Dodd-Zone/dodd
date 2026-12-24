// The Inbound source tabs (frame 0159): one joined segmented control, a tab per installed source with its
// count, and on its right how fresh the open source is. The tabs are links, so a source stays addressable
// (?tab=), and one takes the place of the other in the history, so Back leaves the page. Server-safe: no hooks. Styles: app/styles/inbound.css.

import Link from "next/link";
import type { ReactNode } from "react";

/** `count` is text: a number, "N+" for a partial read, or "could not read" (countLabel in lib/data/inbound.ts). */
export interface SourceSwitchTab { id: string; label: string; count: string }

export function SourceSwitch({ tabs, current, tone, children }: { tabs: SourceSwitchTab[]; current: string; tone?: "warn"; children?: ReactNode }) {
  return (
    <div className="ib-sources">
      <nav aria-label="Inbound sources" className="ib-seg">
        {tabs.map((t) => (
          <Link key={t.id} href={`/inbound?tab=${encodeURIComponent(t.id)}`} aria-current={t.id === current ? "page" : undefined} replace>
            {t.label}
            <span className="ib-seg-count">{t.count}</span>
          </Link>
        ))}
      </nav>
      {children ? <p className="ib-fresh" data-tone={tone}>{children}</p> : null}
    </div>
  );
}
