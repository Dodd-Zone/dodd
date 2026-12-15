// Dodd status (/status, frame 0178; phone 0179): this install itself, laid out
// as System's second tab. One Versions table (Q96) for the core and every pack
// (installed, newest release, state, whether it sits on a release tag, and the
// pack's Turn off / Turn on), replacing the separate "This core", "Packs",
// "Pack state" and "Packs held or outside their core version" sections; then
// the workspace migrations still waiting, with their commands to copy; what is
// waiting for a release; and the Updates (release check, last one-click
// update, last CLI upgrade). The checks live in lib/data/install.ts and
// lib/pack-state.ts; doctor.mjs is the full check. Was the Library Health
// page's Install tab; /library/health?tab=install redirects here.

import Link from "next/link";
import { Stack } from "@/components/primitives/layout";
import { Text, Mono } from "@/components/primitives/text";
import { CopyValue } from "@/components/primitives/CopyValue";
import { ErrorBlock } from "@/components/ui/StateBlocks";
import { SeverityChip, type Severity } from "@/components/ui/Chips";
import type { AsyncState } from "@/components/primitives/async";
import type { InstallStatus, MigrationRow, PackRelease } from "@/lib/data/install";
import type { PackStateRow } from "@/lib/pack-state";
import { RestartButton, UpdateButton, UpdateFailureBar } from "@/components/library/UpdateButton";
import { DetailSection, UpdatesSection, type UpdRow } from "@/components/library/UpdatesSection";
import { VersionRow as VersionRowView, type VersionRowData } from "@/components/system/VersionRow";
import { unreleasedEmptyText, unreleasedRows } from "@/lib/unreleased";
import { CHECK_STALE_MS, versionFactsOf, versionHealth } from "@/lib/version-tone";

type KRow = { tone?: "ok" | "warn" | "danger" | "accent" };

const MIGRATION_ROW: Record<Exclude<MigrationRow["state"], "done">, { label: string; severity: Severity; how: (id: string) => string }> = {
  pending: { label: "pending", severity: "attention", how: () => "node ops/scripts/migrate.mjs --apply" },
  consent: { label: "needs your yes", severity: "attention", how: (id) => `node ops/scripts/migrate.mjs --apply ${id}` },
  manual: { label: "needs a decision", severity: "attention", how: () => "" },
  skipped: { label: "skipped", severity: "notice", how: (id) => `node ops/scripts/migrate.mjs --apply ${id}` },
  error: { label: "could not check", severity: "critical", how: () => "" },
};

const PACK_WORD: Record<PackStateRow["state"], { label: string; severity: Severity }> = {
  active: { label: "Running", severity: "success" },
  disabled: { label: "Off", severity: "notice" },
  incompatible: { label: "Not compatible", severity: "critical" },
  broken: { label: "Cannot run", severity: "critical" },
  legacy: { label: "Held", severity: "attention" },
};

type VersionRow = VersionRowData;

const short = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir;

/** What the core row says under its name: every reason it is not green (most serious first), the
 *  remote (versionHealth already names the branch, local commits and edits), a waiting release with
 *  how to take it, and the instance. */
function coreNote(s: InstallStatus, reasons: string[]): string | null {
  const parts = [...reasons];
  if (s.layout !== "versions") {
    if (s.behind == null) parts.push("no origin/main: releases arrive as bundles");
    else if (s.behind) parts.push(`${s.behind} commit${s.behind === 1 ? "" : "s"} behind origin/main`);
  }
  if (s.newerRelease) parts.push("Update now above, or node ops/scripts/upgrade.mjs from a plain terminal");
  if (s.instance?.name) parts.push(`instance ${s.instance.name}${s.instance.kind ? ` (${s.instance.kind})` : ""}`);
  return parts.length ? [...new Set(parts)].join(" · ") : null;
}

