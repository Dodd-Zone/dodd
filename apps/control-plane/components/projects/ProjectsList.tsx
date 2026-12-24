"use client";

// The Projects list (frame 0046): which project needs you, and what each one is. A row opens the project.
// Pinned by scripts/projects-list.selftest.ts and e2e/specs/29-projects-list.spec.mjs.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { scopeHref } from "@dodd/tasks/selectors";
import { Button, Disclosure, InlineAlert, ProjectRow, TextLink } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useOpenedEarly } from "@/components/page/use-opened-early";
import type { Loading } from "@/components/page/use-page-view";
import { order, pick, search, type ListFields } from "@/lib/pages/list-spec";
import type { PageView } from "@/lib/pages/page-view";
import type { ListedProject, ProjectsPage } from "@/lib/pages/projects";
import { counted, firstNames, rowNumbers } from "@/lib/pages/words";
import { NOT_COUNTED, pausedWords } from "@/lib/review-paused";
import { AddProject } from "./AddProject";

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

/** The keys that are taken, as far as they could be read. A project whose file is broken has one, too. */
const keysOf = (read?: PageView<ProjectsPage>) => (read ? [...read.rows.map((p) => p.key), ...read.partial.flatMap((p) => (p.item ? [p.name] : []))] : []);

export function ProjectsList({ view }: { view?: Loading<ProjectsPage> }) {
  const router = useRouter();
  /** While a project is added: the keys that were taken when the dialog opened. */
  const [adding, setAdding] = useOpenedEarly<string[]>("add-project", !view);
  const add = (taken: string[], variant?: "primary") => <Button variant={variant} icon="plus" onClick={() => setAdding(taken)}>Add project</Button>;
  return (
    <>
      <ListPage
        view={view}
        noun={["project", "projects"]}
        layout="project"
        fields={FIELDS}
        toolbar={(_, __, read) => ({ action: add(keysOf(read as PageView<ProjectsPage> | undefined), "primary") })}
        start={add([])}
        notes={(read) => <>
          {read.uncounted ? <InlineAlert tone="warning" text={`${NOT_COUNTED}. ${pausedWords("activation", true).why}`} action={<TextLink as={Link} href="/review" label="Open Review" />} /> : null}
          <OtherLabels labels={read.labels} />
        </>}
        skeleton={{ rows: 8, note: true }}
        row={(p, clock) => (
          <ProjectRow
            key={p.key} as={Link} {...clock} href={`/projects/${encodeURIComponent(p.key)}`} recordKey={p.key} title={p.name} description={p.purpose}
            {...rowNumbers(p)} lastActivity={p.lastActivity} status={p.state}
          />
        )}
      />
      {view && adding ? (
        <AddProject
          takenKeys={adding}
          onClose={() => setAdding(null)}
          onCreated={({ key }) => {
            setAdding(null);
            router.push(`/projects/${encodeURIComponent(key)}?tab=settings`);
          }}
        />
      ) : null}
    </>
  );
}
