"use client";

// The phone shell (760px and below; app/styles/dodd-phone.css shows it, dodd-rail.css hides the menu): a
// tab bar fixed along the bottom, over the safe area (component sheet 0009,
// frame 0039), and the More sheet: Overview, Review with
// its count, Capture, Work, More (Overview, Work, Capture, More without Review). The tab and More model is lib/nav.ts
// (phoneTabs, moreSections), pinned by scripts/nav.selftest.ts.
//
// More (frame 0186) starts with the actions a phone would otherwise lose,
// Search (the palette), Refresh and Feedback, then the pages of Knowledge, Activity and
// System, then each installed pack's pages (rule N2), then Work's Task
// settings; at the foot, the workspace counts and the owner with the date. It is a modal: focus
// stays inside, Escape, Back or the backdrop closes it, and focus returns to the More
// button (lib/use-modal-focus.ts). MoreSheet is exported so
// scripts/components.selftest.ts can render it open.

import Link from "next/link";
import { useState } from "react";
import { useCloseRequest } from "@dodd/ui";
import { Button } from "@dodd/ui/button";
import { CountBadge } from "@dodd/ui/count-badge";
import type { IconName } from "@dodd/ui/icons";
import { Icon as TabIcon } from "@dodd/ui/icons/react";
import { Icon } from "@/components/ui/Icon";
import { moreSections, phoneTabs, type DestinationId, type MoreSection, type NavDestination } from "@/lib/nav";
import { useModalFocus } from "@/lib/use-modal-focus";
import { DESTINATION_ICONS, type RailCount } from "@/components/shell/RailNav";

const TAB_ICONS: Record<string, IconName> = { ...DESTINATION_ICONS, capture: "plus", more: "dots" };

export interface PhonePackGroup {
  id: string;
  label: string;
  pages: { id: string; label: string; href: string }[];
}

interface Common {
  /** The destination the page belongs to. */
  current: string;
  /** The page inside it, when there is one. */
  currentPage: string;
  /** Live counts per page id (Inbox, Inbound, Versions and updates); hidden when null or 0. */
  badges: Record<string, number | null>;
  packs: PhonePackGroup[];
  /** The workspace owner's name (identity card). */
  owner: string;
  /** Today's date ("" until the browser's clock is read). */
  date: string;
  /** The workspace counts at the foot of More (null: not arrived yet; a null count: the source could not be read). */
  counts: { unreadReports: number | null; activeMissions: number | null } | null;
}

/** What the number beside a page of More counts, by the page's id. */
const COUNTED: Record<string, (n: number) => string> = {
  waiting: () => "waiting for a decision",
  inbound: () => "waiting in Inbound",
  versions: (n) => (n === 1 ? "release waiting" : "releases waiting"),
};

const count = (n: number | null, one: string, many: string) => (n == null ? `? ${many}` : `${n} ${n === 1 ? one : many}`);

