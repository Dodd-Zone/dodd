// The location trail above a nested page's title (component sheet 0009, part 4): the pages it lies in, outermost
// first, each a link; the title under it is the last level. In a narrow window everything after the second page
// gives way to "…" for the eye; a screen reader still hears it, and the keyboard shows it. Where the page itself draws the title, `current` is
// the last level. A page with a trail shows no destination tabs. On a phone Back takes its place (TopBar.tsx). Styles: app/styles/dodd-topbar.css.

import Link from "next/link";
import { Icon } from "@dodd/ui/icons/react";
import { useTruncatedTitle } from "@/components/shell/use-truncated-title";

export interface Crumb {
  label: string;
  href: string;
}

function Level({ label, href }: Crumb) {
  const ref = useTruncatedTitle<HTMLAnchorElement>(label);
  return <Link ref={ref} href={href} className="dodd-focus">{label}</Link>;
}

export function Trail({ crumbs, current }: { crumbs: Crumb[]; current?: string }) {
  const last = crumbs.length - 1;
  const here = useTruncatedTitle<HTMLSpanElement>(current ?? "");
  return (
    <nav className="dodd-trail" aria-label="Location">
      <ol>
        {crumbs.map((c, i) => (
          <li key={c.href} data-part={i > 1 ? "middle" : undefined}>
            <Level {...c} />
            {i < last || current ? <Icon name="chevron-right" /> : null}
          </li>
        ))}
        {last > 1 ? <li data-part="more" aria-hidden="true">…{current ? <Icon name="chevron-right" /> : null}</li> : null}
        {current ? <li data-part="current"><span ref={here} aria-current="page">{current}</span></li> : null}
      </ol>
    </nav>
  );
}
