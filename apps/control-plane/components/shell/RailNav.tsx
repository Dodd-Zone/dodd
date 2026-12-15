// The rail (v0.53 shell, frame 0149; owner decision Q82): the Dodd mark, the
// six destinations, and the owner and date at the foot. A destination's pages
// are tabs under the top bar (TopBar.tsx DestinationTabs), not rail rows; the
// number keys 1-6 still select the destinations, without key boxes drawn.
// Pure markup, so scripts/components.selftest.ts can pin it: the current
// destination carries aria-current="page" when it is the page (Today,
// Review) and "true" when it holds the page (its tab row marks which).

import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import type { NavDestination } from "@/lib/nav";

/** The Dodd mark: a ring under a bar (the ō of Dōdd). Decorative. */
export function DoddMark({ size = 22 }: { size?: number }) {
  return (
    <svg className="dodd-mark" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true" focusable="false">
      <path d="M7 3.5h10" strokeLinecap="round" />
      <circle cx="12" cy="14" r="6.5" />
    </svg>
  );
}

export function RailNav({
  nav,
  current,
  badges,
  partial,
  owner,
  date,
}: {
  nav: NavDestination[];
  /** The destination the page belongs to ("" for none, e.g. a pack page). */
  current: string;
  /** Live counts per destination id (Review); hidden when null (source failed) or 0. */
  badges: Record<string, number | null>;
  /** Destinations whose count is "at least": part of what it counts could not be read. */
  partial?: Record<string, boolean>;
  /** The workspace owner's name (dodd.config.yaml identity.name). */
  owner: string;
  /** Today's date, once the browser's clock is read ("" before). */
  date: string;
}) {
  return (
    <>
      <Link href="/" className="rail-brand" aria-label="Dōdd workspace, Today">
        <DoddMark />
        <span className="rail-brand-text">
          <span className="rail-wordmark">Dōdd</span>
          <span className="rail-sub">Workspace</span>
        </span>
      </Link>
      <nav className="rail" aria-label="Destinations" id="page-nav">
        {nav.map((d) => {
          const inHere = current === d.id;
          return (
            <Link
              key={d.id}
              href={d.href}
              data-page={d.id}
              className={inHere ? "ri active" : "ri"}
              title={d.num ? `${d.label} (press ${d.num})` : d.label}
              // A destination with pages marks itself "true": its tab row marks the page.
              aria-current={inHere ? (d.children.length ? "true" : "page") : undefined}
            >
              <Icon name={d.icon} />
              <span>{d.label}</span>
              <DestinationBadge n={badges[d.id] ?? null} partial={partial?.[d.id]} />
            </Link>
          );
        })}
      </nav>
      <div className="rail-foot">
        <span className="rail-owner">
          <span className="rail-dot" aria-hidden="true" />
          {owner} · Owner
        </span>
        <span className="rail-date" suppressHydrationWarning>{date}</span>
      </div>
    </>
  );
}

/** The count beside a destination (Review: what needs a decision). The digits are decoration; the sentence is what a screen reader reads. */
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
