// A made-up workspace with the roadmaps of frame 0061, for e2e/specs/28-roadmaps-list.spec.mjs.
import fs from "node:fs";
import path from "node:path";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** Title, streams, steps done, doing and waiting, all steps, steps whose task says something else, age. */
const ROADMAPS = [
  ["Payments 2027", 5, 23, 8, 6, 56, 3, HOUR], ["Bank connectors 2027", 3, 12, 3, 1, 20, 0, 4 * HOUR], ["Tax engine 2027", 4, 18, 4, 2, 30, 0, 26 * HOUR],
  ["Delivery guarantees", 3, 9, 3, 3, 24, 1, 2 * DAY], ["Identity hardening", 2, 11, 2, 0, 15, 0, 3 * DAY], ["Metrics store", 3, 2, 3, 1, 18, 0, 4 * DAY],
  ["Checkout 2027", 4, 14, 3, 1, 22, 0, 5 * DAY], ["Partner self-service", 2, 3, 2, 1, 12, 0, 7 * DAY], ["Docs overhaul", 2, 7, 1, 0, 9, 0, 8 * DAY],
  ["Faster search", 2, 1, 1, 0, 8, 0, 14 * DAY], ["Exports v2", 1, 4, 1, 0, 6, 0, 15 * DAY], ["E-invoicing pilot", 2, 0, 0, 0, 10, 0, 21 * DAY],
  ["Ledger archive", 1, 12, 0, 0, 12, 0, 30 * DAY], ["Partner portal", 1, 0, 0, 0, 7, 0, 40 * DAY],
];
export const slugOf = (title) => title.toLowerCase().replaceAll(" ", "-");
export const readme = (ws, title) => path.join(ws, "content", "roadmaps", slugOf(title), "README.md");

export function writeRoadmaps(ws) {
  const put = (file, text, age = 0) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const at = new Date(Date.now() - age);
    fs.utimesSync(file, at, at);
  };
  put(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\n");
  let task = 0;
  for (const [title, streams, done, doing, waiting, total, drift, age] of ROADMAPS) {
    put(readme(ws, title), `---\ntype: roadmap\ntitle: ${title}\n---\n\n# ${title}\n`, age);
    const steps = Array.from({ length: total }, (_, i) => {
      const status = i < done ? "done" : i < done + doing ? "doing" : i < done + doing + waiting ? "waiting" : "todo";
      let linked = "";
      if (i < drift) {
        const id = `T-${String(++task).padStart(4, "0")}`;
        put(path.join(ws, "content", "tasks", `${id}-step.md`), `---\nid: ${id}\ntitle: Step ${i + 1} of ${title}\nstatus: todo\nowner: me\n---\n`);
        linked = `, task: ${id}`;
      }
      return `      - { step: "1.${i + 1}", title: Step ${i + 1}, status: ${status}${linked} }`;
    });
    for (let s = 0; s < streams; s++) {
      put(path.join(ws, "content", "roadmaps", slugOf(title), "streams", `s${s + 1}.yaml`), `stream: s${s + 1}\ntitle: Stream ${s + 1}\nphases:\n  - id: "1"\n    title: Work\n    items:\n${steps.filter((_, i) => i % streams === s).join("\n")}\n`, age);
    }
  }
}
