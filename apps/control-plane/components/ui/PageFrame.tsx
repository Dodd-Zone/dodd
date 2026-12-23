// Page frame primitives (v0.51 package J, slice J1c): what the 24 redesign
// frames share, so a page adopts them one at a time and no page styles its own.
//
//   PageHeading     the page's title and context line. They are drawn in the
//                   shell's top bar (components/shell/TopBar.tsx, PageTitle),
//                   beside search and Capture; on a phone the bar is the
//                   page header, with Back on a detail page.
//   PageTabs        the tabs of a page whose sections are separate addresses
//                   (?tab=history): links in a <nav>, the current one marked
//                   aria-current. Changing one replaces the history entry, so Back
//                   leaves the page. In-place sections use components/ui/Tabs.
//   RegisterLayout  layout L1, register + inspector (frames 0097, 0113, 0136):
//                   the list, and beside it the Inspector. The Inspector
//                   itself becomes a sheet at 1240px and a full page with Back
//                   at 760px; this sets the two-column grid only while it sits
//                   beside the list, and reads whether it is open from the
//                   Inspector element's own `open` prop.
//
// Server-safe: no hooks here (PageTitle is a client component). Role variables only; no fixed heights (rule 1).
// Styles: app/styles/page-frame.css. Pinned by scripts/page-frame.selftest.ts.

import Link from "next/link";
import { isValidElement, type ReactNode } from "react";
import { PageTitle } from "@/components/shell/TopBar";
import type { Crumb } from "@/components/shell/Trail";
import { TabStrip } from "@/components/ui/TabStrip";

export function PageHeading({
  title,
  sub,
  trail,
}: {
  title: ReactNode;
  /** The context line after the title: what the page holds, or its record key. */
  sub?: ReactNode;
  /** The pages a nested page lies in, outermost first. Drawn above the title; on a phone the last one is where Back goes. */
  trail?: Crumb[];
}) {
  return <PageTitle title={title} sub={sub} trail={trail} />;
}

export interface PageTab {
  id: string;
  label: ReactNode;
  /** The address of this section, query included. */
  href: string;
  /** A count after the label. */
  badge?: ReactNode;
  /** Starts a new group of tabs: a divider before it. */
  group?: boolean;
}

export function PageTabs({ label, tabs, current }: { label: string; tabs: PageTab[]; current: string }) {
  return (
    <TabStrip label={label} className="dodd-tabs pf-tabs" current={current}>
      {tabs.map((t) => (
        <Link key={t.id} replace href={t.href} className="c-tab" aria-current={t.id === current ? "page" : undefined} data-group={t.group || undefined}>
          <span>{t.label}</span>
          {t.badge != null ? <span data-part="count">{t.badge}</span> : null}
        </Link>
      ))}
    </TabStrip>
  );
}

/** An inspector element is open when its `open` prop is true: the layout reads it from the element, so the two cannot disagree. */
const isOpen = (el: ReactNode) => isValidElement(el) && (el.props as { open?: unknown }).open === true;

export function RegisterLayout({
  label,
  list,
  inspector,
}: {
  /** Names the list region. */
  label: string;
  list: ReactNode;
  /** An <Inspector>. On a phone give it closeLabel="Back". */
  inspector?: ReactNode;
}) {
  return (
    <div className="pf-register" data-inspector={isOpen(inspector) ? "" : undefined}>
      <section className="pf-register-list" role="region" aria-label={label} tabIndex={0}>
        {list}
      </section>
      {inspector}
    </div>
  );
}
