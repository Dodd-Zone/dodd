"use client";

// System > Versions and updates (frame 0050): the core and every pack in one list, and what an update needs from the owner. A row opens
// what the core or the pack is, beside the list. Update now above the rows takes the core and all packs at once. A pack's row with a newer
// release has an Update of its own, for that pack alone. The core's row has none: the core moves only with its packs.
// Pinned by scripts/versions.selftest.ts and e2e/specs/36-versions-list.spec.mjs.

import Link from "next/link";
import { Button, Row, Switch } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import { useLastView } from "@/components/page/use-last-view";
import type { Loading } from "@/components/page/use-page-view";
import type { VersionsPage } from "@/lib/pages/versions";
import { afterCheck, waitingUpdates } from "@/lib/version-rows";
import { State } from "./Details";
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
  const names = Object.fromEntries((last?.rows ?? []).flatMap((r) => (r.repo ? [[r.repo, r.name]] : [])));
  const update = useUpdate(last?.install?.running ?? null, names);
  const { presses, press } = usePackSwitch();
  const { record, panel, link } = useRecordPanel(VERSION);
  const waiting = waitingUpdates(last?.rows ?? []);
  /** Said once, under the title of the page (ReleasesChecked), and not on every row. */
  const never = last?.checkedAt === null && !last.checkUnread;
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
        notes={(v) => (v.install ? <VersionAlerts install={v.install} rows={v.rows} waiting={waiting} update={update} check={check} /> : null)}
        row={(given) => {
          const pressed = presses[given.id];
          const { row: switched, said } = afterSwitch(given, last?.asOf ?? "", pressed);
          const r = afterCheck(switched, { run: check.run, running: check.running, checkedAt: last?.checkedAt ?? null });
          const note = said ?? (r.reasons.join(" · ") || undefined);
          const newest = r.newest ?? (never ? null : r.newestNote);
          // As with Update now: not on staging, and not while an update or a restart runs.
          const can = r.newer && r.only && last?.install && !last.install.staging && !update.work;
          const pressedHere = update.one === r.only;
          const updateRow = can ? (
            <Button className="dodd-versions-update"
              aria-label={`Update only ${r.name}`} busy={update.step !== "idle"}
              busyLabel={!pressedHere ? "Update" : update.step === "checking" ? "Checking…" : update.step === "starting" ? "Updating…" : "Update"}
              onClick={() => void update.update({ id: r.only!, name: r.name })}
            >Update</Button>
          ) : null;
          return (
            <Row
              key={r.id} as={Link} {...link(r.id)} title={r.name} note={note}
              meta={[
                <span key="installed" data-part="version" title="Installed"><span className="dodd-version-word">Installed </span>{r.installed ?? "–"}{never && !newest ? <span className="sr-only">, newest release not known</span> : null}</span>,
                newest ? <span key="newest" data-part={r.newest ? "version" : undefined} data-newer={r.newer ? "" : undefined} title="Newest release"><span className="dodd-version-word">Newest release </span>{r.newest ?? <span className="dodd-version-note">{newest}</span>}</span> : null,
                // Beside the state, so that a check of some seconds changes no line. Its time is the one under the title of the page.
                r.checking ? <span key="state"><State state={r.state} /> <span className="dodd-version-note">Checking</span></span> : <State key="state" state={r.state} />,
                r.facts,
              ]}
              actions={updateRow || r.switch ? (
                <>
                  {updateRow}
                  {r.switch ? (
                    <Switch
                      // On is what the owner chose, also for a pack that can't run at the moment.
                      aria-label={`Pack ${r.name}`} className="dodd-versions-switch" checked={r.switch.state !== "disabled"} busy={pressed?.busy} error={pressed?.failed}
                      disabledReason={r.switch.blocked ? "Can't be switched" : undefined} onChange={(e) => void press(given, e.target.checked)}
                    />
                  ) : null}
                </>
              ) : undefined}
            />
          );
        }}
        after={(v, clock) => <VersionSections page={v} names={names} clock={clock} />}
        panel={panel}
      />
      {/* Always there, so that what a switch did is announced. */}
      <span className="sr-only" role="status">{messages.at(-1)}</span>
      <span className="sr-only" role="status">{check.done}</span>
    </PressesContext.Provider>
  );
}

