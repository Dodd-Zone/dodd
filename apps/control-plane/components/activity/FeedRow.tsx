"use client";

// One row of the Feed: clock time, type, what happened, who did it. All of it is one link to the record, if that is still there.
// In a list that is not cut into days (`ago`) the time says how long ago instead, at the end of the row.

import Link from "next/link";
import type { ComponentProps } from "react";
import { Icon, OwnerMark, Row, Status, Tag, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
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

/** The clock time, with the exact one as the tables show it: when the mouse rests on it, for the keyboard, and as the description of the
 *  row's link. The kit writes "today 09:41"; the day stands above the rows, so feed.css shows only the last five characters. */
const Clock = ({ at, now, timeZone }: { at: string } & RowClock) => <Time value={at} now={Math.max(now, Date.parse(at))} timeZone={timeZone} format="clock" exact="row" />;

/** Without a `key` of its own: the list gives it one. */
export function FeedRow({ event: { id, at, type, say, who, by, href }, ago = false, now, timeZone }: { event: FeedEvent; ago?: boolean } & RowClock) {
  const tag = <Tag label={TYPES[type]} kind="kind" />;
  return (
    <Row
      href={href} title={plain(say)} as={Sentence} linkProps={{ say, "data-event": id }}
      lead={ago ? tag : <><Clock at={at} now={now} timeZone={timeZone} />{tag}</>}
      meta={[who || by ? <Who key="who" who={who} by={by} /> : null, ago ? <Time key="at" value={at} now={Math.max(now, Date.parse(at))} timeZone={timeZone} format="ago" exact="row" /> : href ? <Icon key="arrow" name="chevron-right" /> : null]}
    />
  );
}
