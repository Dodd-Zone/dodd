// What a pack installs (frame 0180): a summary strip (version, modules, jobs on, pages), its pages with Open page, the checkout, and
// one block per module with its jobs (Open in Jobs), its config values and the secrets it names. It stands in the side panel of
// System > Versions and updates (?pack=<id>), and in place of a pack's page while the pack is off. The data is lib/data/pack-about.ts.
//
// PackHostBar is the frame a pack's pages share (0188, 0181): the pack and its version, and About and its pages as one switch.

import Link from "next/link";
import { CopyValue } from "@/components/primitives/CopyValue";
import { SeverityChip, type Severity } from "@/components/ui/Chips";
import { Segmented } from "@/components/ui/Segmented";
import type { PackAboutData } from "@/lib/data/pack-about";
import { describeCron, ago } from "@/lib/format/display";
import { isPackOff } from "@/lib/pack-row";
import { releaseTagText } from "@/lib/version-rows";

/** Where a pack stands in the list, with its panel open. */
const inVersions = (id: string) => `/system?tab=versions&pack=${encodeURIComponent(id)}`;

const show = (v: unknown): string => (v === undefined || v === null || v === "" ? "not set" : typeof v === "string" ? v : JSON.stringify(v));

/** How the checkout stands against its releases, worst first. */
function releaseLine(release: { newer: string | null; atTag: string | null; uncommitted: number } | null): { severity: Severity; text: string } {
  if (release?.newer) return { severity: "attention", text: `${release.newer} is out` };
  if (release?.uncommitted) return { severity: "attention", text: `${release.uncommitted} uncommitted change${release.uncommitted === 1 ? "" : "s"}` };
  if (release?.atTag) return { severity: "success", text: `at release v${release.atTag}` };
  return { severity: "notice", text: releaseTagText(release) };
}

const Checkout = ({ dir, version }: { dir: string; version: string | null }) => (
  <dl className="pk-kv">
    <dt>Folder</dt>
    <dd className="pk-path"><code>{dir}</code><CopyValue value={dir} label="the folder path" /></dd>
    <dt>Version</dt>
    <dd>{version ?? "none"}</dd>
  </dl>
);

/** `inList`: it stands beside the list, so nothing in it leads back there. */
export function PackAboutBody({ data, inList }: { data: PackAboutData; inList?: boolean }) {
  if (data.kind === "missing") {
    return (
      <div className="pk-about">
        <p className="pulse-dim" role="status">There is no pack &quot;{data.id}&quot; in this workspace. It may have been removed or renamed.</p>
      </div>
    );
  }
  if (data.kind === "unread") {
    return (
      <div className="pk-about">
        <p className="pk-lead"><b>This pack is installed, and what it holds is not loaded.</b></p>
        {data.why.map((text) => <p key={text}>{text}</p>)}
        <Checkout dir={data.dir} version={data.version} />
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
        {inList ? null : (
          <p className="pulse-dim">
            {off ? "Turn it on with its switch in " : "Its row is in "}
            <Link href={inVersions(data.row.id)} className="a-link">Versions and updates</Link>.
          </p>
        )}
        <Checkout dir={data.row.dir} version={data.row.version} />
      </div>
    );
  }
  const { pack, jobs, config, release } = data;
  const all = Object.values(jobs ?? {}).flat();
  const on = all.filter((j) => j.enabled).length;
  const rel = releaseLine(release);
  return (
    <div className="pk-about">
      {pack.description ? <p className="pk-lead">{pack.description}</p> : null}
      <dl className="pk-strip" aria-label="Pack summary">
        <div><dt>Version</dt><dd>{pack.version ?? "none"}</dd></div>
        <div><dt>Modules</dt><dd>{pack.modules.length}</dd></div>
        <div><dt>Jobs</dt><dd>{jobs ? `${on} of ${all.length} on` : "Not known"}</dd></div>
        <div><dt>Pages</dt><dd>{pack.pages.length}</dd></div>
      </dl>

      {pack.pages.length ? (
        <section className="pk-sec" aria-label="Pages">
          <h3 className="pk-sec-h">Pages</h3>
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
        <h3 className="pk-sec-h">Checkout</h3>
        <dl className="pk-kv">
          <dt>Folder</dt>
          <dd className="pk-path"><code>{pack.dir}</code><CopyValue value={pack.dir} label="the folder path" /></dd>
          <dt>Id</dt>
          <dd><code>{pack.id}</code></dd>
          <dt>Release</dt>
          <dd><SeverityChip severity={rel.severity} label={rel.text} /></dd>
          <dt>Updates</dt>
          <dd>Together with the core and every other pack, in one update.</dd>
        </dl>
      </section>

      {pack.modules.map((m) => {
        const rows = jobs?.[m.name] ?? [];
        const cfg = Object.entries(config[m.name] ?? {});
        return (
          <section key={m.name} className="pk-sec" aria-label={`Module ${m.name}`}>
            <h3 className="pk-sec-h">Module · {m.name}{jobs ? ` · ${rows.length} job${rows.length === 1 ? "" : "s"}` : ""}</h3>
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
              <p className="pulse-dim">{jobs ? "No jobs: this module adds pages, cards or config only." : "Its jobs could not be read."}</p>
            )}
            {cfg.length ? (
              <>
                <h4 className="pk-sub-h">Config</h4>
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
                <h4 className="pk-sub-h" title="Names only. Each pack script loads its own env file, so presence is not checked here.">Secrets it names</h4>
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

/** The host frame of a pack's own pages: the pack, and About and its pages as one switch. */
export function PackHostBar({ pack, current }: { pack: { id: string; label: string; version: string | null; pages: { id: string; label: string; href: string }[] }; current: string }) {
  return (
    <nav className="pk-host" aria-label={`${pack.label} pages`}>
      <code className="pk-host-id">
        {pack.id}
        {pack.version ? ` ${pack.version}` : ""}
      </code>
      <Segmented label={`${pack.label}: About and pages`} value={current} options={[{ id: "about", label: "About", href: inVersions(pack.id) }, ...pack.pages.map((p) => ({ id: p.id, label: p.label, href: p.href }))]} />
    </nav>
  );
}
