// Workspace (frame 0111): the workspace in three counts (projects, active
// missions, inbox notes / inbound items) and each project's open tasks and what
// waits for the owner in it. Missions is a @dodd/ui Metric that opens /missions, which starts on
// the active ones: the same count. Server-safe. A count that could not be read shows "–" and the
// block names what failed; it is never shown as zero.

import Link from "next/link";
import { Metric } from "@dodd/ui/metric";
import { EmptyBlock, LoadingBlock } from "@/components/ui/StateBlocks";

export interface WorkspaceProject {
  key: string;
  name: string;
  accent?: string;
  open: number;
  /** What waits for the owner; null: not known. */
  questions: number | null;
  status: string;
}

export interface WorkspaceData {
  projects: WorkspaceProject[] | null;
  missions: number | null;
  inbox: number | null;
  inbound: number | null;
  unreadable: string[];
}

/** Project rows shown before "N more". */
const ROWS = 6;

const n = (v: number | null) => (v === null ? "–" : String(v));

export function WorkspaceSummary({ data }: { data: WorkspaceData }) {
  const projects = data.projects ?? [];
  return (
    <section className="s-section td-ws" id="td-ws" aria-labelledby="td-ws-h">
      <header className="s-section-head">
        <h2 id="td-ws-h" className="t-label">
          Workspace
        </h2>
        <span className="p-spacer" />
        <Link className="a-link t-meta" href="/projects">
          All projects
        </Link>
      </header>
      <div className="td-ws-counts">
        <dl>
          <dt>Projects</dt>
          <dd>{data.projects ? projects.length : "–"}</dd>
        </dl>
        <Metric label="Missions" value={data.missions} href="/missions" as={Link} layout="card" />
        <dl>
          <dt>Inbox / Inbound</dt>
          <dd>
            {n(data.inbox)} / {n(data.inbound)}
          </dd>
        </dl>
      </div>
      {projects.length ? (
        <ul className="td-ws-list">
          {projects.slice(0, ROWS).map((p) => (
            <li key={p.key}>
              <Link href={`/projects/${encodeURIComponent(p.key)}`} style={{ ["--c" as string]: p.accent ?? undefined }}>
                <span className="td-ws-key">{p.key}</span> · {p.name}
              </Link>
              <span className="td-ws-n">
                {p.open} open · {p.questions === null ? "– waiting" : p.questions ? `${p.questions} waiting` : p.status}
              </span>
            </li>
          ))}
          {projects.length > ROWS ? (
            <li>
              <Link href="/projects">{projects.length - ROWS} more</Link>
            </li>
          ) : null}
        </ul>
      ) : data.projects ? (
        <EmptyBlock title="No projects yet">Projects show here once a project manifest or a task names one.</EmptyBlock>
      ) : null}
      {data.unreadable.length ? (
        <p className="td-cont-note" data-tone="warn">
          Could not read: {data.unreadable.join(", ")}.
        </p>
      ) : null}
    </section>
  );
}

/** Shown while the Workspace block streams in. */
export function WorkspaceLoading() {
  return (
    <section className="s-section td-ws" id="td-ws" aria-labelledby="td-ws-h" aria-busy="true">
      <header className="s-section-head">
        <h2 id="td-ws-h" className="t-label">
          Workspace
        </h2>
      </header>
      <LoadingBlock title="Reading the workspace" rows={3} />
    </section>
  );
}
