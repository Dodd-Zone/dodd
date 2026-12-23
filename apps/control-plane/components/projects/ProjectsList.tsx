"use client";

// The Projects list (frame 0046): which project needs you, and what each one is. A row opens the project.
// Pinned by scripts/projects-list.selftest.ts and e2e/specs/29-projects-list.spec.mjs.

import Link from "next/link";
import { scopeHref } from "@dodd/tasks/selectors";
import { Disclosure, InlineAlert, ProjectRow, TextLink } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import type { Loading } from "@/components/page/use-page-view";
import { order, pick, search, type ListFields } from "@/lib/pages/list-spec";
import type { ListedProject, ProjectsPage } from "@/lib/pages/projects";
import { counted, firstNames } from "@/lib/pages/words";

const byActivity = (a: ListedProject, b: ListedProject) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0);
const FIELDS: ListFields<ListedProject> = {
  q: search("Search projects", (p) => [p.key, p.name, p.purpose]),
  status: pick("Status", { active: "Active", paused: "Paused", archived: "Archived" }, (p) => p.status, "active"),
  sort: order({
    attention: ["Attention", (a, b) => b.weight - a.weight || byActivity(a, b)],
    activity: ["Last activity", byActivity],
    name: ["Name", (a, b) => a.name.localeCompare(b.name)],
  }, "attention"),
};

/** Tasks can show one project at a time, so each label has a link of its own: the first in the alert, and all of them in the fold if there are more. */
const LINKED = 3;
const openLabel = (label: string) => <TextLink key={label} as={Link} href={scopeHref("open", { project: label })} kind="filter" label={`Open ${label}`} />;
function OtherLabels({ labels }: Pick<ProjectsPage, "labels">) {
  if (!labels.length) return null;
  const tasks = labels.reduce((n, l) => n + l.open, 0);
  return (
    <>
      <InlineAlert
        tone="warning"
        text={`${counted(tasks, "task")} ${tasks === 1 ? "uses" : "use"} ${labels.length === 1 ? "a project label that is not a project" : "project labels that are not projects"}: ${firstNames(labels.map((l) => l.label), LINKED)}`}
        action={labels.slice(0, LINKED).map(({ label }) => openLabel(label))}
      />
      {labels.length > LINKED ? (
        <Disclosure label="Details" detail={counted(labels.length, "label")}>
          <ul>{labels.map(({ label, open }) => <li key={label}>{openLabel(label)}<span>{counted(open, "open task")}</span></li>)}</ul>
        </Disclosure>
      ) : null}
    </>
  );
}

/** Why a project's numbers may be too low. The file is named above the list. */
const taskUnread = (p: ListedProject) => (p.tasksUnread ? "A task of this project can't be read" : undefined);

export function ProjectsList({ view }: { view?: Loading<ProjectsPage> }) {
  return (
    <ListPage
      view={view}
      noun={["project", "projects"]}
      layout="project"
      fields={FIELDS}
      notes={(read) => <OtherLabels labels={read.labels} />}
      skeleton={{ rows: 8, note: true }}
      row={(p, clock) => (
        <ProjectRow
          key={p.key} as={Link} {...clock} href={`/projects/${encodeURIComponent(p.key)}`} recordKey={p.key} title={p.name} description={p.purpose}
          open={{ count: p.open, partial: taskUnread(p) }} overdue={{ count: p.overdue, partial: taskUnread(p) }} dueToday={{ count: p.dueToday, partial: taskUnread(p) }} decisions={{ count: p.decisions }}
          lastActivity={p.lastActivity} status={p.state}
        />
      )}
    />
  );
}
