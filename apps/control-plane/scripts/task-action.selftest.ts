// @selftest react-server
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTaskStore } from "@dodd/tasks";

async function main() {
  const workspace = mkdtempSync(join(tmpdir(), "dodd-dashboard-task-"));
  process.env.DODD_HOME = workspace;
  delete process.env.DODD_TRUSTED_HOSTS;
  try {
    const { GET } = await import("../app/api/tasks/[id]/route");
    const store = openTaskStore({ contentDir: join(workspace, "content"), stateDir: join(workspace, ".dodd") });
    const created = store.create({ title: "Fixture task", project: "ORBIT" }, "Private fixture notes.");
    const task = store.get(created.id);
    assert.ok(task);
    const request = (host: string, params = "", id = task.id) => GET(
      new Request(`http://localhost:38472/api/tasks/${id}${params}`, {
        headers: { host, "x-forwarded-user": "claimed-owner" },
      }),
      { params: Promise.resolve({ id }) },
    );
    const revision = `?ifUpdated=${encodeURIComponent(task.updated)}`;
    for (const host of ["localhost:38472", "127.0.0.1:38472"]) {
      const response = await request(host, revision);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(task)));
    }
    const denied = await request("foreign.example", revision);
    assert.equal(denied.status, 403);
    assert.doesNotMatch(await denied.text(), /Private fixture notes|Fixture task/);
    const stale = await request("localhost:38472", "?ifUpdated=stale");
    assert.equal(stale.status, 409);
    assert.deepEqual(await stale.json(), { error: "stale", code: "stale" });
    assert.equal((await request("localhost:38472", "", "T-9999")).status, 404);
    assert.deepEqual(store.get(task.id), task);
    console.log("Dashboard task action passed for trusted requests and refused foreign and stale requests.");
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
