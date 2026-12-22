// Self-test (T-0312): what a roadmap or project page reads and what its Refresh route does.
// The pages in a browser (no request but GET, no changed file) are e2e/specs/20-page-reads.spec.mjs.
// Run: node --conditions=react-server --import tsx scripts/page-reads.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-page-reads-")));
process.env.DODD_HOME = root;
delete process.env.DODD_ALLOW_REMOTE_WRITES;
delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_GH_BIN;
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const PR = "https://github.com/acme/reads/pull/1";

void (async () => {
  const feed = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ value: 7, updatedAt: "2026-12-14T08:00:00Z" }));
  });
  await new Promise<void>((resolve) => feed.listen(0, "127.0.0.1", resolve));
  const machine = (feeds: boolean) => put(".dodd/machine.yaml", feeds
    ? `version: 1\nproviders:\n  http:\n    btc: { kind: feed, url: "http://127.0.0.1:${(feed.address() as { port: number }).port}/btc", projects: [ATL], allowLoopback: true }\n`
    : "version: 1\n");
  machine(true);
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATL\nname: Atlas\nui:\n  widgets:\n    - { id: btc, label: Price, source: { feed: btc } }\n    - { id: again, label: Again, source: { feed: btc } }\n");
  put("content/roadmaps/reads/streams/a.yaml", `stream: a\ntitle: Work\nphases:\n  - id: "1"\n    title: Ship\n    items:\n      - { step: "1.1", title: Change, status: doing, links: ["${PR}"] }\n`);

  const { readWidget } = await import("@dodd/project-context/project-feeds");
  const { getRoadmap } = await import("@dodd/roadmaps");
  const { withPrStates, prSummary } = await import("../lib/roadmap-pr");
  const feeds = await import("../app/api/projects/[key]/feeds/route");
  const prStatus = await import("../app/api/roadmaps/pr-status/route");

  const press = (key: string, headers: Record<string, string> = { origin: "http://localhost", "sec-fetch-site": "same-origin" }) =>
    feeds.POST(new Request(`http://localhost/api/projects/${key}/feeds`, { method: "POST", headers: { host: "localhost", ...headers } }), { params: Promise.resolve({ key }) });
  const cache = path.join(root, ".dodd", "cache", "project-feeds", "ATL", "btc.json");

  // The feed Refresh: the dashboard page only, each feed once, the value cached.
  assert.equal((await press("ATL", {})).status, 403, "a caller that is not the page is refused");
  assert.equal((await press("ATL", { origin: "http://evil.test", "sec-fetch-site": "cross-site" })).status, 403);
  assert.ok(!fs.existsSync(cache), "a refused call fetched nothing");
  assert.equal((await press("NOPE")).status, 404);
  assert.deepEqual(await (await press("ATL")).json(), { updated: 1, total: 1 });
  const widget = { id: "btc", label: "Price", source: { feed: "btc" } };
  const read = readWidget(root, "ATL", widget, { keepCache: true });
  assert.ok(read.state === "ok" && read.fetchedAt, "the cached value carries when it was fetched");

  // A page view of a revoked feed shows no value and deletes nothing; Refresh drops it.
  machine(false);
  assert.deepEqual(readWidget(root, "ATL", widget, { keepCache: true }), { state: "revoked" });
  assert.ok(fs.existsSync(cache));
  assert.deepEqual(await (await press("ATL")).json(), { updated: 0, total: 1, error: "Could not refresh: btc (revoked)." });
  assert.ok(!fs.existsSync(cache));

  // Pull request states: nothing cached, then the newer of the two caches with its age.
  const view = () => withPrStates(path.join(root, ".dodd"), getRoadmap(path.join(root, "content"), path.join(root, ".dodd"), "reads")!);
  const link = () => view().roadmap.streams[0].phases[0].items[0].linkStates?.[PR];
  assert.equal(prSummary(view().prs, () => "x"), "Pull request states not checked yet");
  put(".dodd/cache/github-inbound.json", JSON.stringify({ fetchedAt: "2026-12-01T00:00:00Z", data: { rows: [{ type: "pr", url: PR, meta: { state: "open", ci: "success" } }] } }));
  assert.equal(view().prs.checkedAt, "2026-12-01T00:00:00.000Z");
  put(".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: "merged", checkedAt: "2026-12-02T00:00:00Z" } }));
  assert.equal(link()?.state, "merged", "a later check wins over the older Inbound row");
  assert.equal(prSummary(view().prs, () => "3d ago"), "Pull requests merged, checked 3d ago");
  put(".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: "closed", checkedAt: "2026-11-01T00:00:00Z" } }));
  assert.equal(link()?.state, "open", "an older check does not");

  // No gh on PATH: Refresh says so and keeps the cache.
  put(".dodd/cache/roadmap-prs.json", "{}");
  const saved = process.env.PATH;
  process.env.PATH = path.join(root, "no-bin");
  try {
    const answer = await (await prStatus.POST(new Request("http://localhost/api/roadmaps/pr-status", { method: "POST", body: JSON.stringify({ slug: "reads", force: true }) }))).json();
    assert.deepEqual(answer, { updated: 0, total: 1, failed: 1, error: "GitHub CLI (gh) is not installed, so nothing could be checked." });
  } finally {
    process.env.PATH = saved;
  }
  assert.equal(fs.readFileSync(path.join(root, ".dodd", "cache", "roadmap-prs.json"), "utf8"), "{}");

  feed.close();
  console.log("page-reads selftest: ok");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
