// The location trail above a nested page's title (component sheet 0009, part 4): the pages it lies in, outermost
// first, each a link; the title under it is the last level. In a narrow window everything after the second page
// gives way to "…". A page with a trail shows no destination tabs. On a phone Back takes its place (TopBar.tsx). Styles: app/styles/dodd-topbar.css.

import Link from "next/link";
import { Icon } from "@dodd/ui/icons/react";

export interface Crumb {
  label: string;
  href: string;
}

export function Trail({ crumbs }: { crumbs: Crumb[] }) {
  const last = crumbs.length - 1;
  return (
    <nav className="dodd-trail" aria-label="Location">
      <ol>
        {crumbs.map((c, i) => (
          <li key={c.href} data-part={i > 1 ? "middle" : undefined}>
            <Link href={c.href} className="dodd-focus">{c.label}</Link>
            {i < last ? <Icon name="chevron-right" /> : null}
          </li>
        ))}
        {last > 1 ? <li data-part="more">…</li> : null}
      </ol>
    </nav>
  );
}
