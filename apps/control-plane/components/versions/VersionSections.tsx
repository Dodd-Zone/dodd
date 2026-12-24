"use client";

// Under the rows: the migrations that wait, with their commands; what each repository has that is not released yet; the update history; and,
// apart from the packs, this browser's switch for the single-key shortcuts.

import { useId, useSyncExternalStore, type ReactNode } from "react";
import { CodeBlock, Disclosure, Status, Switch, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import type { VersionsPage } from "@/lib/pages/versions";
import { SHORTCUTS_EVENT, setShortcutsOn, shortcutsOn } from "@/lib/shortcuts";
import type { FoldRow } from "@/lib/version-history";
import { Facts, State } from "./Details";
import { UpdateHistory } from "./UpdateHistory";

function Section({ title, part, children }: { title: string; part?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} data-part={part}>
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
      <Keyboard />
    </div>
  );
}

function follow(change: () => void) {
  window.addEventListener(SHORTCUTS_EVENT, change);
  window.addEventListener("storage", change); // another tab changed it
  return () => {
    window.removeEventListener(SHORTCUTS_EVENT, change);
    window.removeEventListener("storage", change);
  };
}

/** The off switch of the single-key shortcuts (lib/shortcuts.ts), for this browser only. The command palette has it too. */
function Keyboard() {
  // On until the browser's storage says otherwise: the server can't know.
  const on = useSyncExternalStore(follow, () => shortcutsOn(), () => true);
  return (
    <Section title="Keyboard" part="apart">
      <div data-part="setting">
        <p>Single-key shortcuts: <kbd>n</kbd> opens Capture, <kbd>1</kbd> to <kbd>7</kbd> open a page of the menu, <kbd>j</kbd> and <kbd>k</kbd> move through a list, <kbd>/</kbd> goes to its search. They never act while you type. This is kept in this browser only. Ctrl K and Esc always work.</p>
        <Switch label="Single-key shortcuts" className="dodd-versions-switch" checked={on} onChange={(e) => setShortcutsOn(e.target.checked)} />
      </div>
    </Section>
  );
}
