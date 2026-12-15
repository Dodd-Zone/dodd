// A pack's About (frame 0180), generated from what the pack installs: a summary
// strip (version, modules, jobs on, pages), its pages with Open page, the
// checkout, one block per module with its jobs (Open in Jobs), its config values
// and the secrets it names. Drawn as the inspector of System > Packs
// (/packs?pack=<id>) and as the About of a pack's own page (/packs/<id>).
// Secret values never reach this page; even their presence is not checked here,
// since each pack script loads its own env file (docs/modules-and-packs.md).
// Turning a pack off or on has one home, Dodd status (Q96).
//
// PackHostBar is the frame a pack's pages share (0188, 0181): Back to Packs,
// the pack and its version, and About and its pages as one switch.

import Link from "next/link";
import { discoverJobDefinitions, jobSources } from "@dodd/jobs";
import { CopyValue } from "@/components/primitives/CopyValue";
import { SeverityChip, type Severity } from "@/components/ui/Chips";
import { Icon } from "@/components/ui/Icon";
import { Segmented } from "@/components/ui/Segmented";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { listPacks, type PackInfo } from "@/lib/data/packs";
import { contributions } from "@/lib/data/contributions";
import { packReleases } from "@/lib/data/install";
import { releaseTagText } from "@/lib/version-rows";
import { jobsWithState } from "@/lib/jobs";
import { packStates, isPackOff, type PackStateRow } from "@/lib/pack-state";
import { describeCron, ago } from "@/lib/format/display";

const show = (v: unknown): string => (v === undefined || v === null || v === "" ? "not set" : typeof v === "string" ? v : JSON.stringify(v));

export interface PackJob {
  name: string;
  enabled: boolean | null;
  cron: string | null;
  last: { status: string; at: string } | null;
}

export type PackAboutData =
  | {
      kind: "pack";
      pack: PackInfo;
      jobs: Record<string, PackJob[]>;
      config: Record<string, Record<string, unknown>>;
      release: { newer: string | null; atTag: string | null; uncommitted: number } | null;
    }
  | { kind: "unavailable"; row: PackStateRow }
  | { kind: "missing"; id: string };

/** Everything the About of pack `id` shows; `releases` is passed in when the caller already read them. */
export async function loadPackAbout(id: string, releases?: Awaited<ReturnType<typeof packReleases>>): Promise<PackAboutData> {
  const pack = listPacks().find((p) => p.id === id);
  if (!pack) {
    const row = packStates(ROOT, WORKSPACE_ROOT).find((p) => p.id === id);
    return row ? { kind: "unavailable", row } : { kind: "missing", id };
  }
  const names = new Set(pack.modules.map((m) => m.name));
  const defs = discoverJobDefinitions(ROOT, WORKSPACE_ROOT).jobs.filter((j) => names.has(j.module));
  const state = new Map(jobsWithState().map((j) => [j.name, j]));
  const jobs: Record<string, PackJob[]> = {};
  for (const j of defs) {
    const s = state.get(j.name);
    (jobs[j.module] ??= []).push({ name: j.name, enabled: s ? s.enabled : null, cron: s?.cron ?? null, last: s?.lastRun ? { status: s.lastRun.status, at: s.lastRun.startedAt } : null });
  }
  let release: { newer: string | null; atTag: string | null; uncommitted: number } | null = null;
  try {
    const all = releases ?? (await packReleases(jobSources(ROOT, WORKSPACE_ROOT).moduleRoots));
    const p = all.find((x) => x.dir.toLowerCase() === pack.dir.toLowerCase());
    if (p) release = { newer: p.newerRelease, atTag: p.atTag, uncommitted: p.uncommitted };
  } catch {
    /* the rest of the About still renders */
  }
  return { kind: "pack", pack, jobs, config: contributions().config, release };
}

/** How the checkout stands against its releases, worst first. */
export function releaseLine(release: { newer: string | null; atTag: string | null; uncommitted: number } | null): { severity: Severity; text: string } {
  if (release?.newer) return { severity: "attention", text: `${release.newer} is out` };
  if (release?.uncommitted) return { severity: "attention", text: `${release.uncommitted} uncommitted change${release.uncommitted === 1 ? "" : "s"}` };
  if (release?.atTag) return { severity: "success", text: `at release v${release.atTag}` };
  return { severity: "notice", text: releaseTagText(release) };
}

/** The pack's state as the register and About show it: Running, Off, Not compatible, Unavailable. */
export function packStateChip(row: PackStateRow | null): { severity: Severity; label: string } {
  if (!row || row.state === "active" || row.state === "legacy") return { severity: "success", label: "Running" };
  if (isPackOff(row)) return { severity: "notice", label: "Off" };
  if (row.state === "incompatible") return { severity: "critical", label: "Not compatible" };
  return { severity: "critical", label: "Unavailable" };
}

/**
 * `level` is the heading level of the body's sections: 2 on the pack's own page (under its h1),
 * 3 in the /packs inspector, whose title is already an h2. Sub-sections sit one level below.
 */
