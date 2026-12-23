// Made-up records that open beside their list, for the example of the page kit. What is changed lives as long as the server.
// The cookie `dodd-example` says how the record is read: "slow", "failed" or as it is; with "held-list" the rows are read,
// and come only when a test lets them go.
// T-0004 can be read only in part.

import { cookies } from "next/headers";
import { exampleTask, type ExampleTask } from "@/app/page-kit/example-data";
import { pageLoader } from "@/lib/pages/page-view";
import { recordLoader } from "@/lib/pages/record-view";

export interface ExampleRecord extends ExampleTask {
  note: string;
  place: string;
  steps: string[];
}
type Change = Partial<Pick<ExampleRecord, "title" | "note" | "place" | "status">> & { gone?: boolean };

const changes = ((globalThis as { doddExampleRecords?: Map<string, Change> }).doddExampleRecords ??= new Map());
const all = (): ExampleRecord[] => Array.from({ length: 40 }, (_, i) => {
  const task = exampleTask(i);
  return { ...task, note: "Ask the bank first.", place: "Room 4", steps: Array.from({ length: 30 }, (_, n) => `Step ${n + 1}`), ...changes.get(task.id) };
});

/** The lists that were read and are held back, each with what lets it go. */
export const heldLists: (() => void)[] = ((globalThis as { doddExampleHeld?: (() => void)[] }).doddExampleHeld ??= []);

export const loadExampleRecords = pageLoader("example-records", { rows: [] as ExampleTask[] }, async () => {
  const rows = all();
  if ((await cookies()).get("dodd-example")?.value === "held-list") await new Promise<void>((go) => heldLists.push(go));
  return { rows };
});

export const loadExampleRecord = recordLoader<ExampleRecord>("example-record", async (id) => {
  const state = (await cookies()).get("dodd-example")?.value;
  if (state === "slow") await new Promise((done) => setTimeout(done, 1500));
  if (state === "failed") throw new Error("The file is locked");
  const found = changes.get(id)?.gone ? null : all().find((r) => r.id === id);
  return found ? { ...found, partial: id === "T-0004" ? [{ name: "steps.yaml", reason: "Line 3 is not valid YAML" }] : [] } : null;
});

/** Null when it is done, else why not. A note or a title with the word "refuse" is refused. `gone` takes a record away, and gives it
 *  back. `expected`: what the page has shown; where something else stands there by now, nothing is replaced. */
export function changeExampleRecord(id: string, change: Change, expected: Change = {}): string | null {
  const now = all().find((r) => r.id === id);
  if (!now || (changes.get(id)?.gone && change.gone === undefined)) return "The task is gone";
  if (Object.entries(expected).some(([name, value]) => now[name as keyof ExampleRecord] !== value)) return "It was changed elsewhere";
  if ([change.note, change.title].some((text) => text?.includes("refuse"))) return "The file is locked";
  changes.set(id, { ...changes.get(id), ...change });
  return null;
}
