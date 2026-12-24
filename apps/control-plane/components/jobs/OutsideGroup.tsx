"use client";

// The schedules that Claude Code, Codex and T3 keep themselves, at the end of the Jobs list: one group for each tool, a row for each schedule,
// and an alert in the group of a tool that can't be read. Dodd doesn't own them, so nothing here switches or starts one. What they say is
// lib/outside-rows.ts. Pinned by scripts/jobs-outside.selftest.ts and e2e/specs/33-jobs-outside.spec.mjs.

import { InlineAlert, Row, Status, Tag, Time, type InlineAlertProps } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import { outsideNext, outsideWhen, TOOL_NAMES, unreadWords, type OutsideRow, type UnreadTool } from "@/lib/outside-rows";

export const outsideStatus = ({ on }: Pick<OutsideRow, "on">) => (on ? ({ kind: "active", label: "On" } as const) : ({ kind: "off", label: "Off" } as const));

/** When it runs next, for the row and the panel. */
export function OutsideNext({ job, clock, exact }: { job: Pick<OutsideRow, "on" | "nextRun">; clock: RowClock; exact: true | "row" }) {
  const next = outsideNext(job, clock.now);
  return typeof next === "number" ? <Time value={next} {...clock} format="clock" exact={exact} /> : next;
}

export function OutsideJobRow({ job, clock, link }: { job: OutsideRow; clock: RowClock; link: Partial<Parameters<typeof Row>[0]> }) {
  const next = outsideNext(job, clock.now);
  return (
    <Row
      {...link} className="dodd-job" title={job.name}
      tags={<Tag kind="runner" label={TOOL_NAMES[job.tool]} className="dodd-job-agent" />}
      meta={[
        <Status key="status" {...outsideStatus(job)} />,
        outsideWhen(job, clock),
        next === null ? null : <OutsideNext key="next" job={job} clock={clock} exact="row" />,
        job.editIn,
      ]}
    />
  );
}

/** Under the header of the tool's group, above the schedules that could be read. */
export const UnreadToolAlert = ({ unread, ...alert }: { unread: UnreadTool } & Pick<InlineAlertProps, "onRetry" | "retrying" | "focusAfter">) => (
  <InlineAlert tone="warning" text={unreadWords(unread)} {...alert} />
);
