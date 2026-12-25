"use client";

// The parts that the rows, the panel and the sections of Versions and updates share: a state, and a list of facts.

import { CopyButton, Status, TextLink, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import type { Detail } from "@/lib/version-history";
import type { VersionState } from "@/lib/version-rows";

export const State = ({ state: { kind, label } }: { state: VersionState }) => <Status kind={kind} label={label} />;
/** The state of a row. While a release check runs it stays, with "Checking" beside it, so that no line changes for some seconds. */
export const RowState = ({ row }: { row: { state: VersionState; checking?: true } }) => (row.checking ? <span><State state={row.state} /> <span className="dodd-version-note">Checking</span></span> : <State state={row.state} />);

const isAddress = (text: string) => /^https?:\/\//i.test(text);
const given = (f: Detail) => Boolean(f.list || f.at || f.value);

/** `clock`: what a moment is read against; a list without moments needs none. */
export function Facts({ rows, clock }: { rows: Detail[]; clock?: RowClock }) {
  const one = (f: Detail, text: string, key = 0) => (
    <span key={key} data-part="value" data-mono={f.copy ? "" : undefined}>
      {isAddress(text) ? <TextLink kind="external" href={text} label={text} /> : <span>{text}</span>}
      {f.copy ? <CopyButton value={text} label={`Copy ${f.label.toLowerCase()}`} /> : null}
    </span>
  );
  return (
    <dl className="dodd-facts">
      {rows.filter(given).map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd>{f.at ? (clock ? <Time value={f.at} {...clock} /> : f.at) : f.list ? (f.list.length ? f.list.map((text, i) => one(f, text, i)) : "None") : one(f, f.value!)}</dd>
        </div>
      ))}
    </dl>
  );
}
