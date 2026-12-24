"use client";

// The phone shell (760px and below; app/styles/dodd-phone.css shows it, dodd-rail.css hides the menu): a
// tab bar fixed along the bottom, over the safe area (component sheet 0009,
// frame 0039): Overview, Review with its count, Capture, Work, More (Overview, Work, Capture, More
// without Review). The tab model is lib/nav.ts (phoneTabs), pinned by scripts/nav.selftest.ts.
//
// More (frame 0069, page-specs.md 19.4) is a sheet of the destinations that are not tabs, under the
// menu's names, then Task settings, Search (the palette) and Feedback. A destination's own pages are
// its tabs, and a pack's pages are reached from System > Versions and updates. It is a `Dialog` of
// @dodd/ui: focus stays inside, Escape, Back, the cross or a press beside it closes it, and focus
// returns to the More button. MoreSheet is exported so scripts/components.selftest.ts can render it.

import Link from "next/link";
import { useState } from "react";
import { Dialog } from "@dodd/ui";
import { CountBadge } from "@dodd/ui/count-badge";
import type { IconName } from "@dodd/ui/icons";
import { Icon } from "@dodd/ui/icons/react";
import { moreDestinations, phoneTabs, type DestinationId, type NavDestination } from "@/lib/nav";
import { DESTINATION_ICONS, type RailCount } from "@/components/shell/RailNav";

const TAB_ICONS: Record<string, IconName> = { ...DESTINATION_ICONS, capture: "plus", more: "dots" };

/** What the number beside a row of More counts, by the id of the page that has it. */
const COUNTED: Record<string, (n: number) => string> = {
  waiting: () => "waiting for a decision",
  inbound: () => "waiting in Inbound",
  versions: (n) => (n === 1 ? "release waiting" : "releases waiting"),
};

/** The live counts of a destination's pages, as one number with what it counts; hidden when nothing waits. */
function countOf(d: NavDestination, badges: Record<string, number | null>) {
  const ids = [...new Set([d.id, ...d.children.map((c) => c.id)])].filter((id) => (badges[id] ?? 0) > 0);
  if (!ids.length) return null;
  const count = ids.reduce((sum, id) => sum + (badges[id] ?? 0), 0);
  return <CountBadge count={count} max={99} label={COUNTED[ids[0]!]?.(count) ?? "new"} />;
}

const face = (icon: IconName, label: string, count?: React.ReactNode) => (
  <>
    <Icon name={icon} size={20} />
    <span data-part="label">{label}</span>
    {count}
    <Icon name="chevron-right" size={16} />
  </>
);

export function MoreSheet({
  rows,
  current,
  badges,
  tasks,
  onClose,
  onSearch,
  onFeedback,
}: {
  /** The destinations that are not tabs, in the menu's order. */
  rows: NavDestination[];
  /** The destination the page belongs to. */
  current: string;
  /** Live counts per page id (Inbox, Inbound, Versions and updates); hidden when null or 0. */
  badges: Record<string, number | null>;
  /** Whether the workspace shows Tasks (the Task settings row). */
  tasks: boolean;
  onClose: () => void;
  onSearch: () => void;
  onFeedback: () => void;
}) {
  const then = (open: () => void) => () => {
    onClose();
    open();
  };
  const link = { className: "dodd-focus", "data-part": "row", onClick: onClose };
  const button = { type: "button" as const, className: "dodd-focus", "data-part": "row", "aria-haspopup": "dialog" as const };
  return (
    <Dialog id="more" className="dodd-more" title="More" onClose={onClose}>
      <ul>
        {rows.map((d) => (
          <li key={d.id}>
            {/* As in the menu: a destination with pages marks itself "true", its tab row marks the page. */}
            <Link {...link} href={d.href} aria-current={current === d.id ? (d.children.length ? "true" : "page") : undefined}>
              {face(DESTINATION_ICONS[d.id as DestinationId], d.label, countOf(d, badges))}
            </Link>
          </li>
        ))}
        {tasks ? (
          <li>
            <Link {...link} href="/tasks/settings">
              {face("settings", "Task settings")}
            </Link>
          </li>
        ) : null}
        <li>
          <button {...button} onClick={then(onSearch)}>
            {face("search", "Search")}
          </button>
        </li>
        <li>
          <button {...button} onClick={then(onFeedback)}>
            {face("message", "Feedback")}
          </button>
        </li>
      </ul>
    </Dialog>
  );
}

export function PhoneTabs({
  nav,
  current,
  badges,
  waiting = {},
  counted,
  onCapture,
  onSearch,
  onFeedback,
}: {
  nav: NavDestination[];
  /** The destination the page belongs to. */
  current: string;
  /** Live counts per page id; hidden when null or 0. */
  badges: Record<string, number | null>;
  /** What waits for the owner at a destination, as in the menu. */
  waiting?: Partial<Record<DestinationId, RailCount>>;
  /** Whether the counts have arrived: until then the Review tab keeps the number's room. */
  counted: boolean;
  onCapture: () => void;
  onSearch: () => void;
  onFeedback: () => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const tabs = phoneTabs(nav);
  const tabbedIds = new Set(tabs.filter((t) => t.kind === "page").map((t) => t.id));
  // More reads as current when the page is reached from it: a destination that
  // is not a tab, or a pack page (current "").
  const moreCurrent = !tabbedIds.has(current);

  return (
    <>
      <nav className="dodd-phone-tabs" aria-label="Pages">
        {tabs.map((t) => {
          const count = t.kind === "page" ? waiting[t.id as DestinationId] : undefined;
          const face = (
            <>
              <Icon name={TAB_ICONS[t.id]} size={20} />
              <span data-part="caption">
                <span data-part="label">{t.label}</span>
                {count ? <CountBadge count={count.count} partial={count.partial} max={99} label="waiting for a decision" /> : null}
                {t.id === "review" && !counted ? <span data-part="count-room" aria-hidden="true" /> : null}
              </span>
            </>
          );
          const shared = { className: "dodd-focus", "data-part": "tab" };
          return t.kind === "page" ? (
            <Link key={t.id} {...shared} href={t.href} data-page={t.id} data-current={current === t.id || undefined} aria-current={current === t.id ? "page" : undefined}>
              {face}
            </Link>
          ) : (
            <button
              key={t.id}
              type="button"
              {...shared}
              data-action={t.id}
              data-current={(t.id === "more" && moreCurrent) || undefined}
              // The page is one of those behind it.
              aria-current={t.id === "more" && moreCurrent ? "true" : undefined}
              aria-haspopup={t.id === "more" ? "dialog" : undefined}
              aria-expanded={t.id === "more" ? moreOpen : undefined}
              onClick={() => (t.id === "capture" ? onCapture() : setMoreOpen(true))}
            >
              {face}
            </button>
          );
        })}
      </nav>

      {moreOpen ? (
        <MoreSheet
          rows={moreDestinations(nav)}
          current={current}
          badges={badges}
          tasks={nav.some((d) => d.children.some((c) => c.id === "tasks"))}
          onClose={() => setMoreOpen(false)}
          onSearch={onSearch}
          onFeedback={onFeedback}
        />
      ) : null}
    </>
  );
}
