"use client";

// System > Versions and updates (frame 0050): the core and every pack in one list, and what an update needs from the owner. A row opens
// what the core or the pack is, beside the list. An update takes the core and all packs at once, so its button stands above the rows.
// Pinned by scripts/versions.selftest.ts and e2e/specs/36-versions-list.spec.mjs.

import Link from "next/link";
import { Button, Row, Status, Switch } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import { useLastView } from "@/components/page/use-last-view";
import type { Loading } from "@/components/page/use-page-view";
import type { VersionsPage } from "@/lib/pages/versions";
import { waitingUpdates } from "@/lib/version-rows";
import { afterSwitch, usePackSwitch } from "./use-pack-switch";
import { useReleaseCheck } from "./use-release-check";
import { useUpdate } from "./use-update";
import { PressesContext, VERSION } from "./version-kind";
import { VersionAlerts } from "./VersionAlerts";
import { VersionSections } from "./VersionSections";

const BLANK: VersionsPage = { rows: [], install: null, packsRead: false, checkedAt: null, checkUnread: false };

export function VersionsList({ view }: { view?: Loading<VersionsPage> }) {
  const last = useLastView(view, BLANK);
  const check = useReleaseCheck(last ? last.checkedAt : undefined);
  const update = useUpdate(last?.install?.running ?? null, Object.fromEntries((last?.rows ?? []).flatMap((r) => (r.repo ? [[r.repo, r.name]] : []))));
  const { presses, press } = usePackSwitch();
  const { record, panel, link } = useRecordPanel(VERSION);
  const waiting = waitingUpdates(last?.rows ?? []);
  const messages = Object.values(presses).map((p) => p.message).filter(Boolean);

  return (
    <PressesContext.Provider value={presses}>
      <ListPage<VersionsPage>
        view={view}
        noun={["version", "versions"]}
        fields={{}}
        layout={{ cells: [56, 56, 152, 128], wide: true }}
        skeleton={{ rows: 6 }}
        record={record}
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
              key={r.id} as={Link} {...link(r.id)} title={r.name} note={note}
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
        panel={panel}
      />
      {/* Always there, so that what a switch did is announced. */}
      <span className="sr-only" role="status">{messages.at(-1)}</span>
      <span className="sr-only" role="status">{check.done}</span>
    </PressesContext.Provider>
  );
}

