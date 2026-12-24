"use client";

// Under the rows: the migrations that wait, with their commands; what each repository has that is not released yet; the last update,
// upgrade and check, each a fold with everything its status file holds; and this browser's switch for the single-key shortcuts.

import Link from "next/link";
import { useId, useSyncExternalStore, type ReactNode } from "react";
import { Disclosure, Status, Switch, TextLink, Time } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import type { VersionsPage } from "@/lib/pages/versions";
import { SHORTCUTS_EVENT, setShortcutsOn, shortcutsOn } from "@/lib/shortcuts";
import type { FoldRow } from "@/lib/version-history";
import { Command, Facts } from "./Details";

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <header>
        <h2 id={id}>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

const Folds = ({ rows, clock }: { rows: FoldRow[]; clock: RowClock }) => rows.map((r) => (
  <Disclosure key={r.key} label={r.title} detail={<>{r.at ? <Time value={r.at} {...clock} format="ago" exact={false} /> : null}<Status kind={r.state.kind} label={r.state.label} /></>}>
    <Facts rows={r.fields} clock={clock} />
  </Disclosure>
));

export function VersionSections({ page: { install, rows, packsRead }, clock }: { page: VersionsPage; clock: RowClock }) {
  return (
    <div className="dodd-versions">
      {packsRead && rows.length === 1 ? <p>No pack is installed. Packs add pages, jobs and connections. A pack&apos;s own instructions say how to install it.</p> : null}
      {install ? (
        <>
          {install.migrated !== null || install.migrations.length ? (
            <Section title="Migrations waiting">
              {install.migrations.length ? (
                <ul>
                  {install.migrations.map((m) => (
                    <li key={m.id}>
                      <div><code>{m.id}</code><Status kind={m.state.kind} label={m.state.label} /></div>
                      {m.detail ? <p>{m.detail}</p> : null}
                      {m.command ? <Command text={m.command} label={`the command for ${m.id}`} /> : null}
                    </li>
                  ))}
                </ul>
              ) : <p>None. This workspace has every change that this core expects{install.migrated ? ` (${install.migrated} done)` : ""}.</p>}
            </Section>
          ) : null}
          <Section title="Waiting for a release">
            {install.unreleased.length ? <Folds rows={install.unreleased} clock={clock} /> : <p>{install.noneUnreleased}</p>}
          </Section>
          <Section title="Update history" action={<TextLink as={Link} href="/system?job=release-check" kind="more" label="View the release check job" />}>
            <Folds rows={install.history} clock={clock} />
          </Section>
          {install.packNotes.length ? (
            <Section title="Notes on packs">
              <Facts rows={install.packNotes.map((p) => ({ label: p.pack, list: p.lines }))} />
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

/** The off switch of the single-key shortcuts (lib/shortcuts.ts), for this browser only. It has no place of its own yet. */
function Keyboard() {
  // On until the browser's storage says otherwise: the server can't know.
  const on = useSyncExternalStore(follow, () => shortcutsOn(), () => true);
  return (
    <Section title="Keyboard">
      <div data-part="setting">
        <p>Single-key shortcuts: <kbd>n</kbd> opens Capture, <kbd>1</kbd> to <kbd>7</kbd> open a page of the menu, <kbd>j</kbd> and <kbd>k</kbd> move through a list, <kbd>/</kbd> goes to its search. They never act while you type. This is kept in this browser only. Ctrl K and Esc always work.</p>
        <Switch label="Single-key shortcuts" className="dodd-versions-switch" checked={on} onChange={(e) => setShortcutsOn(e.target.checked)} />
      </div>
    </Section>
  );
}
