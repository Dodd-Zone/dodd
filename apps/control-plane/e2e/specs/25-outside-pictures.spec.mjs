// Case 25, pictures: a picture from another website is requested only after a click, in every place that
// renders Markdown. A second local server stands for that website and counts what it is asked. The spec
// serves its own workspace twice: with the default policy, and with DODD_CSP=enforce.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { eventually } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const WIDE = '<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="40"><rect width="4000" height="40"/></svg>';
const NOTE = "/library?item=vault%2Flearnings%2Fpictures%2FREADME.md";
const PAGES = [NOTE, "/roadmaps/pictures", "/projects/PICS?tab=context&item=guide"];
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pictures-")));
const ws = path.join(root, "ws");
const put = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, file)), { recursive: true });
  fs.writeFileSync(path.join(ws, file), text);
};

const asked = [];
let website, site, plain, enforced;

before(async () => {
  website = http.createServer((req, res) => {
    // Only pictures count: anything else probing the port is not the dashboard.
    if (req.url.endsWith(".png")) asked.push(req.url);
    if (!req.url.endsWith(".png") || req.url === "/missing.png") return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" }).end(WIDE);
  });
  await new Promise((resolve) => website.listen(0, "127.0.0.1", resolve));
  site = `127.0.0.1:${website.address().port}`;
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/projects/pictures/project.yaml", "version: 1\nkey: PICS\nname: Pictures\n");
  put("content/tasks/settings.yaml", "projects:\n  - { key: PICS, name: Pictures }\n");
  put("project-context.yaml", "version: 1\nsources:\n  - {id: guide, path: projects/pictures/README.md, owner: PICS}\n");
  const homes = path.join(root, "homes");
  const extra = { DODD_WIDGET: "0", CLAUDE_CONFIG_DIR: path.join(homes, "claude"), CODEX_HOME: path.join(homes, "codex"), AGY_HOME: path.join(homes, "agy"), ANTIGRAVITY_HOME: path.join(homes, "agy") };
  for (const dir of [extra.CLAUDE_CONFIG_DIR, extra.CODEX_HOME, extra.AGY_HOME]) fs.mkdirSync(dir, { recursive: true });
  const serve = (policy) => startDashboard({ app: APP, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { ...extra, DODD_CSP: policy } }) });
  plain = await serve("report-only");
  enforced = await serve("enforce");
  const text = [
    "# Pictures", `![A wide chart](http://${site}/box.png)`, `The build is ![Build state](http://${site}/line.png) today.`,
    `[![Badge](http://${site}/badge.png)](https://example.org/ci)`, `![Gone](http://${site}/missing.png)`, "![Secure](https://pictures.example/s.png)",
    `![Built in](data:image/png;base64,${PNG})`, "![Beside the note](plan.png)", `![Own](${plain.base}/icon.svg)`, "",
  ].join("\n\n");
  put("content/vault/learnings/pictures/README.md", `---\ntype: learning\ntitle: Pictures\ndate: "2026-12-01"\n---\n\n${text}`);
  fs.writeFileSync(path.join(ws, "content/vault/learnings/pictures/plan.png"), Buffer.from(PNG, "base64"));
  put("content/projects/pictures/README.md", `---\ntype: project\nproject: PICS\n---\n\n${text}`);
  put("content/roadmaps/pictures/roadmap.yaml", "title: Pictures\nstatus: active\nsections:\n  - { title: Notes, file: notes.md }\n");
  put("content/roadmaps/pictures/notes.md", text);
  put("content/roadmaps/pictures/streams/a.yaml", 'stream: a\ntitle: Work\nphases:\n  - id: "1"\n    title: Ship\n    items:\n      - { step: "1.1", title: Look, status: todo }\n');
});