export function PackAboutBody({ data, level = 3 }: { data: PackAboutData; level?: 2 | 3 }) {
  if (data.kind === "missing") {
    return (
      <div className="pk-about">
        <p className="pulse-dim" role="status">There is no pack {data.id} on this machine. It may have been removed or renamed.</p>
      </div>
    );
  }
  if (data.kind === "unavailable") {
    const off = isPackOff(data.row);
    return (
      <div className="pk-about">
        <p className="pk-lead">
          <b>{off ? "This pack is turned off." : "This pack is installed and its pages are unavailable."}</b>{" "}
          {off ? "It keeps its settings, caches and history, and shows no pages and runs no jobs until it is turned on again." : data.row.reasons.map((r) => r.message).join(" ")}
        </p>
        <p className="pulse-dim">
          {off ? "Turn it on in " : "See "}
          <Link href="/status" className="a-link">Dodd status</Link>, in the Versions table.
        </p>
        <dl className="pk-kv">
          <dt>Folder</dt>
          <dd className="pk-path"><code>{data.row.dir}</code><CopyValue value={data.row.dir} label="the folder path" /></dd>
          <dt>Version</dt>
          <dd>{data.row.version ?? "none"}</dd>
        </dl>
      </div>
    );
  }
  const { pack, jobs, config, release } = data;
  const all = Object.values(jobs).flat();
  const on = all.filter((j) => j.enabled).length;
  const rel = releaseLine(release);
  const H = level === 2 ? "h2" : "h3";
  const Sub = level === 2 ? "h3" : "h4";
  return (
    <div className="pk-about">
      {pack.description ? <p className="pk-lead">{pack.description}</p> : null}
      <dl className="pk-strip" aria-label="Pack summary">
        <div><dt>Version</dt><dd>{pack.version ?? "none"}</dd></div>
        <div><dt>Modules</dt><dd>{pack.modules.length}</dd></div>
        <div><dt>Jobs</dt><dd>{on} of {all.length} on</dd></div>
        <div><dt>Pages</dt><dd>{pack.pages.length}</dd></div>
      </dl>

      {pack.pages.length ? (
        <section className="pk-sec" aria-label="Pages">
          <H className="pk-sec-h">Pages</H>
          <ul className="pk-pages">
            {pack.pages.map((p) => (
              <li key={p.id}>
                <span>
                  <b>{p.label}</b>
                  {p.description ? <small>{p.description}</small> : null}
                </span>
                <Link href={p.href} className="c-btn c-btn--secondary"><span>Open page</span></Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="pk-sec" aria-label="Checkout">
        <H className="pk-sec-h">Checkout</H>
        <dl className="pk-kv">
          <dt>Folder</dt>
          <dd className="pk-path"><code>{pack.dir}</code><CopyValue value={pack.dir} label="the folder path" /></dd>
          <dt>Id</dt>
          <dd><code>{pack.id}</code></dd>
          <dt>Release</dt>
          <dd><SeverityChip severity={rel.severity} label={rel.text} /></dd>
          <dt>Updates</dt>
          <dd>With the core&apos;s, from <Link href="/status" className="a-link">Dodd status</Link> (Update now) or upgrade.mjs.</dd>
        </dl>
      </section>

      {pack.modules.map((m) => {
        const rows = jobs[m.name] ?? [];
        const cfg = Object.entries(config[m.name] ?? {});
        return (
          <section key={m.name} className="pk-sec" aria-label={`Module ${m.name}`}>
            <H className="pk-sec-h">Module · {m.name} · {rows.length} job{rows.length === 1 ? "" : "s"}</H>
            {rows.length ? (
              <ul className="pk-jobs">
                {rows.map((j) => (
                  <li key={j.name}>
                    <code>{j.name}</code>
                    <span className="pk-job-when" title={j.last ? `last run ${j.last.status}, ${ago(j.last.at)}` : "never run"}>{describeCron(j.cron) ?? j.cron ?? "manual"}</span>
                    <SeverityChip severity={j.enabled ? "success" : "notice"} label={j.enabled === null ? "?" : j.enabled ? "On" : "Off"} />
                    <Link href={`/system?job=${encodeURIComponent(j.name)}`} className="a-link">Open in Jobs</Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="pulse-dim">No jobs: this module adds pages, cards or config only.</p>
            )}
            {cfg.length ? (
              <>
                <Sub className="pk-sub-h">Config</Sub>
                <dl className="pk-kv">
                  {cfg.map(([k, v]) => (
                    <div key={k} className="pk-fact">
                      <dt><code>{k}</code></dt>
                      <dd><code>{show(v)}</code></dd>
                    </div>
                  ))}
                </dl>
              </>
            ) : null}
            {m.secrets.length ? (
              <>
                <Sub className="pk-sub-h" title="Names only. Each pack script loads its own env file, so presence is not checked here.">Secrets it names</Sub>
                <p className="pk-chips">
                  {m.secrets.map((s) => (
                    <code key={s} className="jtag">{s}</code>
                  ))}
                </p>
              </>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

/** The host frame of a pack's own pages: Back to Packs, the pack, and About and its pages as one switch. */
export function PackHostBar({ pack, current }: { pack: { id: string; label: string; version: string | null; pages: { id: string; label: string; href: string }[] }; current: string }) {
  return (
    <nav className="pk-host" aria-label={`${pack.label} pages`}>
      <Link href="/packs" className="pk-host-back">
        <Icon name="chevron" size={14} />
        <span>Packs</span>
      </Link>
      <code className="pk-host-id">
        {pack.id}
        {pack.version ? ` ${pack.version}` : ""}
      </code>
      <Segmented label={`${pack.label}: About and pages`} value={current} options={[{ id: "about", label: "About", href: `/packs/${pack.id}` }, ...pack.pages.map((p) => ({ id: p.id, label: p.label, href: p.href }))]} />
    </nav>
  );
}
