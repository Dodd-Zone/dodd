"use client";

// Under the rows: the migrations that wait, with their commands; what each repository has that is not released yet; and the update history.

import { useId, type ReactNode } from "react";
import { CodeBlock, Disclosure, Status, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import type { VersionsPage } from "@/lib/pages/versions";
import type { FoldRow } from "@/lib/version-history";
import { Facts, State } from "./Details";
import { UpdateHistory } from "./UpdateHistory";

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

const Folds = ({ rows, clock }: { rows: FoldRow[]; clock: RowClock }) => rows.map((r) => (
  <Disclosure key={r.key} label={r.title} detail={<>{r.at ? <Time value={r.at} {...clock} format="ago" exact={false} /> : null}<State state={r.state} /></>}>
    <Facts rows={r.fields} clock={clock} />
  </Disclosure>
));

/** `names`: what the packs call themselves, by their name in the updater's files. */
export function VersionSections({ page: { install, rows, packsRead }, names, clock }: { page: VersionsPage; names: Record<string, string>; clock: RowClock }) {
  return (
    <div className="dodd-versions">
      {packsRead && rows.length === 1 ? <p>No pack is installed. Packs add pages, jobs and connections. A pack&apos;s own instructions say how to install it.</p> : null}
      {install ? (
        <>
          {install.migrated !== null || install.migrations.length ? (
            <Section title="Migrations waiting">
              {install.migrations.length ? (
                <ul data-part="migrations">
                  {install.migrations.map((m) => (
                    <li key={m.id}>
                      <div><code>{m.id}</code><Status kind={m.state.kind} label={m.state.label} /></div>
                      {m.detail ? <p>{m.detail}</p> : null}
                      {m.command ? <CodeBlock name={`Command for ${m.id}`} code={m.command} /> : null}
                    </li>
                  ))}
                </ul>
              ) : <p>None. This workspace has every change that this core expects{install.migrated ? ` (${install.migrated} done)` : ""}.</p>}
            </Section>
          ) : null}
          {install.unreleased ? (
            <Section title="Waiting for a release">
              {install.unreleased.rows.length ? <Folds rows={install.unreleased.rows} clock={clock} /> : <p>{install.unreleased.none}</p>}
            </Section>
          ) : null}
          <Section title="Update history"><UpdateHistory history={install.history} names={names} clock={clock} /></Section>
          {install.packNotes.length ? (
            <Section title="Notes on packs">
              <dl className="dodd-facts">
                {install.packNotes.map(({ pack, text, detail }) => (
                  <div key={`${pack} ${text} ${detail}`}>
                    <dt>{pack}</dt>
                    <dd>{text}{detail ? <Disclosure label={`Details of ${pack}`}><p>{detail}</p></Disclosure> : null}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
