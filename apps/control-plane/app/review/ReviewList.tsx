// One Review register (contract-review.md; frames 0160 layout, 0163, phone 0165 and 0130): a row per
// item with its kind as a tag, its key and title, a status word with a glyph and a colour role (never
// colour alone), where it applies and when. The whole row opens the item (the title link is stretched
// over it), so a phone row is one large target. On a desktop the rows sit under a column header; on a
// phone each row is a card (kind and key, title, detail and status). It imports nothing from the data
// layer, so scripts/review-index.selftest.ts renders it.
import React from "react";
import Link from "next/link";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { FILTER_OF, statusTag, type ReviewItem } from "@/lib/review-index";
import { dateInZone, stampInZone } from "@/lib/zone-time";
import { RoleTag } from "./RoleTag";

/** What kind of record a row is, in words: the frames lead each row with its kind. The two paused items are notices. */
export const KIND_LABEL: Record<ReviewItem["kind"], string> = {
  update: "Knowledge update",
  lesson: "Lesson",
  "lessons-paused": "Notice",
  inbound: "Inbound",
  activation: "Activation",
  "activation-paused": "Notice",
  "activation-receipt": "Activation",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A short time for a register cell that never wraps: "35m", "5h" within a day, "Dec 14" within the year, else the date. The day is the one in
 *  `timeZone` (undefined: the zone this code runs in). */
export function shortWhen(iso: string, now: Date, timeZone?: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso.slice(0, 10);
  const mins = Math.floor((now.getTime() - t) / 60000);
  if (mins >= 0 && mins < 60) return `${Math.max(1, mins)}m`;
  if (mins >= 60 && mins < 24 * 60) return `${Math.floor(mins / 60)}h`;
  const day = dateInZone(t, timeZone);
  return day.slice(0, 4) === dateInZone(now, timeZone).slice(0, 4) ? `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}` : day;
}

export function ReviewList({ items, empty, emptyNote, label, now = new Date(), timeZone, hrefOf, selected, statusHead = "Status" }: {
  items: ReviewItem[];
  empty: string;
  emptyNote?: string;
  label: string;
  now?: Date;
  /** The workspace's. */
  timeZone?: string;
  /** Where a row leads, when not to the item itself (History opens its receipt in the inspector). */
  hrefOf?: (i: ReviewItem) => string;
  /** The key of the row shown in the inspector. */
  selected?: string | null;
  statusHead?: string;
}) {
  if (!items.length) return <EmptyBlock title={empty} className="rv-empty">{emptyNote}</EmptyBlock>;
  return (
    <div className="rv-table">
      <div className="rv-thead" aria-hidden="true">
        <span>Kind</span><span>Item</span><span>{statusHead}</span><span>Where</span><span>When</span>
      </div>
      <ul className="rv-list" aria-label={label}>
        {items.map((i) => (
          <li key={i.key} className="rv-row" data-kind={i.kind} data-item-id={i.key} data-selected={selected === i.key ? "" : undefined}>
            <span className="rv-row-kind"><span className="rv-tag" data-kind={FILTER_OF[i.kind]}>{KIND_LABEL[i.kind]}</span></span>
            {i.ref ? <code className="rv-row-ref">{i.ref}</code> : null}
            <Link href={hrefOf ? hrefOf(i) : i.href} replace={Boolean(hrefOf && selected)} className="rv-row-title" aria-current={selected === i.key ? "true" : undefined}>{i.title}</Link>
            <span className="rv-row-detail">
              {statusTag(i) === i.word ? i.detail : `${i.word} · ${i.detail}`}
              {i.action ? <Link href={i.href} className="rv-row-action">{i.action} →</Link> : null}
            </span>
            <RoleTag role={i.role} glyph={i.glyph} word={statusTag(i)} title={i.word} />
            <span className="rv-row-where">{i.where ?? ""}</span>
            {i.when ? <time className="rv-row-when" dateTime={i.when} title={stampInZone(i.when, timeZone) || i.when}>{shortWhen(i.when, now, timeZone)}</time> : <span className="rv-row-when" />}
          </li>
        ))}
      </ul>
    </div>
  );
}
