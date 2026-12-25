"use client";

// Over a page of the project that Dodd can make anew: when that was done last, Refresh, and why it didn't work.
// The guard of the plugin (PROJECT_GRANT_ROUTE_RE in lessons-hook.mjs) keeps an agent away from the route.

import Link from "next/link";
import { useState } from "react";
import { Button, Disclosure, InlineAlert, LinkButton, TextLink, Time } from "@dodd/ui";
import { notKnown } from "@/components/page/away";
import { useProjectPage } from "@/components/projects/project-context";
import { TabLink } from "@/components/projects/TabLink";
import { heldBack, mayRenew } from "@/lib/page-renewal";
import type { Report } from "./load";

export function Renewal({ projectKey, renewal, onRenewed }: { projectKey: string; renewal: NonNullable<Report["renewal"]>; onRenewed: () => void }) {
  const { clock, refresh } = useProjectPage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { page, every, problem, last, unread } = renewal, held = heldBack(renewal), at = encodeURIComponent(projectKey);
  async function renew() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${at}/pages/${encodeURIComponent(page)}`, { method: "POST" }).catch(() => { throw new Error(notKnown("It isn't known whether the page was renewed.", "The page shows it once Dodd is back.")); });
      const answer = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(answer.error ?? "The page wasn't renewed, and the dashboard gave no reason.");
      if (answer.ok) onRenewed();
      else refresh(); // the reason is kept with the run
    } catch (e) {
      setError((e as Error).message);
      refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="dodd-page-renewal" aria-label="Renewing this page">
      <div data-part="line">
        <p>
          {last?.renewedAt ? <span>Renewed <Time value={last.renewedAt} {...clock} format="ago" /></span> : unread || last?.lost ? <span>When it was renewed can't be read</span> : <span>Not renewed yet</span>}
          {typeof every === "number" ? <span> · every {every} minutes</span> : null}
          {every === "never" && !problem ? <span> · set to never</span> : null}
          {" "}<TextLink as={TabLink} href={`/projects/${at}?tab=settings#pj-pages`} label="Change when" />
        </p>
        {mayRenew(renewal) ? <Button variant="secondary" icon="refresh" busy={busy} busyLabel="Renewing…" onClick={() => void renew()}>Refresh</Button> : null}
      </div>
      {held ? <InlineAlert tone={held.wrong ? "error" : "info"} text={held.words} action={<LinkButton as={Link} href={held.href} label="Review" />} /> : null}
      {problem ? <InlineAlert tone="error" text={problem} /> : null}
      {error ? <InlineAlert tone="error" text={error} /> : null}
      {last && !last.ok && !busy ? (
        <>
          <InlineAlert tone="error" text={`The page wasn't renewed. ${last.why ?? ""}`} />
          <Disclosure label="What the script printed" detail={<Time value={last.at} {...clock} format="ago" exact={false} />}>
            <pre className="dodd-task-saved" tabIndex={0}>{last.output || "Nothing."}</pre>
          </Disclosure>
        </>
      ) : null}
    </section>
  );
}
