// What can be searched, filtered and sorted on the Library page, and what an address from before this page becomes. Pure; pinned by
// scripts/library-list.selftest.ts.

import { statusOf, type StatusName } from "@dodd/ui/status/html";
import { NONE } from "@/lib/filter-params";
import { kindLabel } from "@/lib/format/display";
import { inboxHref } from "@/lib/inbox-notes";
import { ROADMAP_STATUS } from "@/lib/roadmap-view";
import { ALL, choose, linked, order, pick, search, several, type ListFields } from "./list-spec";
import type { LibraryPage, ListedDocument } from "./library";
import { statusMark } from "./mission-fields";

/** A captured note is a "note" here; every other type goes by the name the workspace gives it. */
export const typeOf = (kind: string) => (kind === "inbox-item" ? "note" : kind);
export const typeLabel = (kind: string) => (kind === "inbox-item" ? "Note" : kindLabel(kind));
/** Folders of the workspace's content stand under content/, those of its modules and packs do not. */
export const placeOf = (id: string) => (/^(modules|packs)\//.test(id) ? id : `content/${id}`);
/** What a folder of content/ is called in a sentence. */
export const FOLDERS: Record<string, string> = { missions: "Missions", vault: "Vault", "ops-runs": "Reports", inbox: "Brain dump", tasks: "Tasks", projects: "Projects", roadmaps: "Roadmaps" };
/** What a file or a folder is called where its title isn't known: a README by its folder. */
export const shortName = (id: string) => id.replace(/\/(README|summary|SKILL)\.md$/, "").split("/").pop()!.replace(/\.md$/, "");
/** Its address beside the list, and that of its own page. */
export const itemHref = (id: string) => `/library?item=${encodeURIComponent(id)}`;
export const itemPage = (id: string) => `/library/item/${id.split("/").map(encodeURIComponent).join("/")}`;

/** The page where it is worked with, for the documents that are more than a text. */
export function homeOf({ id, kind, slug }: Pick<ListedDocument, "id" | "kind" | "slug">): { label: string; href: string } | null {
  const folder = encodeURIComponent(id.split("/").at(-2) ?? "");
  const task = /^tasks\/(T-\d{4,})/.exec(id)?.[1];
  if (kind === "mission" && slug) return { label: "Open mission", href: `/missions?mission=${encodeURIComponent(slug)}` };
  if (kind === "lesson") return { label: "Open in Lessons", href: `/library/lessons?lesson=${folder}` };
  if (kind === "roadmap") return { label: "Open roadmap", href: `/roadmaps/${folder}` };
  if (kind === "task" && task) return { label: "Open the task", href: `/tasks?task=${task}` };
  return kind === "inbox-item" ? { label: "Open in Inbox", href: inboxHref(id) } : null;
}
/** Whether the owner has read it is known of a report only. */
export const isUnread = (d: ListedDocument) => d.kind === "report" && !d.reviewed;

/** `word`: the name of the status, where the label says more than that ("Overdue"). */
export interface DocumentState { kind: StatusName; label: string; word?: string }
/** A task whose file can't be read, in the words of the page Tasks: a status that still stands in it says nothing. */
export const UNREADABLE: DocumentState = { kind: "unknown", label: "File can't be read" };
/** Words of the files that the status set doesn't know by themselves. */
const SAID: Record<string, StatusName> = { accepted: "done", "in progress": "running", "on hold": "off", archived: "off", superseded: "skipped", retired: "skipped" };
/** The state of a document in the words of the page it is worked with on; for every other kind the word of its file as a label: "in-progress" is "In progress". */
export function stateOfDocument({ kind, status, state }: Pick<ListedDocument, "kind" | "status" | "state">): DocumentState | undefined {
  if (state || !status) return state;
  if (kind === "mission") return statusMark(status);
  if (kind === "roadmap" && Object.hasOwn(ROADMAP_STATUS, status)) return ROADMAP_STATUS[status];
  const said = statusOf(status.replace(/[-_]+/g, " ").replace(/^completed$/i, "complete"), SAID);
  return { ...said, label: said.label.charAt(0).toUpperCase() + said.label.slice(1) };
}

const DAY = 86_400_000;
const AGES = { "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days" };
const each = (values: Iterable<string | null | undefined>) => [...new Set([...values].filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b));
const named = (values: string[]) => Object.fromEntries(values.map((v) => [v, v]));

/** The documents that hold the words `term` in their text, as the server found them. */
export interface TextHits {
  term: string;
  ids: ReadonlySet<string>;
}

export function libraryFields(view?: LibraryPage & { asOf?: string }, hits?: TextHits): ListFields<ListedDocument> {
  const rows = view?.rows ?? [];
  const kinds = each(rows.map((d) => d.kind));
  const now = Date.parse(view?.asOf ?? "");
  const updated = pick<ListedDocument>("Updated", AGES, (d) => Object.keys(AGES).filter((age) => d.at >= now - parseInt(age, 10) * DAY));
  // A status is chosen by the word of the files and read as the open document says it. A task and a mission may call the same word by two names.
  const names = new Map<string, Set<string>>(view?.active ? [[view.active, new Set([statusMark(view.active).label])]] : []); // what "Active missions" sets
  for (const d of rows) if (d.status) names.set(d.status, (names.get(d.status) ?? new Set()).add(d.state?.word ?? stateOfDocument(d)!.label));
  const statuses = Object.fromEntries([...names].map(([status, labels]) => [status, each(labels).join(" or ")]));
  const known = (d: ListedDocument) => [d.title, d.id, typeLabel(d.kind), d.project, ...(d.tags ?? [])];
  return {
    // What stands in the title first, then what else the row says, then what the server finds in the texts a moment later: under the rest.
    q: search("Search the library", (d) => [...known(d), hits?.ids.has(d.id) ? hits.term : null], (d) => [d.title], known),
    type: several("Type", kinds.map((k) => ({ value: typeOf(k), label: typeLabel(k) })).sort((a, b) => a.label.localeCompare(b.label)), (d) => typeOf(d.kind)),
    project: choose("Project", [...each(rows.map((d) => d.project)), NONE], (d) => d.project ?? NONE, "No project"),
    updated: { ...updated, options: updated.options.map((o) => (o.value === ALL ? { ...o, label: "Any" } : o)) },
    status: linked("Status", { ...statuses, unread: "Unread" }, (d) => [d.status ?? "", ...(isUnread(d) ? ["unread"] : [])]),
    job: linked("Job", named(each(rows.map((d) => d.job))), (d) => d.job ?? ""),
    tag: linked("Tag", named(each(rows.flatMap((d) => d.tags ?? []))), (d) => d.tags ?? []),
    sort: order({ updated: ["Updated", (a, b) => b.at - a.at || a.id.localeCompare(b.id)], title: ["Title", (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)] }, "updated"),
  };
}

/** A view of views.yaml, as far as an address can say it. */
interface OldView {
  id: string;
  preset?: string;
  filter?: { kind?: string; kindIn?: string[]; status?: string; statusIn?: string[]; reviewed?: boolean; job?: string; tag?: string; under?: string };
}

/** The filters that show what the view showed, or null where none do. */
function filtersOf(view: OldView): Record<string, string> | null {
  const { kind, kindIn = [], status, statusIn = [], reviewed, job, tag, under } = view.filter ?? {};
  const kinds = kind ? [kind] : kindIn;
  const statuses = [...(status ? [status] : statusIn), ...(reviewed === false ? ["unread"] : [])];
  // "Activity" was what changed last, and that is what stands first now.
  if ((view.preset && view.preset !== "activity") || under || reviewed || statuses.length > 1) return null;
  return Object.fromEntries(Object.entries({ type: kinds.map(typeOf).join(","), status: statuses[0], job, tag: tag?.toLowerCase() }).filter((e): e is [string, string] => Boolean(e[1])));
}

/**
 * The query for an old address of the Library, or null when it needs no change: ?view= and ?kind= become filters, the day-by-day feed is the
 * list, which is sorted by the last change. A view that no filter can show stays in the address, and the page says so (`hasLostView`).
 */
export function libraryQuery(query: string | URLSearchParams, views: () => readonly OldView[]): string | null {
  const q = new URLSearchParams(query);
  const before = q.toString();
  const put = (name: string, value: string) => { if (!q.has(name)) q.set(name, value); };
  q.delete("layout");
  const kind = q.get("kind");
  q.delete("kind");
  if (kind) put("type", typeOf(kind));
  const tag = q.get("tag");
  if (tag) q.set("tag", tag.toLowerCase());
  const id = q.get("view");
  if (id !== null) {
    const view = views().find((v) => v.id === id);
    const filters = view && filtersOf(view);
    if (filters) {
      q.delete("view");
      for (const [name, value] of Object.entries(filters)) put(name, value);
    }
  }
  const after = q.toString();
  return after === before ? null : after.replace(/%2C/g, ",");
}
