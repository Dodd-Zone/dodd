// The project register (frame 0112 W7): one row per project with its status, repositories, open
// tasks and the questions waiting on the owner; a table beside the rail, a list of cards on a phone
// (760px and under). Both carry the same data and links. A project opens at /projects/<KEY>.
// Styles: app/styles/missions.css (the shared register) and app/styles/projects.css.
// Pinned by scripts/project-hub.selftest.ts.

import Link from "next/link";
import { StatusTag, type TagTone } from "@/components/ui/StatusTag";
import type { ProjectCard } from "@/lib/projects-model";

/** One status vocabulary (DS13): active is the doing tone, paused waits, archived is off. */
const TONE: Record<string, TagTone> = { active: "doing", paused: "waiting", archived: "off" };

export function ProjectStatus({ status }: { status: string }) {
  const word = status ? status.charAt(0).toUpperCase() + status.slice(1) : "Unknown";
  return (
    <StatusTag tone={TONE[status] ?? "todo"}>
      {word}
    </StatusTag>
  );
}

const scope = (p: ProjectCard) => (p.repos.length ? p.repos.join(", ") : p.kind ?? "No repository");
const missionsWord = (p: ProjectCard) => (p.missions.length ? `${p.missions.length} mission${p.missions.length === 1 ? "" : "s"}` : "No missions");

export function ProjectRegister({ projects, selected, onSelect }: { projects: ProjectCard[]; selected: string | null; onSelect: (key: string, opener: HTMLElement) => void }) {
  return (
    <>
      <div className="mr-wrap" role="region" aria-label="Project register" tabIndex={0}>
        <table className="mr-table pj-table">
          <thead>
            <tr>
              <th scope="col">Project</th>
              <th scope="col">Status</th>
              <th scope="col" className="pj-repos">Repositories</th>
              <th scope="col" className="pj-ws">Workspace</th>
              <th scope="col" className="pj-num">Open</th>
              <th scope="col" className="pj-num">Decisions</th>
              <th scope="col"><span className="sr-only">Details</span></th>
            </tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.key} data-selected={p.key === selected || undefined}>
                <td>
                  <Link href={`/projects/${p.key}`}>{p.name}</Link>
                  <small className="mr-key">{p.key} · {missionsWord(p)}</small>
                </td>
                <td><ProjectStatus status={p.status} /></td>
                <td className="pj-scope pj-repos">{scope(p)}</td>
                <td className="pj-ws">{p.source === "manifest" ? "Native overview" : "Tasks only"}</td>
                <td className="pj-num">{p.open}{p.late ? <small className="pj-late"><span className="pj-late-dot" aria-hidden="true"> · </span>{p.late} overdue</small> : null}</td>
                <td className="pj-num">{p.questions}</td>
                <td>
                  <button type="button" className="pj-more" aria-expanded={p.key === selected} aria-label={`Details: ${p.name}`} onClick={(e) => onSelect(p.key, e.currentTarget)}>
                    Details
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mr-cards" aria-label="Project register">
        {projects.map((p) => (
          <li key={p.key}>
            <p className="mr-card-top">
              <span>{p.key} · {scope(p)}</span>
              <ProjectStatus status={p.status} />
            </p>
            <Link className="mr-card-title" href={`/projects/${p.key}`}>{p.name}</Link>
            <p className="mr-card-meta">
              <span>{p.open} open{p.late ? ` (${p.late} overdue)` : ""}</span>
              <span>{p.questions} decision{p.questions === 1 ? "" : "s"}</span>
              <span>{missionsWord(p)}</span>
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
