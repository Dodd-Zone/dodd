// The menu (component sheet 0009, frame 0066): the Dodd mark, the seven
// destinations, and the footer with the collapse button, the owner's name and
// the instance. A destination's pages are tabs under the top bar (TopBar.tsx
// DestinationTabs), not menu rows. The number keys 1-7 select the destinations.
// Expanded 208px, collapsed 64px: the words are then hidden from the eye only,
// so every entry keeps its accessible name, and a tooltip shows it.
// Built from @dodd/ui parts and tokens; its own rules are app/styles/dodd-rail.css.
// Pure markup with the state passed in, so scripts/components.selftest.ts can pin it: the current
// destination carries aria-current="page" when it is the page (Today,
// Review) and "true" when it holds the page (its tab row marks which).

import Link from "next/link";
import type { ReactElement } from "react";
import { Button } from "@dodd/ui/button";
import { CountBadge } from "@dodd/ui/count-badge";
import type { IconName } from "@dodd/ui/icons";
import { Icon } from "@dodd/ui/icons/react";
import { Tooltip } from "@dodd/ui/tooltip";
import type { DestinationId, NavDestination } from "@/lib/nav";

const ICONS: Record<DestinationId, IconName> = {
  today: "layout-dashboard",
  review: "clipboard-search",
  projects: "folders",
  work: "briefcase",
  knowledge: "books",
  activity: "activity",
  system: "server",
};

export interface RailOwner {
  /** dodd.config.yaml identity.name and identity.initials. */
  name: string;
  initials: string;
  /** dodd.config.yaml instance.name; null leaves the line out. */
  instance: string | null;
}

/** What waits at a destination. `count: null` means it could not be read, which shows as "–", never as nothing. */
export interface RailCount {
  count: number | null;
  /** Part of what it counts could not be read: "12+". */
  partial: boolean;
}

/** The Dodd mark: a platinum ring under a short emerald macron (the ō of Dōdd). The shape is the master mark's; app/icon.svg draws it on a tile. Decorative. */
export function DoddMark({ size = 32 }: { size?: number }) {
  return (
    <svg className="dodd-mark" width={size} height={size} viewBox="0 0 96 96" fill="none" aria-hidden="true" focusable="false">
      <circle cx="48" cy="54" r="25" stroke="var(--brand-color-primary)" strokeWidth="10" />
      <line x1="35.5" y1="14" x2="60.5" y2="14" stroke="var(--brand-color-accent)" strokeWidth="8" strokeLinecap="square" />
    </svg>
  );
}

/** In the collapsed menu, the tooltip that shows a name the eye can't see. */
const named = (collapsed: boolean, text: string, control: ReactElement) => (collapsed ? <Tooltip text={text} side="right">{control}</Tooltip> : control);

export function RailNav({
  nav,
  current,
  counts = {},
  owner,
  collapsed = false,
  onCollapse,
}: {
  nav: NavDestination[];
  /** The destination the page belongs to ("" for none, e.g. a pack page). */
  current: string;
  counts?: Partial<Record<DestinationId, RailCount>>;
  owner: RailOwner;
  collapsed?: boolean;
  onCollapse: (collapsed: boolean) => void;
}) {
  const instance = owner.instance ? `Instance: ${owner.instance}` : null;
  return (
    // Labelled: pages with their own complementary region would otherwise have two unnamed ones (axe landmark-unique).
    <aside className="dodd-rail" data-state={collapsed ? "collapsed" : "expanded"} aria-label="Navigation">
      <Link href="/" className="dodd-focus" data-part="brand" aria-label="Dōdd workspace, Today">
        <DoddMark size={collapsed ? 24 : 32} />
        <span data-part="lockup">
          <span data-part="wordmark">Dōdd</span>
          <span data-part="sub">Workspace</span>
        </span>
      </Link>
      <nav aria-label="Destinations" id="page-nav">
        <ul>
          {nav.map((d) => {
            const inHere = current === d.id;
            const count = counts[d.group];
            return (
              <li key={d.id}>
                {named(
                  collapsed,
                  d.label,
                  <Link
                    href={d.href}
                    className="dodd-focus"
                    data-part="entry"
                    data-page={d.id}
                    aria-keyshortcuts={d.num || undefined}
                    // A destination with pages marks itself "true": its tab row marks the page.
                    aria-current={inHere ? (d.children.length ? "true" : "page") : undefined}
                  >
                    <Icon name={ICONS[d.group]} size={20} />
                    <span data-part="label">{d.label}</span>
                    {count ? <CountBadge count={count.count} partial={count.partial} max={collapsed ? 99 : undefined} label="waiting for a decision" /> : null}
                  </Link>,
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <div data-part="footer">
        <Button
          variant="quiet"
          icon={collapsed ? "chevron-right" : "chevron-left"}
          label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          aria-controls="page-nav"
          onClick={() => onCollapse(!collapsed)}
        />
        <div data-part="owner">
          {collapsed ? (
            named(true, [owner.name, instance].filter(Boolean).join(" · "), <span data-part="initials" role="img" aria-label={[owner.name, instance].filter(Boolean).join(", ")}>{owner.initials.toUpperCase()}</span>)
          ) : (
            <>
              <span data-part="owner-name">{owner.name}</span>
              {instance ? <span data-part="instance">{instance}</span> : null}
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

/** The count on a phone tab (Review: what needs a decision); the menu uses CountBadge. The digits are decoration; the sentence is what a screen reader reads. */
export function DestinationBadge({ n, partial }: { n: number | null; partial?: boolean }) {
  if (n == null || n <= 0) return null;
  // A partial count is "at least": the plus sign says so on screen, the words say so to a screen reader.
  const shown = n > 99 ? "99+" : partial ? `${n}+` : String(n);
  return (
    <>
      <span className="nav-badge" aria-hidden="true">{shown}</span>
      <span className="sr-only">, {partial ? "at least " : ""}{n} waiting for a decision</span>
    </>
  );
}