/** The core and every pack as one table: the release facts (lib/data/install.ts) joined with the pack state (lib/pack-state.ts) on the folder. */
export function versionRows(s: InstallStatus, packs: PackStateRow[]): VersionRow[] {
  const core = versionHealth(versionFactsOf(s, "core"));
  const onTag = (atTag: string | null, uncommitted: number) =>
    s.staging ? "dev clone" : atTag ? `v${atTag}${uncommitted ? `, ${uncommitted} local change${uncommitted === 1 ? "" : "s"}` : ", no local changes"}` : uncommitted ? `no, ${uncommitted} local change${uncommitted === 1 ? "" : "s"}` : "no";
  const rows: VersionRow[] = [
    {
      key: "core",
      name: "dodd-core",
      note: coreNote(s, core.reasons),
      installed: s.version,
      newest: s.newerRelease ?? s.version,
      state:
        core.tone === "danger"
          ? { label: "Update failed", severity: "critical" }
          : s.newerRelease
            ? { label: "Update waiting", severity: "attention" }
            : !s.atTag && !s.staging
              ? { label: "Not on a release", severity: "attention" }
              : { label: "Running", severity: core.tone === "ok" ? "success" : "notice" },
      onTag: onTag(s.atTag, s.uncommitted),
      pack: null,
    },
  ];
  const seen = new Set<string>();
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  for (const p of s.packs as PackRelease[]) {
    const st = packs.find((x) => same(x.dir, p.dir)) ?? null;
    if (st) seen.add(st.id);
    const health = versionHealth(versionFactsOf(s, p));
    const word = st ? PACK_WORD[st.state] : PACK_WORD.active;
    const off = st?.state === "disabled";
    rows.push({
      key: p.dir,
      name: p.name,
      note: off ? "Turned off on this machine; keeps its settings, caches and history" : st && st.state !== "active" ? st.reasons.map((r) => r.message).join("; ") || null : health.reasons.join(" · ") || null,
      installed: p.version,
      newest: p.newerRelease ?? p.version,
      state: p.newerRelease && (!st || st.state === "active") ? { label: "Update waiting", severity: "attention" } : word,
      onTag: onTag(p.atTag, p.uncommitted),
      pack: st,
    });
  }
  for (const st of packs.filter((x) => !seen.has(x.id))) {
    rows.push({
      key: st.dir,
      name: st.id,
      note: st.state === "disabled" ? "Turned off on this machine; keeps its settings, caches and history" : st.reasons.map((r) => r.message).join("; ") || short(st.dir),
      installed: st.version,
      newest: null,
      state: PACK_WORD[st.state],
      onTag: "not a release checkout",
      pack: st,
    });
  }
  return rows;
}

interface VersionNote {
  key: string;
  title: string;
  meta: string;
  severity: Severity;
}

