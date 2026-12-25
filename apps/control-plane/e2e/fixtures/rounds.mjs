// Made-up rounds of questions for e2e/specs/38-review-round.spec.mjs, written as the store writes them (packages/tasks/src/rounds.ts).
import fs from "node:fs";
import { fileOf, put, ago } from "./review.mjs";

export const ROUND = "R-shelf000";
const file = (id, kind = "") => `.dodd/decisions/${id}${kind}.json`;

/** Eight questions of every kind, with a document, points for and against, and two without a recommendation. */
export function addRound(ws, id = ROUND, { hours = 2, title = "Reading list app: how version 2 starts", agent = "claude-code", questions = QUESTIONS, ...more } = {}) {
  put(ws, "content/missions/reading-list/evidence/two-ways.md", "# Two ways to keep the pages\n\nFor question 3. Both ways were tried for a day with 400 saved pages.\n\n## On the device\n\nA page opens in **0.1 seconds**, also without a connection. 400 pages take 90 MB.\n\n## On a small server\n\nA page opens in **0.4 seconds**. Without a connection nothing opens.\n\n## Changing later\n\n- From the device to a server: about a day of work, no page is lost.\n- From a server to the device: every page is loaded again.\n");
  put(ws, file(id), {
    schema: 1, id, title, settles: "The plan for version 2 is written. These eight answers settle what is built first. Your answers are kept while you type, and you can send some now and the rest later.",
    project: "ORBIT", asked_by: { kind: "task", ref: "T-0001" }, agent, created: ago(hours), questions: structuredClone(questions), ...more,
  });
  return id;
}
export const readRound = (ws, id = ROUND) => JSON.parse(fs.readFileSync(fileOf(ws, file(id)), "utf8"));
export const readDrafts = (ws, id = ROUND) => { try { return JSON.parse(fs.readFileSync(fileOf(ws, file(id, ".draft")), "utf8")).drafts; } catch { return {}; } };
/** Changes the round as an agent's tool would. */
export function editRound(ws, change, id = ROUND) {
  const round = readRound(ws, id);
  change(round, (n) => round.questions[n - 1]);
  put(ws, file(id), round);
}
export const typeAnswers = (ws, drafts, id = ROUND) => put(ws, file(id, ".draft"), { schema: 1, id, drafts: Object.fromEntries(Object.entries(drafts).map(([q, d]) => [q, { key: `k-${q}`, ...d }])) });
export const spoil = (ws, id = ROUND, kind = "") => put(ws, file(id, kind), "{ \"schema\": 1, ");

const FIRST = "What is built first", NAME = "Name and look", COST = "Cost and time";
export const QUESTIONS = [
  { id: "1", section: FIRST, question: "Where does version 2 run first?", kind: "one", options: [
    { label: "In the browser", recommended: true, detail: "One version for the PC and the phone, and nothing to install." }, { label: "As an app on the phone", detail: "Works without a connection. Each change goes through the app store." }] },
  { id: "2", section: FIRST, question: "What has to work on the first day?", kind: "many", options: [
    { label: "Save a page with one press", recommended: true }, { label: "Sort pages with labels", recommended: true }, { label: "Search in the text of saved pages" }, { label: "Share a list with somebody" }] },
  { id: "3", section: FIRST, question: "Where are the saved pages kept?", kind: "one", document: { path: "content/missions/reading-list/evidence/two-ways.md", title: "Two ways to keep the pages, compared" }, options: [
    { label: "On the device", recommended: true, detail: "A copy goes to your cloud folder once a day.", for: ["No server, no monthly cost, works offline"], against: ["A second device sees new pages a day later"] },
    { label: "On a small server", detail: "Every device reads from the same place.", for: ["Every device is up to date at once"], against: ["About 5 € a month, and somebody has to look after it"] }] },
  { id: "4", section: NAME, question: "What should the app be called?", kind: "text", help: "The name appears on the first page and in the address." },
  { id: "5", section: NAME, question: "What do you see first when you open it?", kind: "one", help: "No recommendation: this is a matter of taste.", options: [{ label: "The newest pages" }, { label: "The pages you haven't read" }] },
  { id: "6", section: COST, question: "Do we pay for a service that reads pages aloud?", kind: "one", options: [{ label: "Not in version 2", recommended: true, detail: "It can be added later without changing anything else." }, { label: "Yes, from the start" }] },
  { id: "7", section: COST, question: "Who tries it first?", kind: "one", options: [{ label: "Only you, for a week", recommended: true, detail: "Faults are found before others see them." }, { label: "You and five friends" }] },
  { id: "8", section: COST, question: "What happens to version 1?", kind: "one", options: [{ label: "It stays for a month, read only", recommended: true, detail: "You can go back if something is missing." }, { label: "It is switched off on the same day" }] },
];
/** What the owner has typed in the pictures. */
export const TYPED = {
  1: { choices: ["In the browser"] },
  2: { choices: ["Save a page with one press", "Sort pages with labels", "Search in the text of saved pages"], note: "Search may come a week later if it holds up the rest." },
  4: { text: "Shelf" },
  6: { discuss: true, note: "What would it cost for 500 pages a month?" },
};
