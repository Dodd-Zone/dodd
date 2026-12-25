"use client";

// The core or one pack: its header and its sections, beside the list of System > Versions and updates, and as the page of a pack that does
// not run (app/packs). What the pack does and why it doesn't run come first; its folder, its settings and the names of its secrets are folded.
// Pinned by scripts/version-record.selftest.ts and e2e/specs/36-versions-list.spec.mjs.

import Link from "next/link";
import { createContext, useContext } from "react";
import { Button, CodeBlock, Disclosure, Icon, InlineAlert, PanelSection, Path, Row, RowList, Status, TextLink, Time } from "@dodd/ui";
import { ListContext } from "@/components/page/record-context";
import { RecordPage } from "@/components/page/RecordPage";
import type { RecordKind } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { scheduleWords } from "@/lib/job-schedule";
import type { RecordView } from "@/lib/pages/record-view";
import type { VersionRecord } from "@/lib/pages/version";
import { afterCheck, CORE_ID, jobsText, type VersionRow } from "@/lib/version-rows";
import { Facts, RowState } from "./Details";
import { afterSwitch, type SwitchPress } from "./use-pack-switch";

type Shown = RecordView<VersionRecord>;
type At = { level: 2 | 3 };

const VERSIONS = { href: "/system?tab=versions", label: "Versions and updates" };
/** What the switches in the list did since the page was read, by the id of the row. */
export const PressesContext = createContext<Record<string, SwitchPress>>({});
/** The release check as the list follows it, so that an open row says what the list says. Null away from the list. */
export const CheckContext = createContext<(Parameters<typeof afterCheck>[1] & { start: () => unknown }) | null>(null);

/** `asOf`: when the record was read; without one it is the row of the list. */
function RowStatus({ row, asOf }: { row: VersionRow; asOf?: string }) {
  const listed = useContext(ListContext).asOf;
  const check = useContext(CheckContext);
  const switched = afterSwitch(row, asOf ?? listed ?? "", useContext(PressesContext)[row.id]).row;
  return <RowState row={check ? afterCheck(switched, check) : switched} />;
}
const header = (row: VersionRow, asOf?: string) => ({ title: row.name, status: <RowStatus row={row} asOf={asOf} />, facts: [row.installed ? `Version ${row.installed}` : "Version not known"] });

/** A row that leads to a page: an arrow at its end, also on a phone. */
const onward = { className: "dodd-version-on", actions: <Icon name="chevron-right" /> };

/** What a pack says of itself is plain text with marks for code. */
const inCode = (text: string) => text.split(/`([^`]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

/** What was just switched, else why it does not run, else what keeps it from being up to date. */
function Said({ version: { row, kind, why, words, asOf }, away }: { version: Shown; away: boolean }) {
  const press = useContext(PressesContext)[row.id];
  const after = afterSwitch(row, asOf, press);
  const check = useContext(CheckContext);
  const back = away ? <TextLink as={Link} href={`${VERSIONS.href}&pack=${encodeURIComponent(row.id)}`} kind="filter" label={`Open ${VERSIONS.label}`} /> : undefined;
  if (after.said) return <InlineAlert tone={press?.failed ? "warning" : "info"} text={after.said} />;
  // The switch says something else than what was read: the next reading is on its way.
  if (after.row !== row) return null;
  if (kind === "off") return <InlineAlert tone="info" text={`This pack is turned off. It keeps its settings, caches and history, and shows no pages and runs no jobs until it is turned on again.${away ? " Its switch is in Versions and updates." : ""}`} action={back} />;
  if (kind === "held") return <InlineAlert tone="warning" text={`This pack is installed, and it does not run. ${why ?? ""}`.trim()} sources={words} action={back} />;
  if (kind === "unread") return <InlineAlert tone="warning" text={`This pack is installed, and what it holds is not loaded. ${why ?? ""}`.trim()} sources={words} action={back} />;
  const seen = check ? afterCheck(row, check) : row;
  const again = seen.lost && check ? <Button busy={check.running} busyLabel="Checking…" onClick={() => void check.start()}>Check now</Button> : undefined;
  return seen.reasons.length ? <InlineAlert tone="warning" text={`${seen.reasons.join(". ")}.`} action={again} /> : null;
}

function Jobs({ version: { packId, jobs, jobsUnread, asOf }, ...at }: { version: Shown } & At) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const now = Date.parse(asOf);
  if (jobs && !jobs.length && !jobsUnread) return null;
  return (
    <PanelSection title="Jobs" {...at}>
      {jobs && !jobs.length ? <p className="dodd-none">{jobsText({ jobs: 0, jobsOn: 0, jobsUnread })}</p> : jobs ? (
        <>
          <RowList label="Jobs"><Row as={Link} href={`/system?source=${encodeURIComponent(packId ?? "")}`} title={jobsText({ jobs: jobs.length, jobsOn: jobs.filter((j) => j.enabled).length, jobsUnread })} {...onward} /></RowList>
          <Disclosure className="dodd-stream" label="Each job" count={jobs.length}>
            <RowList label="Each job" layout={{ cells: [{ width: 88, end: true }], status: 72 }}>
              {jobs.map((j) => (
                <Row
                  key={j.name} as={Link} href={`/system?job=${encodeURIComponent(j.name)}`} title={j.name} note={scheduleWords(j, timeZone, now) ?? "No schedule"}
                  meta={[j.last ? <Time key="last" value={j.last.at} now={now} timeZone={timeZone} format="ago" exact="row" /> : <span key="last">Never run</span>]}
                  status={j.enabled === null ? { kind: "unknown", label: "Not known" } : j.enabled ? { kind: "done", label: "On" } : { kind: "off", label: "Off" }}
                />
              ))}
            </RowList>
          </Disclosure>
        </>
      ) : <p className="dodd-none">They can&apos;t be read now.</p>}
    </PanelSection>
  );
}

