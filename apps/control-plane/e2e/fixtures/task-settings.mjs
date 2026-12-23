// Made-up task settings, tasks that use them, and a trash.
import { writeTask } from "./tasks.mjs";

export const FILE = "content/tasks/settings.yaml";
export const SETTINGS = `projects:
  - {key: ATLAS, name: Payments platform}
  - {key: NOVA, name: Currency pricing}
defaultProject: ATLAS
statuses:
  - {id: backlog, label: Backlog, category: open, board: false}
  - {id: todo, label: To do, category: open}
  - {id: doing, label: Doing, category: active}
  - {id: waiting, label: Waiting, category: waiting}
  - {id: blocked, label: Blocked, category: blocked, board: false}
  - {id: done, label: Done, category: closed}
priorities:
  - {id: p1, label: Urgent, tone: danger}
  - {id: p2, label: Normal}
  - {id: p3, label: Later}
`;
export const trashed = (id, key, title) => [`content/.trash/tasks/${id}-x.md`, `---\nid: ${id}\nkey: ${key}\ntitle: ${title}\nstatus: todo\nowner: me\n---\n`];
export function writeSettings({ ws, put }) {
  put(FILE, SETTINGS);
  for (let n = 1; n <= 14; n++) writeTask(ws, 100 + n, { title: `Blocked by a partner ${n}`, status: "blocked", project: "ATLAS" });
  put(...trashed("T-0091", "ATLAS-118", "Old refund export"));
  put(...trashed("T-0092", "NOVA-71", "Duplicate rate check"));
  put("content/.trash/inbox/2026-12-01-an-idea.md", "---\ntitle: An idea for the rate page\ncaptured: 2026-12-01T10:00:00Z\n---\nText\n");
}
