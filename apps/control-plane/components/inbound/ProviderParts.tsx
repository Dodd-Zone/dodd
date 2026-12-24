"use client";

// Pieces of a package-supplied table that the host draws: a cell, and a row's
// detail inside the Inspector (register + inspector, layout L1). Everything
// here renders data; nothing runs a command or calls the package.

import { Fragment, useState } from "react";
import type { DashboardCell, DashboardDetail } from "@dodd/core-lib/dashboard-table";
import { Status } from "@dodd/ui";
import { TableLink } from "@/components/primitives/table";
import { Chip } from "@/components/primitives/section";
import { Button } from "@/components/ui/Button";
import { ago } from "@/lib/format/display";

/** One cell. Technical text (a `mono` column) keeps its full value in the tooltip; a cell's own `title`
 *  (the whole value behind a shortened one) replaces it. */
export function Cell({ cell, mono }: { cell: DashboardCell; mono?: boolean }) {
  if (cell.kind === "link") return <TableLink href={cell.href} title={cell.title}>{cell.text}</TableLink>;
  // The contract has no tone for it, so a source may send it as a warning. Another tone is the source's own word.
  if (cell.kind === "chip" && cell.tone === "warn" && cell.text.toLowerCase() === "running") return <span title={cell.title}><Status kind="running" label={cell.text} /></span>;
  if (cell.kind === "chip") return <Chip tone={cell.tone} quiet={cell.quiet} icon={cell.icon} title={cell.title}>{cell.text}</Chip>;
  if (cell.kind === "age") return <span suppressHydrationWarning title={cell.title}>{ago(cell.text)}</span>;
  return mono ? <span className="dashboard-mono" title={cell.title ?? cell.text}>{cell.text}</span> : <span title={cell.title}>{cell.text}</span>;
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

/** The body of a row's Inspector: facts, text blocks, commands to copy, a note. */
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