export function MoreSheet({
  sections,
  current,
  currentPage,
  badges,
  packs,
  owner,
  date,
  counts,
  tasks,
  onClose,
  onSearch,
  onRefresh,
  onFeedback,
  sheetRef,
}: Common & {
  /** Whether the workspace shows Tasks (Work's Task settings row). */
  tasks: boolean;
  sections: MoreSection[];
  onClose: () => void;
  onSearch: () => void;
  onRefresh: () => void;
  onFeedback: () => void;
  sheetRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={sheetRef}
      className="modal-backdrop phone-more-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="phone-more-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="phone-more">
        <div className="phone-more-grip" aria-hidden="true" />
        <div className="phone-more-head">
          <h2 id="phone-more-title">More</h2>
          <button type="button" className="phone-more-close" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="phone-more-actions">
          <button
            type="button"
            className="phone-more-row"
            onClick={() => {
              onClose();
              onSearch();
            }}
          >
            <Icon name="search" />
            <span>Search, jump or run a command</span>
          </button>
          <button
            type="button"
            className="phone-more-row"
            onClick={() => {
              onClose();
              onRefresh();
            }}
          >
            <Icon name="refresh" />
            <span>Refresh this page</span>
          </button>
          <Button
            className="dodd-more-feedback"
            variant="quiet"
            icon="message"
            aria-haspopup="dialog"
            onClick={() => {
              onClose();
              onFeedback();
            }}
          >
            Feedback
          </Button>
        </div>
        {sections.map((s) => (
          <section key={s.id} aria-label={s.label}>
            <h3>{s.label}</h3>
            <ul>
              {s.entries.map((e) => {
                const here = e.num ? current === e.id && !currentPage : currentPage === e.id;
                const n = badges[e.id];
                return (
                  <li key={e.id}>
                    <Link href={e.href} className="phone-more-row" aria-current={here ? "page" : undefined} onClick={onClose}>
                      <Icon name={e.icon} />
                      <span>{e.label}</span>
                      {n != null && n > 0 ? (
                        <span className="nav-badge" title={`${n}`}>
                          <span aria-hidden="true">{n > 99 ? "99+" : n}</span>
                          <span className="sr-only">{`${n} ${COUNTED[e.id]?.(n) ?? "new"}`}</span>
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {packs.length ? (
          <section aria-labelledby="phone-more-packs">
            <h3 id="phone-more-packs">Installed packs</h3>
            <ul>
              {packs.flatMap((pk) => {
                // A pack's own pages, or its About page when it has none; the pack's id under each.
                const own = pk.pages.filter((p) => p.id !== "about");
                const rows = own.length ? own : [{ id: "about", label: pk.label, href: `/system?tab=versions&pack=${pk.id}` }];
                return rows.map((p) => (
                  <li key={`${pk.id}/${p.id}`}>
                    <Link href={p.href} className="phone-more-row phone-more-pack" onClick={onClose}>
                      <Icon name="layers" />
                      <span className="phone-more-two">
                        <span className="phone-more-page-label">{p.label}</span>
                        <span className="phone-more-pack-id" title={pk.label}>{pk.id}</span>
                      </span>
                    </Link>
                  </li>
                ));
              })}
            </ul>
          </section>
        ) : null}
        {tasks ? (
          <section aria-label="Work">
            <h3>Work</h3>
            <ul>
              <li>
                <Link href="/tasks/settings" className="phone-more-row" onClick={onClose}>
                  <Icon name="tool" />
                  <span>Task settings</span>
                </Link>
              </li>
            </ul>
          </section>
        ) : null}
        <div className="phone-more-foot">
          {/* Before the counts arrive the line is empty but keeps its height. */}
          <span>
            {counts ? `${count(counts.unreadReports, "unread report", "unread reports")} · ${count(counts.activeMissions, "active mission", "active missions")}` : "\u00a0"}
          </span>
          <span className="dodd-more-owner">
            <span className="dodd-more-dot" aria-hidden="true" />
            <span suppressHydrationWarning>
              {owner} · Owner{date ? ` · ${date}` : ""}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

export function PhoneTabs({
  nav,
  current,
  currentPage,
  badges,
  waiting = {},
  packs,
  owner,
  date,
  counts,
  onCapture,
  onSearch,
  onRefresh,
  onFeedback,
}: Common & {
  nav: NavDestination[];
  /** What waits for the owner at a destination, as in the menu. */
  waiting?: Partial<Record<DestinationId, RailCount>>;
  onCapture: () => void;
  onSearch: () => void;
  onRefresh: () => void;
  onFeedback: () => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const sheetRef = useModalFocus<HTMLDivElement>(moreOpen, () => setMoreOpen(false));
  useCloseRequest(moreOpen, () => setMoreOpen(false));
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
              <TabIcon name={TAB_ICONS[t.id]} size={20} />
              <span data-part="caption">
                <span data-part="label">{t.label}</span>
                {count ? <CountBadge count={count.count} partial={count.partial} max={99} label="waiting for a decision" /> : null}
                {t.id === "review" && !counts ? <span data-part="count-room" aria-hidden="true" /> : null}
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
          sheetRef={sheetRef}
          sections={moreSections(nav)}
          current={current}
          currentPage={currentPage}
          badges={badges}
          packs={packs}
          owner={owner}
          date={date}
          counts={counts}
          tasks={nav.some((d) => d.children.some((c) => c.id === "tasks"))}
          onClose={() => setMoreOpen(false)}
          onSearch={onSearch}
          onRefresh={onRefresh}
          onFeedback={onFeedback}
        />
      ) : null}
    </>
  );
}