after(() => {
  plain?.stop();
  enforced?.stop();
  website?.closeAllConnections();
  website?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const box = (page, name) => page.locator(".outside-picture", { hasText: name });
const picture = (page, name) => page.getByRole("img", { name, exact: true });
const drawn = (page, name) => eventually(async () => assert.ok(await picture(page, name).evaluate((el) => el.complete && el.naturalWidth > 0), `${name} is drawn`));

flow("pictures.click", { server: "empty" }, async ({ page, phone, go }) => {
  for (const url of PAGES) {
    asked.length = 0;
    await go(plain.base + url);
    await drawn(page, "Built in");
    await page.waitForTimeout(500);
    assert.deepEqual(asked, [], `${url}: nothing is asked before the click`);

    const chart = box(page, "A wide chart");
    const button = chart.getByRole("button", { name: `Load picture from ${site}`, exact: true });
    assert.match(await chart.innerText(), new RegExp(`From ${site}`));
    if (phone) await button.tap();
    else {
      await button.focus();
      await page.keyboard.press("Enter");
    }
    await drawn(page, "A wide chart");
    assert.deepEqual(asked, ["/box.png"], `${url}: the click loads that one picture, once`);
    const { width, room, focused } = await picture(page, "A wide chart").evaluate((el) => ({ width: el.getBoundingClientRect().width, room: el.parentElement.getBoundingClientRect().width, focused: el === document.activeElement }));
    assert.ok(width > 0 && width <= room + 0.5, `${url}: ${width}px in ${room}px`);
    assert.ok(focused, `${url}: the picture has the focus`);

    await go(plain.base + url);
    await box(page, "A wide chart").waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(asked, ["/box.png"], `${url}: a reload asks again`);
  }
});

flow("pictures.look", { server: "empty" }, async ({ page, phone, go, shot }) => {
  asked.length = 0;
  await go(plain.base + NOTE);
  await box(page, "A wide chart").waitFor();
  await shot("placeholders");

  // The owner's own pictures: beside the note, and the dashboard's own address in full.
  assert.equal(await picture(page, "Beside the note").getAttribute("src"), "/api/library/picture?id=vault%2Flearnings%2Fpictures%2Fplan.png");
  await drawn(page, "Beside the note");
  await drawn(page, "Own");

  const link = page.getByRole("link", { name: "Badge", exact: true });
  assert.equal(await link.locator("button").count(), 0, "no button inside the link");
  await page.getByRole("button", { name: `Load picture from ${site}`, exact: true }).nth(1).waitFor();
  const line = page.getByRole("button", { name: `Load picture from ${site}: Build state`, exact: true });
  const sizes = await page.locator(".outside-picture button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  assert.equal(sizes.length, 5);
  if (phone) assert.ok(sizes.every((h) => h >= 44), `44px targets: ${sizes}`);
  await settled(page);
  await line.click();
  await drawn(page, "Build state");

  // A picture that fails says so in its box, keeps the button, and can be tried again.
  const gone = box(page, "Gone");
  for (const tries of [1, 2]) {
    await gone.getByRole("button").click();
    await eventually(() => assert.equal(asked.filter((u) => u === "/missing.png").length, tries));
    await gone.getByText("Picture could not be loaded", { exact: true }).waitFor();
    assert.ok(await gone.getByRole("button", { name: `Load picture from ${site}`, exact: true }).isVisible());
  }
  await shot("loaded-and-failed");

  // The document that is read again keeps a loaded picture.
  const again = page.waitForResponse((r) => r.url().includes("/api/library/record"));
  fs.utimesSync(path.join(ws, "content/vault/learnings/pictures/README.md"), new Date(), new Date());
  await again;
  await page.waitForTimeout(300);
  assert.equal(await picture(page, "Build state").count(), 1);
  assert.deepEqual(asked, ["/line.png", "/missing.png", "/missing.png"]);
});

flow("pictures.enforce", { server: "empty" }, async ({ page, ctx, go }) => {
  const secure = [];
  await ctx.route("https://pictures.example/**", (route) => {
    secure.push(new URL(route.request().url()).pathname);
    return route.fulfill({ contentType: "image/svg+xml", body: WIDE });
  });
  for (const url of PAGES) {
    secure.length = 0;
    const res = await go(enforced.base + url);
    assert.match(res.headers()["content-security-policy"] ?? "", /script-src 'self' 'nonce-/, "the policy is enforced");
    await drawn(page, "Built in");
    await page.waitForTimeout(600); // a panel refuses a press in its first half second: it may be the second one of a double click
    assert.deepEqual(secure, [], `${url}: nothing before the click`);
    await box(page, "Secure").getByRole("button").click();
    await drawn(page, "Secure");
    assert.deepEqual(secure, ["/s.png"], url);
  }
});
