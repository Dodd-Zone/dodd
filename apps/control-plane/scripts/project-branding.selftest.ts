// Self-test (contract I4, U1; G3): a project's branding resolves per field. A logo that is missing, linked,
// oversized or not an image, and a font the dashboard does not ship, fall back alone and are listed; the
// accent is a custom property on the project's content region and nowhere else; each Settings section sends
// only what changed, with null for a cleared optional field.
// Run: node --import tsx scripts/project-branding.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOGO_MAX_BYTES, readProjectLogo, resolveBranding, sniffImage } from "../lib/project-branding";
import { SECTION_KEYS, settingsPatch, settingsValues, type SettingsValues } from "../lib/project-settings";

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-branding-")));
const dir = path.join(root, "project");
fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
fs.writeFileSync(path.join(dir, "assets/logo.png"), png);
fs.writeFileSync(path.join(dir, "assets/logo.svg"), '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
fs.writeFileSync(path.join(dir, "assets/big.png"), Buffer.concat([png, Buffer.alloc(LOGO_MAX_BYTES)]));
fs.writeFileSync(path.join(dir, "assets/notes.png"), "just some text, named like an image");
fs.writeFileSync(path.join(dir, "assets/page.png"), "<html><svg></svg></html>");
let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
};

check("a logo is typed by its signature, never its name", () => {
  assert.equal(sniffImage(png), "image/png");
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffImage(Buffer.from("GIF89a....")), "image/gif");
  assert.equal(sniffImage(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
  assert.equal(sniffImage(Buffer.from('<?xml version="1.0"?><svg xmlns="x"/>')), "image/svg+xml");
  assert.equal(sniffImage(Buffer.from("<html><svg></svg></html>")), null);
  assert.equal(sniffImage(Buffer.from("plain text")), null);
  assert.equal(sniffImage(Buffer.alloc(0)), null);
});

check("readProjectLogo: usable files read; every other case says why", () => {
  assert.deepEqual(readProjectLogo(dir, "assets/logo.png").ok && readProjectLogo(dir, "assets/logo.png"), { ok: true, bytes: png, type: "image/png" });
  assert.equal((readProjectLogo(dir, "assets/logo.svg") as { type: string }).type, "image/svg+xml");
  const why = (rel: string) => (readProjectLogo(dir, rel) as { reason: string }).reason;
  assert.match(why("assets/missing.png"), /does not exist/);
  assert.match(why("assets/big.png"), /larger than 256 KiB/);
  assert.match(why("assets/notes.png"), /not a PNG, JPEG, WebP, GIF or SVG/);
  assert.match(why("assets/page.png"), /not a PNG/);
  assert.match(why("assets"), /not a file/);
  assert.match(why("../outside.png"), /leaves the project folder/);
  assert.match(why("assets//logo.png"), /leaves the project folder/);
  for (const bad of ["..\\..\\secret.png", "assets\\logo.png", "C:/Windows/logo.png", "C:logo.png", "assets/logo.png\0.txt"]) assert.match(why(bad), /leaves the project folder/, JSON.stringify(bad));
});

check("a link anywhere in the logo path refuses it (a symlink where the platform allows one)", () => {
  try {
    fs.symlinkSync(path.join(dir, "assets"), path.join(dir, "linked"), "junction");
    fs.symlinkSync(path.join(dir, "assets/logo.png"), path.join(dir, "assets/alias.png"), "file");
  } catch {
    console.log("      (no link could be created here; the link cases ran only for the directory junction, if at all)");
  }
  if (fs.existsSync(path.join(dir, "linked"))) assert.match((readProjectLogo(dir, "linked/logo.png") as { reason: string }).reason, /link/);
  if (fs.existsSync(path.join(dir, "assets/alias.png"))) assert.match((readProjectLogo(dir, "assets/alias.png") as { reason: string }).reason, /link/);
});

check("I4: each unusable field falls back alone and is listed; usable fields still apply", () => {
  const b = resolveBranding(dir, { accent: "#f3b15d", logo: "assets/big.png", fonts: { display: "Space Grotesk", body: "Comic Sans MS", mono: { family: "x" } } });
  assert.equal(b.accent, "#f3b15d");
  assert.equal(b.hasLogo, false);
  assert.deepEqual(Object.keys(b.vars).sort(), ["--font-display", "--project-accent"]);
  assert.match(b.vars["--font-display"], /Space Grotesk/);
  assert.deepEqual(b.fallbacks.map((f) => f.field), ["logo", "fonts.body", "fonts.mono"]);
  assert.match(b.fallbacks[1].reason, /Comic Sans MS/);
  assert.match(b.fallbacks[2].reason, /not a font name/);
  const ok = resolveBranding(dir, { logo: "assets/logo.svg", fonts: { mono: "JetBrains Mono", body: "serif" } });
  assert.deepEqual([ok.hasLogo, ok.fallbacks.length, Object.keys(ok.vars).sort()], [true, 0, ["--font-mono", "--font-sans"]]);
  assert.deepEqual(resolveBranding(dir, undefined), { hasLogo: false, vars: {}, fallbacks: [] });
});

check("no author string reaches a stylesheet: a font is chosen from a table, an odd name is dropped", () => {
  const b = resolveBranding(dir, { fonts: { display: "x; } body { display: none", body: "Inter\u0000", mono: "JetBrains Mono" } });
  assert.deepEqual(Object.keys(b.vars), ["--font-mono"]);
  assert.equal(b.fallbacks.length, 2);
  for (const value of Object.values(b.vars)) assert.doesNotMatch(value, /[;{}<>]/);
});

check("U1: the accent is set in one place, on the project's content region, and never declared in a stylesheet", () => {
  const app = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const styles = path.join(app, "app/styles");
  for (const f of fs.readdirSync(styles)) assert.doesNotMatch(fs.readFileSync(path.join(styles, f), "utf8"), /--project-accent\s*:/, `${f} must only read --project-accent`);
  const assigned: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/\.(ts|tsx)$/.test(e.name) && !/selftest/.test(e.name) && fs.readFileSync(f, "utf8").includes('"--project-accent"')) assigned.push(path.relative(app, f).replace(/\\/g, "/"));
    }
  };
  for (const d of ["app", "components", "lib"]) walk(path.join(app, d));
  assert.deepEqual(assigned, ["lib/project-branding.ts"]);
  const frame = fs.readFileSync(path.join(app, "components/projects/ProjectPage.tsx"), "utf8");
  assert.match(frame, /className="dodd-page dodd-project"[^>]*style=\{\{ \.\.\.branding\.vars/);
});

