import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { manifest, writeLabels, writeProjects, yaml } from "../fixtures/projects.mjs";
import { flow } from "../lib/spec.mjs";
const OUT = process.env.PICTURES;
fs.mkdirSync(OUT, { recursive: true });
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-projects-pic-")));
const ws = path.join(root, "ws");
let d;
before(async () => { writeProjects(ws); const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((n) => [n, path.join(root, "homes", n)])); for (const x of Object.values(homes)) fs.mkdirSync(x, { recursive: true }); d = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) }); });
after(() => { d?.stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
flow("pictures29", { server: "empty", kinds: ["phone", "desktop"], timeout: 300_000 }, async ({ page, phone, go }) => {
  const words = [];
  const take = async (name) => {
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    words.push(`== ${name}`, ...(await page.evaluate(() => {
      const out = [document.title, document.querySelector(".topbar")?.innerText ?? ""];
      const main = document.querySelector("main");
      out.push(main.innerText);
      for (const e of main.querySelectorAll("[aria-label],[placeholder],[title]")) out.push(`[${e.tagName.toLowerCase()}] ${e.getAttribute("aria-label") ?? ""} | ${e.getAttribute("placeholder") ?? ""} | ${e.getAttribute("title") ?? ""}`);
      const small = [...main.querySelectorAll("a,button,input")].map((e) => [e, e.getBoundingClientRect()]).filter(([, b]) => b.width && b.height < 44).map(([e, b]) => `${(e.innerText || e.getAttribute("aria-label") || e.tagName).slice(0, 40)} ${Math.round(b.width)}x${Math.round(b.height)}`);
      out.push(`under 44px: ${small.slice(0, 12).join("; ")}`);
      const p = document.querySelector(".topbar p");
      out.push(`line: ${p?.clientWidth} of ${p?.scrollWidth}, bar ${document.querySelector(".topbar").getBoundingClientRect().height}`);
      return out;
    })));
  };
  const size = (width, height) => page.setViewportSize({ width, height });
  const at = (q = "") => go(`${d.base}/projects${q}`);
  const sizes = phone ? [["390", 390, 844], ["360", 360, 800]] : [["1920", 1920, 1080], ["2560", 2560, 1440], ["1280", 1280, 800], ["800", 800, 1100]];
  for (const [name, w, h] of sizes) { await size(w, h); await at(); await take(name); }
  const p = phone ? "phone-" : "";
  await size(sizes[0][1], sizes[0][2]);
  await at("?status=all"); await take(`state-${p}all`);
  await at("?q=nothing-at-all"); await take(`state-${p}no-match`);
  let clean = writeLabels(ws, ["OLD", "OLD", "OLD", "MISC"]);
  fs.writeFileSync(manifest(ws, "KITE"), "version: 1\nkey: KITE\nname: [\n");
  await at(); await take(`state-${p}labels-and-broken-file`);
  await page.getByText("Details").click(); await take(`state-${p}broken-file-details`);
  clean(); fs.writeFileSync(manifest(ws, "KITE"), yaml("KITE"));
  if (phone) { await at(); await page.getByRole("button", { name: "Filters" }).click(); await take("state-phone-filters"); }
  else {
    clean = writeLabels(ws, ["OLD", "a-label-that-somebody-typed-in-full-a-long-time-ago", "2026-01-01-notes", "misc", "x"]);
    await at(); await page.getByText("Details").click(); await take("state-many-labels"); clean();
    const q = path.join(ws, ".dodd", "decisions"); fs.renameSync(q, `${q}-away`); fs.writeFileSync(q, "");
    await at(); await take("state-decisions-unreadable"); fs.rmSync(q); fs.renameSync(`${q}-away`, q);
    const long = path.join(ws, "content", "projects", "long", "project.yaml"); fs.mkdirSync(path.dirname(long), { recursive: true });
    fs.writeFileSync(long, `version: 1\nkey: LONGKEYXYZ\nname: ${"A very long project name that goes on ".repeat(2).trim()}\npurpose: ${"What it is for, told at length and without a break. ".repeat(6).trim()}\n`);
    await at("?sort=name"); await take("state-long"); await size(360, 800); await take("state-long-360"); await size(1920, 1080);
    fs.writeFileSync(long, yaml("ATLAS")); await at(); await take("state-error"); fs.rmSync(path.dirname(long), { recursive: true });
    await go("/projects"); await take("state-empty");
    await go(`${d.base}/roadmaps`);
    await page.route("**/projects?**", (r) => (r.request().headers()["next-router-prefetch"] ? r.continue() : undefined));
    await page.locator("nav a[href='/projects']").first().click(); await take("state-loading");
  }
  fs.writeFileSync(path.join(OUT, `texts-${phone ? "phone" : "desktop"}.txt`), words.join("\n"));
});
