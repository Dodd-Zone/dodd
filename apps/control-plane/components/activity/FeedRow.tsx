"use client";

// One row of the Feed: clock time, type, what happened, who did it. All of it is one link to the record, if that is still there.
// In a list that is not cut into days (`ago`) the time says how long ago instead, at the end of the row.

import Link from "next/link";
import type { ComponentProps } from "react";
import { Icon, OwnerMark, Row, Status, Tag, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import type { RecordLink } from "@/components/page/record-context";
import type { FeedEvent } from "@/lib/pages/feed";
import { plain, TYPES, WHO, type Part } from "@/lib/pages/feed-words";

export const FEED_LAYOUT = { lead: 140, cells: [68, 24] };

/** The row's link, with the keys and the word of a failed run set apart. A row takes its title as a text only, so they are drawn here. */
function Sentence({ say, children: _, ...link }: ComponentProps<typeof Link> & { say: Part[] }) {
  return (
    <Link {...link} prefetch={false}>
      <span data-part="name" dir="auto">
        {say.map(({ text, as }, i) => as === "failed" ? <Status key={i} kind="failed" label={text} /> : <span key={i} data-as={as}>{text}</span>)}
      </span>
    </Link>
  );
}

function Who({ who, by }: Pick<FeedEvent, "who" | "by">) {
  if (who === "job") return <span className="dodd-owner-mark"><Icon name="clock-play" /><span data-part="label">{WHO.job}</span></span>;
  return who ? <OwnerMark owner={who} /> : <>{by}</>;
}

/** Without a `key` of its own: the list gives it one. `here`: the record opens on this page; the arrow is for one that leads to another. */
export function FeedRow({ event: { id, at, type, say, who, by, href }, ago = false, here, now, timeZone }: { event: FeedEvent; ago?: boolean; here?: RecordLink | null } & RowClock) {
  const away = href && !here ? <Icon key="arrow" name="chevron-right" /> : null;
  const tag = <Tag label={TYPES[type]} kind="kind" />;
  return (
    <Row
      href={here?.href ?? href} selected={here?.selected} title={plain(say)} as={Sentence} linkProps={{ say, "data-event": id, ...here?.linkProps }}
      lead={ago ? tag : <><Time value={at} now={now} timeZone={timeZone} format="time" exact="row" />{tag}</>}
      meta={[who || by ? <Who key="who" who={who} by={by} /> : null, ago ? <Time key="at" value={at} now={Math.max(now, Date.parse(at))} timeZone={timeZone} format="ago" exact="row" /> : away, ...(ago ? [away] : [])]}
    />
  );
}