function VersionsTable({ rows, notes }: { rows: VersionRow[]; notes: VersionNote[] }) {
  return (
    <section className="ds-sec" aria-labelledby="ds-versions">
      <h2 id="ds-versions" className="ds-h">
        Versions <span>· {rows.length}</span>
      </h2>
      <div className="ds-table-wrap">
        <table className="tbl ds-versions">
          <thead>
            <tr>
              <th scope="col">Checkout</th>
              <th scope="col">Installed</th>
              <th scope="col">Newest release</th>
              <th scope="col">State</th>
              <th scope="col" className="ds-col-tag">On a release tag</th>
              <th scope="col" className="ds-col-act">
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <VersionRowView key={r.key} row={r} />
            ))}
          </tbody>
        </table>
      </div>
      {notes.length ? (
        <ul className="ds-notes" aria-label="Packs held or outside their core version">
          {notes.map((n) => (
            <li key={n.key}>
              <SeverityChip severity={n.severity} label={n.severity === "critical" ? "Not compatible" : "Note"} />
              <Mono>{n.title}</Mono>
              <span>{n.meta}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function MigrationsSection({ status }: { status: InstallStatus }) {
  const waiting = status.migrations.filter((m) => m.state !== "done");
  const done = status.migrations.length - waiting.length;
  return (
    <section className="ds-sec" aria-labelledby="ds-migrations">
      <h2 id="ds-migrations" className="ds-h">
        Migrations waiting <span>· {waiting.length}</span>
      </h2>
      {status.migrationsError ? <ErrorBlock title="migrate.mjs failed" source="ops/scripts/migrate.mjs">{status.migrationsError}</ErrorBlock> : null}
      {waiting.length ? (
        <ul className="ds-migs">
          {waiting.map((m) => {
            const look = MIGRATION_ROW[m.state as Exclude<MigrationRow["state"], "done">];
            const cmd = look.how(m.id);
            return (
              <li key={m.id}>
                <div className="ds-mig-head">
                  <Mono>{m.id}</Mono>
                  <SeverityChip severity={look.severity} label={look.label} />
                  {m.detail ? <span className="ds-mig-detail">{m.detail}</span> : null}
                </div>
                {cmd ? (
                  <div className="ds-cmd">
                    <code>{cmd}</code>
                    <CopyValue value={cmd} label={`the command for ${m.id}`} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : !status.migrationsError ? (
        <p className="ds-empty">All {done} migrations are done: this workspace has every change this core expects (docs/shipping.md, &quot;Workspace migrations&quot;).</p>
      ) : null}
    </section>
  );
}

export function DoddStatus({ status, error, packs, packsError }: { status?: InstallStatus; error?: AsyncState<never>; packs: PackStateRow[]; packsError?: string }) {
  const waiting = status ? [...(status.newerRelease ? [`core ${status.version} -> ${status.newerRelease}`] : []), ...status.packs.filter((p) => p.newerRelease).map((p) => `${p.name} ${p.version} -> ${p.newerRelease}`)] : [];
  const last = status?.lastUpdate;
  const LAST: Record<string, { label: string; tone: KRow["tone"] }> = {
    updated: { label: "Updated", tone: "ok" },
    restarted: { label: "Restarted", tone: "ok" },
    "up-to-date": { label: "Nothing to update", tone: "ok" },
    "rolled-back": { label: "The update failed and was rolled back", tone: "danger" },
    failed: { label: "The update failed", tone: "danger" },
    blocked: { label: "The update was blocked", tone: "warn" },
    "rollback-incomplete": { label: "The update failed; the rollback left changed files alone", tone: "danger" },
    preparing: { label: "Preparing an update", tone: undefined },
    "rolling-back": { label: "Rolling back an update", tone: "warn" },
  };
  // A state this page does not know (a newer updater wrote it) is shown as its own text, never dropped.
  const lastLabel = (state: string) => LAST[state] ?? { label: `Update state: ${state}`, tone: undefined };
  const time = (iso?: string | null) => (iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : null);
  const CLI_LABEL: Record<string, string> = { updated: "completed", "up-to-date": "nothing to update", failed: "failed", cancelled: "cancelled" };
  const repoLine = (r: { name: string; version: string | null; revision: string | null; dir: string }) => `${r.name} ${r.version ?? "?"}${r.revision ? ` @ ${r.revision.slice(0, 9)}` : ""} (${r.dir})`;
  const updates = (s: InstallStatus): UpdRow[] => {
    const out: UpdRow[] = [];
    if (last && typeof last.state === "string") {
      const failed = !s.lastUpdateSuperseded && ["failed", "rolled-back", "rollback-incomplete"].includes(last.state);
      const blocked = !s.lastUpdateSuperseded && last.state === "blocked";
      out.push({
        key: "last",
        title: `${s.lastUpdateSuperseded ? "Earlier attempt: " : ""}${lastLabel(last.state).label}`,
        meta: [last.what?.join(", "), time(last.at)].filter(Boolean).join(" · ") || "the last one-click update",
        tone: s.lastUpdateSuperseded ? undefined : lastLabel(last.state).tone,
        alert: failed
          ? { tone: "danger", text: last.error || lastLabel(last.state).label }
          : blocked
            ? { tone: "warn", text: `${last.blockers?.length ?? 0} process(es) held the checkouts, so nothing was stopped or changed. Close them, then Update now again.` }
            : null,
        fields: [
          { label: "State", value: last.upgradeState && last.upgradeState !== last.state ? `${last.state} (the upgrade itself: ${last.upgradeState})` : last.state },
          { label: "Versions", list: last.what ?? [] },
          { label: "Error", value: last.error },
          ...(last.blockers?.length ? [{ label: "Blockers", list: last.blockers }] : []),
          { label: "Started", value: time(last.startedAt) },
          { label: "Last change", value: time(last.at) },
          { label: "Attempt", value: last.attempt, copy: true },
          { label: "Log", value: last.log, copy: true },
          { label: "Superseded", value: s.lastUpdateSuperseded ? "A later CLI upgrade verified the installed revisions; this attempt is retained as history." : null },
        ],
      });
    }
    const cli = s.lastCliUpgrade;
    if (cli) {
      const failed = cli.state === "failed" && !s.lastCliUpgradeSuperseded;
      out.push({
        key: "cli",
        title: `${s.lastCliUpgradeSuperseded ? "Earlier " : ""}CLI upgrade: ${CLI_LABEL[cli.state] ?? cli.state}`,
        meta: [cli.after.map((r) => `${r.name} ${r.version ?? "?"}`).join(", "), time(cli.at)].filter(Boolean).join(" · "),
        tone: (s.lastCliUpgradeSuperseded ? undefined : cli.state === "failed" ? "danger" : cli.state === "cancelled" ? undefined : "ok") as UpdRow["tone"],
        alert: failed ? { tone: "danger", text: cli.error || "The CLI upgrade failed; its log has the output." } : null,
        fields: [
          { label: "State", value: cli.state },
          { label: "Run", value: cli.parentAttempt ? "Part of a one-click update; its restart result is separate" : "Independent command-line run" },
          { label: "Parent attempt", value: cli.parentAttempt, copy: true },
          { label: "Before", list: cli.before.map(repoLine) },
          { label: "After", list: cli.after.map(repoLine) },
          { label: "Error", value: cli.error },
          { label: "Started", value: time(cli.startedAt) },
          { label: "Finished", value: time(cli.at) },
          { label: "Log", value: cli.log, copy: true },
          { label: "Superseded", value: s.lastCliUpgradeSuperseded ? "A later one-click update completed." : null },
        ],
      });
    }
    const c = s.lastCheck;
    const stale = c && Date.now() - Date.parse(c.checkedAt) > CHECK_STALE_MS;
    out.push(
      c
        ? {
            key: "check",
            title: `Releases checked ${time(c.checkedAt)}`,
            meta: c.errors.length ? "some fetches failed" : stale ? "more than two days ago: is the release-check job running?" : "by the release-check job (daily); the core and the packs",
            tone: c.errors.length || stale ? "warn" : "ok",
            alert: c.errors.length ? { tone: "warn", text: `Fetch failed: ${c.errors.join("; ")}` } : null,
            fields: [
              { label: "Checked", value: time(c.checkedAt) },
              {
                label: "Repos",
                list: c.repos.map((r) => `${r.name}: ${r.current ?? "?"}${r.newer?.length ? `, ${r.latest} is out` : ", up to date"}${r.atTag ? ` (at v${r.atTag})` : ""}${r.fetchError ? `, fetch failed: ${r.fetchError}` : ""}`),
              },
            ],
          }
        : { key: "check", title: "Releases not checked yet", meta: "the release-check job fetches the release tags daily", tone: "warn", fields: [] },
    );
    return out;
  };
  if (!status) {
    return (
      <div className="ds">
        <ErrorBlock title="The install check failed" source={error?.status === "error" ? error.source : "lib/data/install.ts"}>
          {error?.status === "error" ? error.message : "No install status."} Run node ops/scripts/doctor.mjs --ws &lt;workspace&gt; in the core for the full check.
        </ErrorBlock>
      </div>
    );
  }
  const rows = versionRows(status, packs);
  const notes: VersionNote[] = [
    ...status.packProblems.map((p, i) => ({ key: `${p.module}:${i}`, title: p.module, meta: p.message, severity: "critical" as Severity })),
    ...status.packNotes.map((n) => ({ key: `note-${n.pack}`, title: n.pack, meta: n.message, severity: "notice" as Severity })),
  ];
  return (
    <div className="ds">
      <div className="ds-tools">
        <Text role="meta" tone="muted">
          The full check is <Mono>node ops/scripts/doctor.mjs --ws &lt;workspace&gt;</Mono> in the core.
        </Text>
        <span className="ds-actions">
          <Link href="/system?job=release-check" className="c-btn c-btn--secondary">
            <span>Check for releases</span>
          </Link>
          {!status.staging ? <RestartButton /> : null}
        </span>
      </div>
      {!status.staging && waiting.length ? (
        <div className="upd-bar">
          <span>
            <b>{waiting.length === 1 ? "An update is waiting" : `${waiting.length} updates are waiting`}:</b> {waiting.join(", ")}
          </span>
          <UpdateButton waiting={waiting} />
        </div>
      ) : null}
      {!status.staging && last && !status.lastUpdateSuperseded && ["failed", "rolled-back", "blocked"].includes(last.state) ? (
        <UpdateFailureBar error={last.error || LAST[last.state]?.label || last.state} canRestart={last.state === "failed" || last.upgradeState === "updated"} />
      ) : null}
      {status.staging ? (
        <Text role="meta" tone="muted">
          This is the staging dashboard (the dev core on a copy of the workspace). Updates are for prod: release from the dev clone, then Update now on the prod dashboard.
        </Text>
      ) : null}
      {packsError ? <ErrorBlock title="The pack state could not be read" source="lib/pack-state.ts">{packsError}</ErrorBlock> : null}
      <VersionsTable rows={rows} notes={notes} />
      <MigrationsSection status={status} />
      <Stack gap={5}>
        <DetailSection title="Waiting for a release" rows={unreleasedRows(status.lastCheck)} emptyText={unreleasedEmptyText(status.lastCheck)} />
        <UpdatesSection rows={updates(status)} checkedAt={status.lastCheck?.checkedAt ?? null} />
      </Stack>
    </div>
  );
}

/** The context line of the page: the core's version, packs, releases and migrations waiting, the last check. */
export function statusLine(status: InstallStatus | undefined, packs: PackStateRow[]): string {
  if (!status) return "This install: its version and releases, the migrations it needs, and each pack.";
  const waiting = (status.newerRelease ? 1 : 0) + status.packs.filter((p) => p.newerRelease).length;
  const migs = status.migrations.filter((m) => m.state !== "done").length;
  const n = Math.max(status.packs.length, packs.length);
  const check = status.lastCheck ? `last check ${status.lastCheck.checkedAt.slice(0, 16).replace("T", " ")} UTC` : "releases not checked yet";
  return [`core ${status.version ?? "?"}`, `${n} pack${n === 1 ? "" : "s"}`, waiting ? `${waiting} release${waiting === 1 ? "" : "s"} waiting` : null, migs ? `${migs} migration${migs === 1 ? "" : "s"} waiting` : null, check].filter(Boolean).join(" · ");
}
