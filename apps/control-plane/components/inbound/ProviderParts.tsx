"use client";

// What a source of a pack says about one of its records, as the host draws it: a cell of its table, and the open record beside the list
// (Inbound, the pages of packs, System > Jobs). Everything here is data; nothing runs a command or calls the pack.

import Link from "next/link";
import { Fragment, useContext, useState } from "react";
import type { DashboardCell, DashboardDetail } from "@dodd/core-lib/dashboard-table";
import { Status, TextLink, Time } from "@dodd/ui";
import { ListContext } from "@/components/page/record-context";
import { Chip } from "@/components/primitives/section";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { Button } from "@/components/ui/Button";
import { ago } from "@/lib/format/display";
import { INSTANT, isRunning } from "@/lib/pages/source-rows";

/** A link that a source gives: another website opens in a tab of its own, a page of Dodd here. `unreached`: the keys pass it by, because the
 *  same link stands in the open record. */
export function CellLink({ cell, unreached }: { cell: DashboardCell; unreached?: true }) {
  if (!cell.href) return <span title={cell.title}>{cell.text}</span>;
  return <TextLink as={Link} kind={cell.href.startsWith("/") ? "inline" : "external"} href={cell.href} label={cell.text} title={cell.title} {...(unreached ? { tabIndex: -1 } : {})} />;
}

/** One cell. A cell's own `title`, the whole value behind a shortened one, is its tooltip. */
export function Cell({ cell }: { cell: DashboardCell }) {
  if (cell.kind === "link") return <CellLink cell={cell} />;
  if (isRunning(cell)) return <span title={cell.title}><Status kind="running" label={cell.text} /></span>;
  if (cell.kind === "chip") return <Chip tone={cell.tone === "running" ? undefined : cell.tone} quiet={cell.quiet} icon={cell.icon} title={cell.title}>{cell.text}</Chip>;
  if (cell.kind === "age") return <span suppressHydrationWarning title={cell.title}>{ago(cell.text)}</span>;
  return <span title={cell.title}>{cell.text}</span>;
}

/** A command to copy. The page shows it and copies it; it never runs it. */
export function CopyCommand({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<"" | "copied" | "failed">("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="pt-command">
      <div className="pt-command-label">{label}</div>
      <code className="pt-command-text">{text}</code>
      <div className="pt-command-foot">
        <Button variant="quiet" icon="copy" onClick={copy} aria-label={`Copy: ${label}`}>Copy</Button>
        <span role="status" aria-live="polite" className="pt-command-status">
          {state === "copied" ? "Copied" : state === "failed" ? "Could not copy; select the command above" : ""}
        </span>
      </div>
    </div>
  );
}

/** The words of a record: facts, text blocks, commands to copy, a note. */
export function ProviderDetail({ detail }: { detail: DashboardDetail }) {
  return (
    <div className="pt-detail">
      {detail.facts?.length ? (
        <dl className="pt-facts">
          {detail.facts.map((fact, i) => (
            <Fragment key={i}>
              <dt>{fact.label}</dt>
              <dd className="dashboard-cell">{fact.cells.map((cell, j) => <Cell key={j} cell={cell} />)}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
      {detail.blocks?.map((block, i) => (
        <section key={i} className="pt-block" aria-label={block.heading}>
          <h3>{block.heading}</h3>
          {block.mono ? <pre className="pt-pre" tabIndex={0}>{block.text}</pre> : <p>{block.text}</p>}
        </section>
      ))}
      {detail.commands?.map((command, i) => <CopyCommand key={i} label={command.label} text={command.text} />)}
      {detail.note ? <p className="pt-note">{detail.note}</p> : null}
    </div>
  );
}

/** What the source says, as one card: its facts two to a line, then its words. A time is said as its row says it. */
export function Said({ detail }: { detail: DashboardDetail }) {
  const { asOf } = useContext(ListContext);
  const clock = { now: asOf ?? new Date().toISOString(), timeZone: useWorkspaceZone() ?? "UTC" };
  const { facts, ...rest } = detail;
  const words = rest.blocks?.length || rest.commands?.length || rest.note;
  // A record with only its line under the title has no card.
  if (!facts?.length && !words) return null;
  return (
    <div className="dodd-inbound-card">
      {facts?.length ? (
        <dl className="dodd-inbound-facts">
          {facts.map((fact, i) => (
            <div key={i}>
              <dt>{fact.label}</dt>
              <dd>{fact.cells.map((cell, j) => (cell.kind !== "age" ? <Cell key={j} cell={cell} />
                : INSTANT.test(cell.text) ? <Time key={j} value={cell.text} {...clock} format="relative" /> : <span key={j}>{cell.text}</span>))}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {words ? <div className="dodd-inbound-words"><ProviderDetail detail={rest} /></div> : null}
    </div>
  );
}
