// @selftest react-server
// Every way the dashboard writes a task, against every state its file can be in while the page is open. A broken file
// stays as it is, byte for byte, and the page gets a reason; what the owner wrote while repairing it is never lost.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askDecision, listComments, openTaskStore, taskResolver, type TaskPatch } from "@dodd/tasks";
import { ApiError, addTaskComment, patchTask } from "@/lib/tasks-client";

const SESSION = "0f0e0d0c-0b0a-4908-8706-050403020100";

async function main() {
  const workspace = mkdtempSync(join(tmpdir(), "dodd-task-writes-"));
  process.env.DODD_HOME = workspace;
  delete process.env.DODD_TRUSTED_HOSTS;
  const realFetch = globalThis.fetch;
  try {
    const at = { contentDir: join(workspace, "content"), stateDir: join(workspace, ".dodd") };
    const task = await import("../app/api/tasks/[id]/route");
    const comments = await import("../app/api/tasks/[id]/comments/route");
    const answer = await import("../app/api/decisions/[id]/answer/route");
    const track = await import("../app/api/sessions/[id]/track/route");
    type Route = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
    // The page's own client, answered by the routes themselves.
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      const [, kind, id, sub] = /^\/api\/(\w+)\/([^/]+)(?:\/(\w+))?$/.exec(url)!;
      const routes = (kind === "tasks" ? (sub ? comments : task) : kind === "decisions" ? answer : track) as unknown as Record<string, Route>;
      const headers = { ...(init.headers as Record<string, string>), host: "localhost:38472", origin: "http://localhost:38472" };
      return routes[init.method!](new Request(`http://localhost:38472${url}`, { ...init, headers }), { params: Promise.resolve({ id }) });
    }) as typeof fetch;
    const post = async (url: string, body: unknown) => {
      const res = await fetch(url, { method: "POST", body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new ApiError(data.error, res.status, data.issues ?? [], data.current);
      return data;
    };

    const getTask = async (of: string) => (await fetch(`/api/tasks/${of}`, { method: "GET" })).json() as Promise<{ updated: string }>;

    const store = openTaskStore(at);
    const { id, path } = store.create({ title: "Mine" }, "First notes.\n");
    const file = join(at.contentDir, path);
    const read = () => readFileSync(file, "utf8");
    const good = read();
    const ask = () => askDecision(at.stateDir, { question: "Ship it?", options: ["yes", "no"], asked_by: { kind: "task", ref: id } }, { resolveTask: taskResolver(store) }).id;

    const stamped = good.replace("First notes.", "The owner's new notes.");
    const conflict = good.replace(/^status: .*$/m, "<<<<<<< HEAD\nstatus: doing\n=======\nstatus: done\n>>>>>>> other");
    const unstamped = stamped.replace(/^updated: .*\r?\n/m, "");
    /** [name, the file when the page read it, the file when the page writes, is it broken then] */
    const states: [string, string, string, boolean][] = [
      ["broken before the page opened", conflict, conflict, true],
      ["broken while the page was open", good, conflict, true],
      ["empty before the page opened", "", "", true],
      ["emptied while the page was open", good, "", true],
      ["repaired while the page was open", conflict, stamped.replace(/^updated: .*$/m, "updated: 2026-01-02T03:04:05.000Z"), false],
      ["repaired without `updated`", conflict, unstamped, false],
      ["filled in again after it was empty", "", unstamped, false],
      ["changed elsewhere, without `updated` when the page opened", unstamped.replace("new notes", "older notes"), stamped, false],
    ];
    /** "patch": carries the revision the page has. "add": adds to the file as it is. "own": goes to its own file. */
    const patch = (p: TaskPatch) => ["patch", (rev: string) => patchTask(id, p, rev)] as const;
    const ways: Record<string, readonly ["patch" | "add" | "own", (rev: string) => Promise<unknown>]> = {
      notes: patch({ body: "Typed on the page.\n" }),
      title: patch({ title: "Typed on the page" }),
      status: patch({ status: "doing" }),
      "due date": patch({ due: "2027-03-01" }),
      labels: patch({ labels: ["page"] }),
      priority: patch({ priority: null }),
      "answer to a question (older form)": ["add", () => post(`/api/decisions/${ask()}/answer`, { choice: "yes" })],
      "session link": ["add", () => post(`/api/sessions/${SESSION}/track`, { action: "link", taskId: id })],
      "answer to a question": ["own", () => post(`/api/decisions/${ask()}/answer`, { choice: "yes", expected: "unanswered", request_id: "click-0001" })],
      comment: ["own", () => addTaskComment(id, "A comment.")],
    };
    let cells = 0;
    for (const [state, opened, now, broken] of states) {
      for (const [way, [kind, write]] of Object.entries(ways)) {
        const cell = `${way}: ${state}`;
        writeFileSync(file, opened);
        const seen = await getTask(id);
        writeFileSync(file, now);
        const said = listComments(at.contentDir, id).length;
        const error = await write(seen.updated).then(() => null, (e: unknown) => e as ApiError);
        if (kind === "own") {
          assert.equal(error, null, cell);
          assert.equal(listComments(at.contentDir, id).length, said + 1, cell);
        } else if (broken) {
          assert.equal(error?.status, 400, cell);
          assert.ok(error!.message.includes(path) && error!.message.includes("repair it by hand"), `${cell}: ${error!.message}`);
        } else if (kind === "patch") {
          assert.equal(error?.status, 409, cell);
          assert.equal(error!.current?.body.trim(), "The owner's new notes.", cell);
        } else {
          assert.equal(error, null, cell);
          const lines = read().split("\n");
          const lost = now.split("\n").filter((l) => !l.startsWith("updated:") && !lines.includes(l));
          assert.deepEqual(lost, [], cell);
          assert.ok(read() !== now, `${cell}: nothing was added`);
        }
        if (kind !== "add" || broken) assert.equal(read(), now, `${cell}: the file changed`);
        cells++;
      }
    }

    // The revision the page then has is good: the same edit goes through, also without `updated` in the file.
    writeFileSync(file, unstamped);
    assert.equal((await patchTask(id, { title: "After the repair" }, (await getTask(id)).updated)).title, "After the repair");
    // Dodd must not write a file that it would then call broken.
    const before = read();
    const zero = await patchTask(id, { body: "a\0b" }).then(() => null, (e: unknown) => e as ApiError);
    assert.equal(zero?.status, 400);
    assert.match(zero!.message, /zero byte/);
    assert.equal(read(), before);
    console.log(`Dashboard task writes passed: ${cells} cells (${Object.keys(ways).length} ways, ${states.length} file states).`);
  } finally {
    globalThis.fetch = realFetch;
    rmSync(workspace, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
