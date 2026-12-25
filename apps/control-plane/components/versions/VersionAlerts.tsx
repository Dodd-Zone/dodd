"use client";

// Above the rows: an update that waits or runs, and what went wrong with the last one, the last check or a pack.

import Link from "next/link";
import { Fragment } from "react";
import { Button, CodeBlock, InlineAlert, TextLink } from "@dodd/ui";
import type { VersionsPage } from "@/lib/pages/versions";
import type { VersionRow } from "@/lib/version-rows";
import { workInWords } from "@/lib/version-history";
import type { useReleaseCheck } from "./use-release-check";
import type { Update } from "./use-update";

const CHECK_JOB = "/system?job=release-check";

/** Why it is not known whether these are up to date, for the rows that no check answers for. */
function notKnownWords(rows: VersionRow[]): string {
  if (rows.every((r) => r.unchecked === "never")) return "Releases have not been checked yet, so it is not known whether a newer one is out.";
  const names = rows.length < 3 ? rows.map((r) => r.name).join(" and ") : `${rows.length} of them`;
  return `The last release check does not tell whether ${names} ${rows.length === 1 ? "is" : "are"} up to date.`;
}

/** "Dodd core 0.65.0", "Dodd core 0.65.0 and backups 1.5.0", "Dodd core 0.65.0 and 2 pack updates". */
function whatWaits(waiting: string[]): string {
  if (waiting.length < 3) return waiting.join(" and ");
  const core = waiting.find((w) => w.startsWith("Dodd core "));
  return core ? `${core} and ${waiting.length - 1} pack updates` : `${waiting.length} pack updates`;
}

export function VersionAlerts({ install, rows, waiting, update, check }: { install: NonNullable<VersionsPage["install"]>; rows: VersionRow[]; waiting: string[]; update: Update; check: ReturnType<typeof useReleaseCheck> }) {
  const checkNow = <Button busy={check.running} busyLabel="Checking…" onClick={() => void check.start()}>Check now</Button>;
  /** The alert of a check that could not reach a repository has the button already. */
  const offered = install.alerts.some((a) => a.key === "check");
  const failed = check.run?.status === "failed" && !check.running;
  /** The alert of a repository that was not reached speaks for its rows; the others are named all the same. */
  const unchecked = rows.filter((r) => r.unchecked && !(offered && r.unchecked === "unreached"));
  /** One "Check now": on the alert of what went wrong with the check, where there is one. */
  const elsewhere = offered || failed || check.stuck;
  const job = <TextLink as={Link} href={CHECK_JOB} kind="filter" label="Open the job" />;
  // The only button that updates: one press takes the core and every pack. Its name says all of it.
  const now = (
    <Button variant="primary" aria-label={`Update now: ${waiting.join(", ")}`} busy={update.step !== "idle"} busyLabel={update.one ? "Update now" : update.step === "checking" ? "Checking…" : update.step === "starting" ? "Updating…" : "Update now"} onClick={() => void update.update()}>Update now</Button>
  );
  return (
    <>
      {install.staging ? <InlineAlert tone="info" text="This is the staging dashboard: the development copy of the core on a copy of the workspace. Updates are for the real one: release from the development clone, then update there." /> : null}
      {update.work ? (
        // The button that was pressed goes away, so what came of it gets the focus.
        <InlineAlert key="work" tone="info" takeFocus={update.work.pressed} text={workInWords(update.work, update.names)} />
      ) : !install.staging && waiting.length ? (
        <InlineAlert key="waiting" tone="info" text={`${whatWaits(waiting)} ${waiting.length === 1 ? "is" : "are"} ready. The dashboard restarts after the update.`} action={now} />
      ) : null}
      {update.work ? null : install.alerts.map((a) => (
        <Fragment key={a.key}>
        <InlineAlert
          tone={a.tone} text={a.text} sources={a.sources}
          action={a.key === "check" ? checkNow : a.retry || a.clear ? (
            <>
              {a.retry ? <Button busy={update.step !== "idle"} busyLabel={update.step === "restarting" ? "Restarting…" : "Retry restart"} onClick={() => void update.restart()}>Retry restart</Button> : null}
              {a.clear ? <Button variant="quiet" busy={update.step !== "idle"} busyLabel={update.step === "clearing" ? "Clearing…" : "Clear message"} onClick={() => void update.clear()}>Clear message</Button> : null}
            </>
          ) : undefined}
        />
        {a.commands?.map((c) => <CodeBlock key={c.name} name={c.name} code={c.code} />)}
        </Fragment>
      ))}
      {!update.work && unchecked.length ? <InlineAlert tone="info" text={notKnownWords(unchecked)} action={elsewhere ? undefined : checkNow} /> : null}
      {failed ? <InlineAlert tone="error" text="The last run of the release check failed." sources={check.run?.error ? [{ name: "Release check", reason: check.run.error }] : undefined} action={<>{offered ? null : checkNow}{job}</>} /> : null}
      {check.stuck ? <InlineAlert tone="warning" text="A release check started and never finished. The dashboard may have stopped during it." action={<>{offered ? null : checkNow}{job}</>} /> : null}
      {check.note ? <InlineAlert tone="warning" text={check.note} /> : null}
      {check.paused ? <InlineAlert tone="info" text="Scheduled jobs are paused, so releases are not checked every day. Check for releases still works." action={<TextLink as={Link} href="/system" kind="filter" label="Open Jobs" />} /> : null}
    </>
  );
}
