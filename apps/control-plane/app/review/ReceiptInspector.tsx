"use client";

// A History row's receipt in the shared Inspector (frame 0163; phone 0130 as the detail sheet): the
// outcome, where and when, and the way to the full review page, which holds the per-file outcomes. It
// has no committing action: History is read-only.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Inspector } from "@/components/ui/Inspector";
import { closeDetail } from "@/lib/use-detail-param";
import type { ReviewItem } from "@/lib/review-index";
import { stampInZone } from "@/lib/zone-time";
import { RoleTag } from "./RoleTag";

export function ReceiptInspector({ item, kindLabel, timeZone }: { item: ReviewItem; kindLabel: string; open: true; timeZone?: string }) {
  const router = useRouter();
  return (
    <Inspector
      title={item.title}
      meta={<>{item.ref ? <>{item.ref} · </> : null}{kindLabel}</>}
      open
      onClose={() => closeDetail(router, ["item"])}
      closeLabel="Back"
      actions={<Link href={item.href} className="c-btn c-btn--secondary rv-open">Open the review page</Link>}
    >
      <p className="rv-receipt-state"><RoleTag role={item.role} glyph={item.glyph} word={item.word} /></p>
      <dl className="rv-facts-list">
        {item.where ? <div><dt>Where</dt><dd>{item.where}</dd></div> : null}
        {item.when ? <div><dt>When</dt><dd><time dateTime={item.when}>{stampInZone(item.when, timeZone) || item.when}</time></dd></div> : null}
        <div><dt>Record</dt><dd>{item.detail}</dd></div>
      </dl>
      <p className="rv-receipt-note">History is read-only: nothing can be undone or retried from here. The review page shows the outcome of every file.</p>
    </Inspector>
  );
}
