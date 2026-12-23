// Made-up records for the example of the page kit. The cookie `dodd-example` says which state to show; the browser tests set it.

import { NONE } from "@/lib/filter-params";
import { pageLoader } from "@/lib/pages/page-view";

export interface ExampleTask {
  id: string;
  title: string;
  project: string;
  status: "todo" | "doing" | "waiting" | "done";
  owner: "me" | "agent";
  due: string | null;
  priority: string | null;
}

const TITLES = [
  "Retry failed payouts", "Write the release notes", "Check the backup of the ledger", "Move the reports to the new layout", "Answer the audit's questions",
  "Compare two ways to store receipts, with what each costs, who has to approve it and what happens to the receipts that are already there", "Remove the old importer",
];
const STATUS = ["doing", "todo", "waiting", "todo", "done", "doing", "todo"] as const;
const PROJECTS = ["ATLAS", "BOREAL", NONE];

export const exampleTask = (i: number): ExampleTask => ({
  id: `T-${String(i + 1).padStart(4, "0")}`,
  title: TITLES[i % TITLES.length]! + (i < TITLES.length ? "" : `, part ${Math.floor(i / TITLES.length) + 1}`),
  project: PROJECTS[i % PROJECTS.length]!,
  status: STATUS[i % STATUS.length]!,
  owner: i % 2 ? "agent" : "me",
  due: i % 4 === 3 ? null : new Date(Date.now() + ((i % 9) - 2) * 86_400_000).toISOString().slice(0, 10),
  priority: i % 5 ? null : "P1",
});

export const loadExamplePage = pageLoader("example-tasks", { rows: [] as ExampleTask[] }, async (state: string) => {
  if (state === "slow") await new Promise((done) => setTimeout(done, 1500));
  if (state === "slower") await new Promise((done) => setTimeout(done, 7000));
  if (state === "failed") throw new Error("The folder can't be opened");
  const rows = Array.from({ length: state === "many" ? 120 : state === "empty" ? 0 : 14 }, (_, i) => exampleTask(i));
  // The first two tasks are gone, as after a change in another window.
  if (state === "fewer") rows.splice(0, 2);
  const partial = ["T-0031.md", "T-0032.md"].map((name) => ({ name, reason: "The header is not valid YAML", item: true }));
  return { rows, partial: state === "partial" ? partial : [] };
});