function Details({ version: { packId, kind, dir, modules }, level }: { version: Shown } & At) {
  const Name = level === 2 ? "h3" : "h4";
  return dir ? (
    <div className="dodd-panel-section">
      <Disclosure className="dodd-version-details" label={modules.length ? "Folder, settings and secrets" : "Folder and id"} level={level} defaultOpen={kind !== "pack"}>
        <dl className="dodd-facts">
          <div><dt>Folder</dt><dd><Path path={dir} /></dd></div>
          <div><dt>Id</dt><dd><code>{packId}</code></dd></div>
        </dl>
        {modules.map((m) => (
          <section key={m.name} aria-label={`Module ${m.name}`}>
            <Name>Module {m.name}</Name>
            {m.config.length || m.secrets.length ? (
              <dl className="dodd-facts">
                {m.config.map((c) => <div key={c.name}><dt><code>{c.name}</code></dt><dd><code>{c.value}</code></dd></div>)}
                {m.secrets.length ? <div><dt>Secrets it names</dt><dd>{m.secrets.map((s) => <code key={s}>{s}</code>)}</dd></div> : null}
              </dl>
            ) : <p className="dodd-none">It has no settings and names no secrets.</p>}
          </section>
        ))}
      </Disclosure>
    </div>
  ) : null;
}

function Core({ version: { row, release, checkout }, ...at }: { version: Shown } & At) {
  return (
    <>
      {release.length ? (
        <PanelSection title="Release" {...at}>
          <Facts rows={release} />
          {checkout.length ? <Disclosure className="dodd-stream" label="Branch and commits"><Facts rows={checkout} /></Disclosure> : null}
        </PanelSection>
      ) : null}
      {row.newer ? (
        <PanelSection title="Update from the command line" {...at}>
          <p className="dodd-version-text">Update now does the same. In a plain terminal, in the folder of the core:</p>
          <CodeBlock name="Update command" code="node ops/scripts/upgrade.mjs" />
        </PanelSection>
      ) : null}
      <PanelSection title="Full check" {...at}>
        <p className="dodd-version-text">It looks at much more than this page. In the folder of the core:</p>
        <CodeBlock name="Check command" code="node ops/scripts/doctor.mjs --ws <workspace>" />
      </PanelSection>
    </>
  );
}

function Pack({ version, ...at }: { version: Shown } & At) {
  const { pages, release } = version;
  return (
    <>
      {pages.length ? (
        <PanelSection title="Pages" {...at}>
          <RowList label="Pages">{pages.map((p) => <Row key={p.id} as={Link} href={p.href} title={p.label} note={p.description} {...onward} />)}</RowList>
        </PanelSection>
      ) : null}
      {version.kind === "pack" ? <Jobs version={version} {...at} /> : null}
      <PanelSection title="Release" {...at}><Facts rows={release} /></PanelSection>
      <Details version={version} {...at} />
    </>
  );
}

export const VERSION: RecordKind<VersionRecord, VersionRow> = {
  noun: (id) => (id === CORE_ID ? "core" : "pack"),
  param: "pack",
  from: "/api/versions/record",
  all: VERSIONS,
  words: { missing: (id) => `There is no pack "${id}" in this workspace. It may have been removed or renamed.`, gone: "This pack is not installed any more. What you see is from before." },
  of: (row) => row.id,
  known: (row) => header(row),
  header: (version) => header(version.row, version.asOf),
  sections: (version, at) => {
    const core = version.kind === "core";
    const text = core ? "The core is Dodd itself: the dashboard, the jobs and the tools for agents. Packs add to it." : version.description;
    return (
      <>
        <div className="dodd-panel-section dodd-version-first">
          <Said version={version} away={at.level === 2} />
          {text ? <p className="dodd-version-text">{core ? text : inCode(text)}</p> : null}
          {version.cards.length ? <p className="dodd-version-text">This pack also has {version.cards.length === 1 ? "a card" : "cards"} for Overview ({version.cards.join(", ")}). Overview shows no cards of packs.</p> : null}
        </div>
        {core ? <Core version={version} {...at} /> : <Pack version={version} {...at} />}
      </>
    );
  },
};

/** In place of a page of a pack that does not run. */
export function StoppedPack({ id, view }: { id: string; view: Loading<VersionRecord> }) {
  return <RecordPage kind={VERSION} id={id} view={view} trail={() => [VERSIONS]} />;
}
