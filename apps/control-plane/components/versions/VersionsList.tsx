"use client";

// System > Versions and updates (frame 0050): the core and every pack in one list, and what an update needs from the owner. A row opens
// what the core or the pack is, beside the list. An update takes the core and all packs at once, so its button stands above the rows.
// Pinned by scripts/versions.selftest.ts and e2e/specs/36-versions-list.spec.mjs.

import { Button, InlineAlert, Row, Status, Switch } from "@dodd/ui";
import { PackAboutBody } from "@/components/system/PackAbout";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { useSplitMode } from "@/components/register/RegisterSplit";
import { ListPage } from "@/components/page/ListPage";
import { useLastView } from "@/components/page/use-last-view";
import { useOpenRecord } from "@/components/page/use-open-record";
import type { Loading } from "@/components/page/use-page-view";
import type { VersionsPage } from "@/lib/pages/versions";
import { shownState, stillSo } from "@/lib/pack-row";
import { CORE_ID, waitingUpdates, type VersionRow } from "@/lib/version-rows";
import { CoreAbout } from "./CoreAbout";
import { usePackSwitch, type SwitchPress } from "./use-pack-switch";
import { useReleaseCheck } from "./use-release-check";
import { useUpdate } from "./use-update";
import { VersionAlerts } from "./VersionAlerts";
import { VersionSections } from "./VersionSections";

const BLANK: VersionsPage = { rows: [], about: {}, core: [], install: null, packsRead: false, checkedAt: null, checkUnread: false };

/** A row as it stands after the last press of its switch, until the page was read again, and what is still to be said of that press. */
function afterSwitch(row: VersionRow, readAt: string, press: SwitchPress | undefined): { row: VersionRow; said?: string } {
  if (!row.switch || !press) return { row };
  const read = row.switch.state;
  const state = shownState(read, readAt, press.switched);
  const said = press.failed || !press.switched || stillSo(read, readAt, press.switched) ? press.message : undefined;
  if (state === read) return { row, said };
  return { row: { ...row, switch: { state, blocked: null }, state: state === "disabled" ? { kind: "off", label: "Off" } : { kind: "done", label: "Turned on" }, reasons: [] }, said };
}

export function VersionsList({ view }: { view?: Loading<VersionsPage> }) {
  const last = useLastView(view, BLANK);
  const check = useReleaseCheck(last ? last.checkedAt : undefined);
  const update = useUpdate(last?.install?.running ?? null, Object.fromEntries((last?.rows ?? []).flatMap((r) => (r.repo ? [[r.repo, r.name]] : []))));
  const { presses, press } = usePackSwitch();
  const { id, open, close, link } = useOpenRecord("pack");
  const waiting = waitingUpdates(last?.rows ?? []);
  const messages = Object.values(presses).map((p) => p.message).filter(Boolean);

  return (
    <>
      <ListPage<VersionsPage>
        view={view}
        noun={["version", "versions"]}
        fields={{}}
        layout={{ cells: [56, 56, 152, 128], wide: true }}
        skeleton={{ rows: 6 }}
        record={{ id, of: (r) => r.id, open }}
        toolbar={{
          action: (
            <>
              <Button icon="refresh" busy={check.running} busyLabel="Checking…" onClick={() => void check.start()}>Check for releases</Button>
              {last?.install?.staging ? null : (
                <Button busy={update.step !== "idle"} busyLabel={update.step === "restarting" || update.work?.kind === "restart" ? "Restarting…" : "Restart"} onClick={() => void update.restart()}>Restart</Button>
              )}
            </>
          ),
        }}
        notes={(v) => (v.install ? <VersionAlerts install={v.install} waiting={waiting} update={update} check={check} /> : null)}
        row={(given) => {
          const pressed = presses[given.id];
          const { row: r, said } = afterSwitch(given, last?.asOf ?? "", pressed);
          const note = said ?? (r.reasons.join(" · ") || undefined);
          return (
            <Row
              key={r.id} {...link(r.id)} title={r.name} note={note}
              meta={[
                <span key="installed" data-part="version" title="Installed"><span className="sr-only">Installed </span>{r.installed ?? "–"}</span>,
                r.newest || r.newestNote ? <span key="newest" data-part={r.newest ? "version" : undefined} data-newer={r.newer ? "" : undefined} title="Newest release"><span className="sr-only">Newest release </span>{r.newest ?? r.newestNote}</span> : null,
                <Status key="state" kind={r.state.kind} label={r.state.label} />,
                r.facts,
              ]}
              actions={r.switch ? (
                <Switch
                  // On is what the owner chose, also for a pack that can't run at the moment.
                  aria-label={`Pack ${r.name}`} className="dodd-versions-switch" checked={r.switch.state !== "disabled"} busy={pressed?.busy} error={pressed?.failed}
                  disabledReason={r.switch.blocked ? "Can't be switched" : undefined} onChange={(e) => void press(given, e.target.checked)}
                />
              ) : undefined}
            />
          );
        }}
        after={(v, clock) => <VersionSections page={v} clock={clock} />}
        panel={id ? (v) => <VersionPanel key={id} id={id} page={v} readAt={last?.asOf ?? ""} press={presses[id]} onClose={close} /> : undefined}
      />
      {/* Always there, so that what a switch did is announced. */}
      <span className="sr-only" role="status">{messages.at(-1)}</span>
      <span className="sr-only" role="status">{check.done}</span>
    </>
  );
}

/** Today's panel; its new form is the second half of this page (RD-65). */
function VersionPanel({ id, page, readAt, press, onClose }: { id: string; page: VersionsPage; readAt: string; press?: SwitchPress; onClose: () => void }) {
  const given = page.rows.find((r) => r.id === id);
  const { row, said } = given ? afterSwitch(given, readAt, press) : {};
  const about = Object.hasOwn(page.about, id) ? page.about[id] : undefined; // the id is what the address says
  const title = row?.name ?? id;
  // What a pack that does not run says of itself already has the reasons.
  const reasons = about?.kind === "unavailable" || about?.kind === "unread" ? "" : row?.reasons.join(". ") ?? "";
  return (
    <RegisterInspector
      mode={useSplitMode()} onClose={onClose} backLabel="Versions" recordKey={id === CORE_ID || id === title ? undefined : id}
      tag={row ? <Status kind={row.state.kind} label={row.state.label} /> : null}
      title={title}
      meta={row ? row.installed ? `Version ${row.installed}` : "Version not known" : "Not installed"}
    >
      <div className="dodd-versions-panel">
        {said || reasons ? <InlineAlert tone={said && !press?.failed ? "info" : "warning"} text={said ?? reasons} /> : null}
        {id === CORE_ID && row ? <CoreAbout facts={page.core} newest={row.newest ?? row.newestNote} waiting={row.newer} /> : <PackAboutBody data={about ?? { kind: "missing", id }} inList />}
      </div>
    </RegisterInspector>
  );
}