const base: SettingsValues = { name: "Atlas", kind: "software", purpose: "Reliability.", status: "active", accent: "#f3b15d", logo: "assets/logo.svg", fontDisplay: "Inter", fontBody: "", fontMono: "", defaultTab: "" };
check("each section sends only what changed, with null for a cleared optional field", () => {
  assert.deepEqual(settingsPatch("identity", base, base), {});
  assert.deepEqual(settingsPatch("identity", { ...base, name: " Atlas 2 ", kind: "", purpose: "Reliability. " }, base), { name: "Atlas 2", kind: null });
  assert.deepEqual(settingsPatch("lifecycle", { ...base, status: "paused" }, base), { status: "paused" });
  assert.deepEqual(settingsPatch("branding", { ...base, accent: "", fontDisplay: "", fontMono: "monospace" }, base), { branding: { accent: null, fonts: { display: null, mono: "monospace" } } });
  assert.deepEqual(settingsPatch("branding", { ...base, logo: "assets/new.png" }, base), { branding: { logo: "assets/new.png" } });
  assert.deepEqual(settingsPatch("landing", { ...base, defaultTab: "report" }, base), { ui: { defaultTab: "report" } });
  assert.deepEqual(settingsPatch("landing", { ...base, defaultTab: "" }, { ...base, defaultTab: "report" }), { ui: { defaultTab: null } });
  assert.deepEqual(settingsPatch("identity", { ...base, status: "archived", accent: "#000000" }, base), {}, "another section's edits are not sent");
  for (const section of Object.keys(SECTION_KEYS) as (keyof typeof SECTION_KEYS)[]) assert.ok(SECTION_KEYS[section].length);
});

check("settingsValues reads a manifest, leaving an invalid font as empty", () => {
  const v = settingsValues({ version: 1, key: "ATL", name: "Atlas", branding: { fonts: { display: "Inter", body: { x: 1 } } }, ui: { defaultTab: "report" } } as never);
  assert.deepEqual([v.name, v.status, v.fontDisplay, v.fontBody, v.defaultTab, v.accent], ["Atlas", "active", "Inter", "", "report", ""]);
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`project branding selftest: ${passed} passed`);
