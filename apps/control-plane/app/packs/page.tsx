// System > Packs (/packs, frame 0180; Q95): every installed pack as a register
// (version, state, pages, jobs on, release) and the selected pack's About as the
// inspector (?pack=<id>). The rail listed packs until v0.52; the six-item rail
// (Q82) moved them here and into the phone's More. A pack's own pages open
// under it (/packs/<id>/<page>) in the host frame. Turning packs on and off
// stays on Dodd status (Q96).

import { discoverJobDefinitions, jobSources } from "@dodd/jobs";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { PacksRegister, type PackRegisterRow } from "@/components/system/PacksRegister";
import { PackAboutBody, loadPackAbout, packStateChip, releaseLine } from "@/components/system/PackAbout";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { listPacks } from "@/lib/data/packs";
import { packReleases } from "@/lib/data/install";
import { jobsWithState } from "@/lib/jobs";
import { packStates, type PackStateRow } from "@/lib/pack-state";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

function safe<T>(f: () => T, fallback: T): T {
  try {
    return f();
  } catch {
    return fallback;
  }
}

export default async function PacksPage({ searchParams }: { searchParams: Promise<{ pack?: string }> }) {
  const sp = await searchParams;
  const loaded = safe(() => listPacks(), []);
  const states = safe(() => packStates(ROOT, WORKSPACE_ROOT), [] as PackStateRow[]);
  const releases = await packReleases(safe(() => jobSources(ROOT, WORKSPACE_ROOT).moduleRoots, [] as string[])).catch(() => []);
  const defs = safe(() => discoverJobDefinitions(ROOT, WORKSPACE_ROOT).jobs, [] as { name: string; module: string }[]);
  const enabled = new Map(safe(() => jobsWithState(), []).map((j) => [j.name, j.enabled]));
  const stateOf = (id: string, dir: string) => states.find((s) => s.id === id) ?? states.find((s) => s.dir.toLowerCase() === dir.toLowerCase()) ?? null;
  const relOf = (dir: string) => releases.find((r) => r.dir.toLowerCase() === dir.toLowerCase()) ?? null;

  const rows: PackRegisterRow[] = [
    ...loaded.map((p) => {
      const mods = new Set(p.modules.map((m) => m.name));
      const js = defs.filter((d) => mods.has(d.module));
      const rel = relOf(p.dir);
      return {
        id: p.id,
        label: p.label,
        version: p.version,
        state: packStateChip(stateOf(p.id, p.dir)),
        pages: p.pages.length,
        jobsOn: js.filter((j) => enabled.get(j.name)).length,
        jobs: js.length,
        release: rel?.atTag ? `v${rel.atTag}` : rel?.newerRelease ? `${rel.newerRelease} out` : null,
      };
    }),
    ...states
      .filter((s) => !loaded.some((p) => p.id === s.id))
      .map((s) => ({ id: s.id, label: s.id, version: s.version, state: packStateChip(s), pages: 0, jobsOn: 0, jobs: 0, release: null })),
  ];

  // Every pack's About, rendered here: the inspector follows the selection without a server round trip
  // (the register selects the first pack on a desktop, R4). An address naming a pack not listed still opens it.
  const ids = rows.map((r) => r.id);
  if (sp.pack && !ids.includes(sp.pack)) ids.push(sp.pack);
  const abouts = Object.fromEntries(
    await Promise.all(
      ids.map(async (id) => {
        const about = await loadPackAbout(id, releases);
        const head =
          about.kind === "pack"
            ? { title: about.pack.label, key: about.pack.id, state: packStateChip(stateOf(about.pack.id, about.pack.dir)), meta: `${about.pack.version ?? "no version"} · ${releaseLine(about.release).text}` }
            : about.kind === "unavailable"
              ? { title: about.row.id, key: about.row.id, state: packStateChip(about.row), meta: about.row.version ?? "" }
              : { title: id, key: id, state: { severity: "notice" as const, label: "Not installed" }, meta: "" };
        return [id, { ...head, body: <PackAboutBody data={about} /> }] as const;
      }),
    ),
  );
  const running = rows.filter((r) => r.state.label === "Running").length;
  const off = rows.filter((r) => r.state.label === "Off").length;
  const bad = rows.length - running - off;
  const pages = rows.reduce((n, r) => n + r.pages, 0);
  const sub = rows.length
    ? `${rows.length} pack${rows.length === 1 ? "" : "s"} · ${running} running${off ? ` · ${off} off` : ""}${bad ? ` · ${bad} not compatible or unavailable` : ""} · ${pages} page${pages === 1 ? "" : "s"}`
    : "No pack is installed";

  return (
    <div className="sys">
      <PageHeading title="System" sub={sub} />
      <div className="sys-body">
        <div className="pk-register">
          {rows.length ? (
            <PacksRegister rows={rows} abouts={abouts} />
          ) : (
            <EmptyBlock title="No pack is installed">Packs add pages, jobs and integrations. Install one with upgrade.mjs or the pack&apos;s own instructions; Dodd status shows what this install has.</EmptyBlock>
          )}
        </div>
      </div>
    </div>
  );
}

export const metadata = pageMeta("/packs");
