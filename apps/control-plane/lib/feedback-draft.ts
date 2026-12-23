// What the Feedback dialog starts with and what it keeps until it is saved (docs/dashboard.md, "Feedback").
// Client-safe and pure: scripts/feedback-draft.selftest.ts runs it without a browser.

import type { FeedbackReport } from "@dodd/tasks/feedback";
import { FEEDBACK_KIND_NAMES } from "@/lib/feedback-words";
import { activePageId, type NavDestination } from "@/lib/nav";

/** The page a report is about. `page` is one of the dashboard's own words; `record` an address of the dashboard. */
export interface About {
  page: string;
  record: string;
  /** What the row shows: "Tasks · T-0001". */
  name: string;
}

export interface FeedbackDraft {
  kind: FeedbackReport["kind"];
  happened: string;
  expected: string;
  /** null: nobody has touched the technical details, so they are made anew each time. */
  details: string | null;
  /** Never null: the store (lib/typed-text.ts) reads back only what fits the empty form. */
  about: About;
  /** The owner took the page and record off the report. */
  detached: boolean;
}

/** No page is attached. */
const NO_PAGE: About = { page: "", record: "", name: "" };
export const emptyDraft = (about: About | null): FeedbackDraft => ({ kind: "looks-wrong", happened: "", expected: "", details: null, about: about ?? NO_PAGE, detached: false });
/** Something of the owner's stands in the form. */
export const isTyped = (draft: FeedbackDraft): boolean => !!draft.happened || !!draft.expected || draft.details !== null;

/** The parameters of an address that name the open record. */
const RECORD_PARAMS = ["task", "mission", "item", "note", "record", "job", "lesson", "session", "report", "pack", "problem", "id"];
const RECORD_PATHS = new Set(["projects", "missions", "roadmaps", "tasks"]);
const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** The page and record an address shows. A search typed into the page is not part of it. */
export function aboutOf(address: string, nav: NavDestination[]): About {
  const url = new URL(address, "http://dodd.invalid");
  url.searchParams.delete("q");
  const [first, second] = url.pathname.split("/").filter(Boolean);
  // Pages inside a destination first: where both match as far, the tab names the page.
  const pages = [...nav.flatMap((d) => d.children), ...nav];
  const id = activePageId(pages, `${url.pathname}${url.search}`);
  // A pack's own name stays out: it may be private.
  const page = first === "packs" ? "Pack page" : (pages.find((p) => p.id === id)?.label ?? "Dashboard");
  const param = RECORD_PARAMS.map((name) => url.searchParams.get(name)).find(Boolean);
  const record = param ?? (second && RECORD_PATHS.has(first!) && second !== "settings" ? decoded(second) : null);
  const whole = `${url.pathname}${url.search}`;
  return { page, record: whole.length <= 500 ? whole : url.pathname.slice(0, 500), // "question:Q-12", as Review names what is open, is shown as Q-12.
    name: record ? `${page} · ${record.replace(/^[a-z-]+:(?=.)/, "")}` : page };
}

export interface DetailsFrom {
  dodd?: string | null;
  system?: string;
  packs?: string[] | null;
}

/** The text the "Technical details" start with. */
export function detailsText(from: DetailsFrom | null, page: string | null, errors: string[]): string {
  const list = (all: string[]) => (all.length > 1 ? `[\n${all.map((v) => `    ${JSON.stringify(v)}`).join(",\n")}\n  ]` : `[${all.map((v) => JSON.stringify(v)).join("")}]`);
  const lines = [
    `"dodd": ${JSON.stringify(from?.dodd ?? "unknown")}`,
    `"system": ${JSON.stringify(from?.system ?? "unknown")}`,
    ...(page ? [`"page": ${JSON.stringify(page)}`] : []),
    `"packs": ${from?.packs ? `[${from.packs.map((p) => JSON.stringify(p)).join(", ")}]` : '"unknown"'}`,
    `"errors": ${list(errors)}`,
  ];
  return `{\n${lines.map((line) => `  ${line}`).join(",\n")}\n}`;
}

/** What the browser kept as a draft, or null: what is not one is not shown. A kind nobody knows is the first one. */
export function draftOf(kept: unknown): FeedbackDraft | null {
  const d = kept as Partial<FeedbackDraft> | null | undefined;
  if (!d || typeof d.happened !== "string" || typeof d.expected !== "string") return null;
  const about = d.about && typeof d.about.page === "string" && typeof d.about.record === "string" && typeof d.about.name === "string" ? d.about : NO_PAGE;
  const kind = typeof d.kind === "string" && Object.hasOwn(FEEDBACK_KIND_NAMES, d.kind) ? d.kind : "looks-wrong";
  return { kind, happened: d.happened, expected: d.expected, details: typeof d.details === "string" ? d.details : null, about, detached: d.detached === true };
}
