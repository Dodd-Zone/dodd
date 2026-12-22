"use client";

// System > Versions and updates (frame 0050): the core and every pack in one list, and what an update needs from the owner. A row opens
// what the core or the pack is, beside the list. An update takes the core and all packs at once, so every "Update all" is the same one.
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
import { shownState } from "@/lib/pack-row";
import { CORE_ID, waitingUpdates, type VersionRow } from "@/lib/version-rows";
import { CoreAbout } from "./CoreAbout";
import { UpdateButton } from "./UpdateButton";
import { usePackSwitch, type SwitchPress } from "./use-pack-switch";
import { useReleaseCheck } from "./use-release-check";
import { useUpdate } from "./use-update";
import { VersionAlerts } from "./VersionAlerts";
import { VersionSections } from "./VersionSections";

const BLANK: VersionsPage = { rows: [], about: {}, core: [], install: null, packsRead: false, checkedAt: null };

/** A row as it stands after the last press of its switch, until the page that is read again says the same. */
function afterSwitch(row: VersionRow, press: SwitchPress | undefined): VersionRow {
  if (!row.switch) return row;
  const state = shownState(row.switch.state, press?.switched);
  if (state === row.switch.state) return row;
  return { ...row, switch: { state, blocked: null }, state: state === "disabled" ? { kind: "off", label: "Off" } : { kind: "done", label: "Turned on" }, reasons: [] };
}

export function VersionsList({ view }: { view?: Loading<VersionsPage> }) {
  const last = useLastView(view, BLANK);
  const check = useReleaseCheck(last ? last.checkedAt : undefined);
  const update = useUpdate(Boolean(last?.install?.running));
  const { presses, press } = usePackSwitch();
  const { id, open, close, link } = useOpenRecord("pack");
  const updatable = Boolean(last?.install && !last.install.staging);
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
                <Button busy={update.step !== "idle"} busyLabel={update.step === "restarting" || update.step === "coming-back" ? "Restarting…" : "Restart"} onClick={() => void update.restart()}>Restart</Button>
              )}
            </>
          ),
        }}
        notes={(v) => (v.install ? <VersionAlerts install={v.install} waiting={waiting} update={update} check={check} /> : null)}
        row={(given) => {
          const last = presses[given.id];
          const r = afterSwitch(given, last);
          const note = last?.message ?? (r.reasons.join(" · ") || undefined);
          return (
            <Row
              key={r.id} {...link(r.id)} title={r.name} note={note}
              meta={[
                <span key="installed" data-part="version"><span className="sr-only">Installed </span>{r.installed ?? "–"}</span>,
                r.newest || r.newestNote ? <span key="newest" data-part={r.newest ? "version" : undefined} data-newer={r.newer ? "" : undefined}><span className="sr-only">Newest release </span>{r.newest ?? r.newestNote}</span> : null,
                <Status key="state" kind={r.state.kind} label={r.state.label} />,
                r.facts,
              ]}
              actions={(
                <>
                  {r.newer && updatable ? <UpdateButton update={update} waiting={waiting} /> : null}
                  {r.switch ? (
                    <Switch
                      // On is what the owner chose, also for a pack that can't run at the moment.
                      aria-label={`Pack ${r.name}`} checked={r.switch.state !== "disabled"} busy={last?.busy} error={last?.failed ? "Not changed" : undefined}
                      disabledReason={r.switch.blocked ? "Can't be switched" : undefined} onChange={(e) => void press(given, e.target.checked)}
                    />
                  ) : null}
                </>
              )}
            />
          );
        }}
        after={(v, clock) => <VersionSections page={v} clock={clock} />}
        panel={id ? (v) => <VersionPanel key={id} id={id} page={v} presses={presses} onClose={close} /> : undefined}
      />
      {/* Always there, so that what a switch did is announced. */}
      <span className="sr-only" role="status">{messages.at(-1)}</span>
    </>
  );
}

/** Today's panel; its new form is the second half of this page (RD-65). */
function VersionPanel({ id, page, presses, onClose }: { id: string; page: VersionsPage; presses: Record<string, SwitchPress>; onClose: () => void }) {
  const given = page.rows.find((r) => r.id === id);
  const row = given && afterSwitch(given, presses[id]);
  const about = page.about[id];
  const title = about?.kind === "pack" ? about.pack.label : row?.name ?? id;
  const said = presses[id]?.message;
  // What a pack that does not run says of itself already has the reasons.
  const reasons = about?.kind === "unavailable" ? "" : row?.reasons.join(". ") ?? "";
  return (
    <RegisterInspector
      mode={useSplitMode()} onClose={onClose} backLabel="Versions" recordKey={id === CORE_ID || id === title ? undefined : id}
      tag={row ? <Status kind={row.state.kind} label={row.state.label} /> : null}
      title={title}
      meta={row ? row.installed ? `Version ${row.installed}` : "Version not known" : "Not installed"}
    >
      <div className="dodd-versions-panel">
        {said || reasons ? <InlineAlert tone={said && !presses[id].failed ? "info" : "warning"} text={said ?? reasons} /> : null}
        {id === CORE_ID && row ? <CoreAbout facts={page.core} newest={row.newest ?? row.newestNote} waiting={row.newer} /> : <PackAboutBody data={about ?? { kind: "missing", id }} inList />}
      </div>
    </RegisterInspector>
  );
}
