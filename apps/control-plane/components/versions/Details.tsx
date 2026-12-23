"use client";

// The parts that the panel and the sections of Versions and updates share: a list of facts, and a command to copy.

import { CopyButton, TextLink, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import type { Detail } from "@/lib/version-history";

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

export function Command({ text, label }: { text: string; label: string }) {
  return (
    <div className="dodd-command">
      <code tabIndex={0} role="group" aria-label={label} className="dodd-focus">{text}</code>
      <CopyButton value={text} label={`Copy: ${label}`} />
    </div>
  );
}
