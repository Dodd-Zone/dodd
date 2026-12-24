// Self-test: the Carbon theme (app/styles/tokens.css, app/styles/fonts.css;
// v0.50 design freeze, contract-tokens). Checks:
//   - the brand tokens hold the Carbon values, from @dodd/ui where the two mean the
//     same value (the package's tokens load first), and the role variables point at
//     them (surfaces, text, accent and its foreground, primary, status, lines);
//   - the three families are self-hosted: every @font-face file exists, each
//     family's licence (SIL OFL 1.1) sits beside the files, and the --font-*
//     roles name Space Grotesk, Inter and JetBrains Mono first;
//   - no stylesheet under app/ or components/ loads anything from another
//     origin (http:, https: or protocol-relative url() or @import), so the CSP
//     keeps font-src 'self' data:;
//   - no stylesheet names a font family outside the tokens (the old
//     "Consolas, var(--font-mono)" kept Consolas ahead of the theme);
//   - no glow and no decorative canvas pattern survive in the shell;
//   - contrast, computed from the resolved token values (WCAG 2.x formula):
//     text roles reach 4.5:1 and state indicators and control outlines
//     (--fg-4, --line-strong, the status colours) 3:1 on every surface they
//     sit on; --fg-3 is pinned off the hover surface (4.46:1): a hovered rail
//     item's text lifts to --fg.
// Run: node --import tsx scripts/theme.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(APP, rel), "utf8");

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
  }
};

/** The first value a custom property gets in a stylesheet, whitespace-trimmed. */
function prop(css: string, name: string): string {
  const m = css.match(new RegExp(`(?:^|[;{\\s])${name.replace(/[-]/g, "\\-")}\\s*:\\s*([^;]+);`));
  assert.ok(m, `${name} is defined`);
  return m[1].trim();
}

function cssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(APP, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...cssFiles(rel));
    else if (e.name.endsWith(".css")) out.push(rel);
  }
  return out;
}

const tokens = read("app/styles/tokens.css");
/** The component library's tokens, which the names in tokens.css point at. */
const uiTokens = read("../../packages/ui/src/tokens/tokens.css");

/** A custom property's value, following var() chains through both token files. */
function valueOf(name: string, depth = 0): string {
  assert.ok(depth < 10, `${name}: var() chain too deep`);
  const v = prop(name.startsWith("--dodd-") ? uiTokens : tokens, name).split(/\s/)[0];
  const m = v.match(/^var\((--[\w-]+)\)$/);
  return m ? valueOf(m[1], depth + 1) : v.toLowerCase();
}

check("brand tokens hold the Carbon values", () => {
  const want: Record<string, string> = {
    "--brand-color-background": "#05090a",
    "--brand-color-rail": "#0b1113",
    "--brand-color-surface": "#121a1c",
    "--brand-color-selected": "#1f2a2e",
    "--brand-color-hover": "#293235",
    "--brand-color-text": "#e6ecea",
    "--brand-color-secondary": "#bbc9c7",
    "--brand-color-muted": "#919897",
    "--brand-color-accent": "#42dda0",
    "--brand-color-on-accent": "#082118",
    "--brand-color-primary": "#dfeae8",
    "--brand-color-on-primary": "#0e1517",
    "--brand-color-border": "#30393c",
    "--brand-color-borderStrong": "#747f81",
    "--brand-color-danger": "#ff7887",
    "--brand-color-warning": "#f3b15d",
    "--brand-color-success": "#42dda0",
    "--brand-color-info": "#80afff",
    "--brand-color-protected": "#b69af9",
    "--brand-color-technical": "#70c7d9",
    "--brand-radius-control": "5px",
    "--brand-radius-panel": "5px",
  };
  for (const [k, v] of Object.entries(want)) assert.equal(valueOf(k), v, k);
});

check("the @dodd/ui tokens load before the names that point at them, and every one of those exists", () => {
  const imports = [...read("app/globals.css").matchAll(/@import "([^"]+)";/g)].map((m) => m[1]);
  assert.ok(imports.includes("@dodd/ui/tokens.css"));
  assert.ok(imports.indexOf("@dodd/ui/tokens.css") < imports.indexOf("./styles/tokens.css"));
  const used = [...new Set([...tokens.matchAll(/var\((--dodd-[\w-]+)\)/g)].map((m) => m[1]))];
  assert.ok(used.length > 20, `${used.length} names point at the package`);
  for (const name of used) prop(uiTokens, name);
});

check("role variables point at the brand tokens", () => {
  const want: Record<string, string> = {
    "--surface-0": "var(--brand-color-background)",
    "--surface-rail": "var(--brand-color-rail)",
    "--surface-1": "var(--brand-color-surface)",
    "--surface-2": "var(--brand-color-selected)",
    "--surface-3": "var(--brand-color-hover)",
    "--fg": "var(--brand-color-text)",
    "--fg-2": "var(--brand-color-secondary)",
    "--fg-3": "var(--brand-color-muted)",
    "--accent": "var(--brand-color-accent)",
    "--accent-fg": "var(--brand-color-on-accent)",
    "--primary": "var(--brand-color-primary)",
    "--primary-fg": "var(--brand-color-on-primary)",
    "--ok": "var(--brand-color-success)",
    "--warn": "var(--brand-color-warning)",
    "--danger": "var(--brand-color-danger)",
    "--info": "var(--brand-color-info)",
    "--line": "var(--brand-color-border)",
    "--line-strong": "var(--brand-color-borderStrong)",
    "--fg-4": "var(--brand-color-borderStrong)",
  };
  for (const [k, v] of Object.entries(want)) assert.equal(prop(tokens, k), v, k);
});

check("font roles name the self-hosted families first", () => {
  assert.equal(prop(tokens, "--brand-font-display"), '"Space Grotesk"');
  assert.equal(prop(tokens, "--brand-font-body"), '"Inter"');
  assert.equal(prop(tokens, "--brand-font-mono"), '"JetBrains Mono"');
  assert.match(prop(tokens, "--font-display"), /^var\(--brand-font-display\)/);
  assert.match(prop(tokens, "--font-sans"), /^var\(--brand-font-body\)/);
  assert.match(prop(tokens, "--font-mono"), /^var\(--brand-font-mono\)/);
});

check("every @font-face file exists, with its family's licence beside it", () => {
  const fonts = read("app/styles/fonts.css");
  const faces = [...fonts.matchAll(/@font-face\s*{([^}]*)}/g)].map((m) => m[1]);
  assert.equal(faces.length, 6, "Latin and Latin Extended for three families");
  const families = new Set<string>();
  for (const f of faces) {
    const fam = f.match(/font-family:\s*"([^"]+)"/)?.[1];
    const url = f.match(/url\("([^"]+)"\)/)?.[1];
    assert.ok(fam && url, "family and url");
    families.add(fam);
    const file = path.resolve(APP, "app/styles", url);
    assert.ok(fs.existsSync(file), `${url} exists`);
    assert.equal(fs.readFileSync(file).subarray(0, 4).toString("latin1"), "wOF2", `${url} is woff2`);
    assert.match(f, /font-display:\s*swap/);
  }
  assert.deepEqual([...families].sort(), ["Inter", "JetBrains Mono", "Space Grotesk"]);
  for (const slug of ["inter", "space-grotesk", "jetbrains-mono"]) {
    const lic = read(`app/fonts/OFL-${slug}.txt`);
    assert.match(lic, /SIL Open Font License, Version 1\.1/, `${slug} licence`);
  }
  assert.match(read("app/globals.css"), /@import "\.\/styles\/fonts\.css";/);
});

check("no stylesheet loads from another origin", () => {
  for (const rel of [...cssFiles("app"), ...cssFiles("components")]) {
    const css = read(rel);
    const remote = css.match(/(?:url\(\s*["']?|@import\s+["'])(?:https?:)?\/\//i);
    assert.equal(remote, null, `${rel} loads ${remote?.[0]}`);
  }
});

check("no stylesheet names a font family outside the tokens", () => {
  const named = /\b(Consolas|Bahnschrift|Segoe UI|Menlo|Courier|Arial|Helvetica|Roboto)\b/;
  for (const rel of [...cssFiles("app"), ...cssFiles("components")]) {
    if (rel.endsWith(path.join("styles", "tokens.css"))) continue;
    const css = read(rel).replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(css, named, rel);
  }
});

// The Carbon type scale (DESIGN.md "Dodd Carbon v0.53"): 30/18/16/14/13/12.
const CARBON_PX = new Set([12, 13, 14, 16, 18, 30]);
const VIEW_KIT_CSS = "../../packages/view-kit/kit.css";

check("type tokens hold the Carbon scale and the roles point at it", () => {
  const want: Record<string, string> = {
    "--text-headline-lg": "30px",
    "--text-headline-md": "18px",
    "--text-title-lg": "16px",
    "--text-title-md": "14px",
    "--text-body-md": "14px",
    "--text-body-sm": "13px",
    "--text-label-md": "13px",
    "--text-label-sm": "12px",
    "--text-mono-md": "13px",
    "--text-mono-sm": "12px",
    "--text-display": "var(--text-headline-md)",
    "--text-title": "var(--text-title-md)",
    "--text-body": "var(--text-body-sm)",
    "--text-meta": "var(--text-label-sm)",
    "--text-mono": "var(--text-mono-sm)",
    "--text-label": "var(--text-mono-sm)",
  };
  for (const [k, v] of Object.entries(want)) assert.equal(v.endsWith("px") ? valueOf(k) : prop(tokens, k), v, k);
  for (const old of ["--text-hero", "--text-page", "--text-tile", "--text-kpi", "--text-kpi-lg"]) {
    assert.ok(!new RegExp(`${old}\\b`).test(tokens), `${old} is retired`);
  }
});

check("every font size in a stylesheet or inline style is on the Carbon scale", () => {
  const bad: string[] = [];
  const sizeOk = (v: string) => {
    v = v.trim();
    if (/^var\(--(?:text-[a-z-]+|dodd-type-[a-z-]+-size)\)$/.test(v) || v === "inherit") return true;
    const px = /^([0-9.]+)px$/.exec(v);
    return !!px && CARBON_PX.has(Number(px[1]));
  };
  // The view kit's stylesheet is inlined into sandboxed project documents, whose defaults it carries itself.
  for (const rel of [...cssFiles("app"), ...cssFiles("components"), VIEW_KIT_CSS]) {
    const css = read(rel).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/font-size\s*:\s*([^;}]+)/g)) if (!sizeOk(m[1])) bad.push(`${rel}: font-size: ${m[1].trim()}`);
    // A size token's own value (the view kit's defaults, tokens.css).
    for (const m of css.matchAll(/(--text-[a-z-]+)\s*:\s*([0-9.]+px)/g)) if (!sizeOk(m[2])) bad.push(`${rel}: ${m[1]}: ${m[2]}`);
    // The shorthand: [style] [weight] <size>[/<line-height>] <family>
    for (const m of css.matchAll(/\bfont\s*:\s*([^;}]+)/g)) {
      const v = m[1].trim();
      if (v === "inherit") continue;
      const size = /(?:^|\s)((?:var\(--(?:text-[a-z-]+|dodd-type-[a-z-]+-size)\)|[0-9.]+(?:px|em|rem|%)))(?:\/|\s)/.exec(v);
      if (!size || !sizeOk(size[1])) bad.push(`${rel}: font: ${v}`);
    }
  }
  const tsx = (dir: string): string[] =>
    fs.readdirSync(path.join(APP, dir), { withFileTypes: true }).flatMap((e) => {
      const rel = path.join(dir, e.name);
      return e.isDirectory() ? tsx(rel) : /\.tsx?$/.test(e.name) ? [rel] : [];
    });
  for (const rel of [...tsx("app"), ...tsx("components"), ...tsx("lib")]) {
    const src = read(rel);
    for (const m of src.matchAll(/fontSize\s*:\s*("?)([0-9.]+)(px)?\1/g)) {
      if (!CARBON_PX.has(Number(m[2]))) bad.push(`${rel}: fontSize: ${m[2]}`);
    }
    // CSS written as a string (a frame's error document).
    for (const m of src.matchAll(/font-size:([0-9.]+)px/g)) if (!CARBON_PX.has(Number(m[1]))) bad.push(`${rel}: font-size:${m[1]}px`);
  }
  assert.deepEqual(bad, [], "off-scale font sizes");
});

check("no uppercase or tracked labels (the frames set none; labels are mono)", () => {
  const bad: string[] = [];
  for (const rel of [...cssFiles("app"), ...cssFiles("components"), VIEW_KIT_CSS]) {
    const css = read(rel).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/text-transform\s*:\s*uppercase/g)) bad.push(`${rel}: ${m[0]}`);
  }
  assert.deepEqual(bad, [], "uppercase labels");
  assert.match(read("app/styles/text.css"), /\.t-label\s*\{[^}]*font-family:\s*var\(--font-mono\)/, ".t-label is the mono label");
});

check("no pills in the kit: the pill radius is the control radius; tags 3px, segments 1px", () => {
  assert.equal(prop(tokens, "--radius-full"), "var(--radius)");
  assert.equal(prop(tokens, "--radius-segment"), "1px");
  // The shared stylesheets (the kit); a page's own stylesheet is its page step's.
  const kit = ["app/globals.css", "app/styles/tokens.css", "app/styles/text.css", "app/styles/surfaces.css", "app/styles/components.css", "app/styles/status.css", "app/styles/shell.css"];
  const bad: string[] = [];
  for (const rel of kit) {
    const css = read(rel).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/border-radius\s*:\s*([^;}]+)/g)) {
      const v = m[1].trim();
      if (/\b(999|9999)px\b/.test(v) || (/px\b/.test(v) && parseFloat(v) > 5)) bad.push(`${rel}: border-radius: ${v}`);
    }
  }
  assert.deepEqual(bad, [], "pill or rounded radii in the kit");
  const comp = read("app/styles/components.css");
  for (const cls of [".tk-tag", ".c-chip", ".c-seg-item"]) {
    const block = new RegExp(`\\${cls}\\s*\\{([^}]*)\\}`).exec(comp)?.[1] ?? "";
    assert.match(block, /border-radius:\s*var\(--radius(-sm)?\)/, `${cls} is square`);
  }
});

check("corners: nothing above 5 px in any stylesheet, from one shared value", () => {
  const files = [...cssFiles("app"), ...cssFiles("../../packages/ui/src"), "../../packages/view-kit/kit.css"];
  assert.ok(files.length > 60, `${files.length} stylesheets`);
  const bad: string[] = [];
  for (const rel of files) {
    const css = read(rel).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/(?:border(?:-[a-z]+)*-radius|--[\w-]*radius[\w-]*)\s*:\s*([^;}]+)/g)) {
      if ([...m[1].matchAll(/(\d*\.?\d+)px\b/g)].some((n) => Number(n[1]) > 5)) bad.push(`${rel}: ${m[0].trim()}`);
    }
  }
  assert.deepEqual(bad, []);
  for (const name of ["--radius", "--brand-radius-control"]) assert.equal(prop(tokens, name), "var(--dodd-radius-md)", name);
  // The view kit ships without the component package, so it carries a copy of the token (kit.selftest.mjs compares all of them).
  const kit = read("../../packages/view-kit/kit.css");
  assert.equal(prop(kit, "--dodd-radius-md"), prop(uiTokens, "--dodd-radius-md"), "the view kit");
  assert.equal(prop(kit, "--radius"), "var(--dodd-radius-md)", "the view kit");
});

check("corners: what is meant round stays round (dots, switches, radios)", () => {
  assert.match(read("app/globals.css"), /\.dot \{[^}]*border-radius: 50%/);
  assert.match(read("../../packages/ui/src/switch/switch.css"), /border-radius: var\(--_track\);[\s\S]*border-radius: 50%;/);
  assert.match(read("../../packages/ui/src/choice/choice.css"), /\[type='radio'\] \{ border-radius: 50%; \}/);
});

check("no glow and no decorative canvas pattern", () => {
  assert.doesNotMatch(prop(tokens, "--glow-danger"), /\d+px\s+color-mix|blur|\b32px\b/);
  assert.doesNotMatch(read("app/styles/shell.css"), /background-image:\s*radial-gradient/);
});

/** A colour's value as #rrggbb. */
function resolve(name: string): string {
  const v = valueOf(name);
  assert.match(v, /^#[0-9a-f]{6}$/, `${name} resolves to a hex colour (got ${v})`);
  return v;
}
function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

check("contrast: text 4.5:1, state indicators and outlines 3:1 on every surface", () => {
  const all = ["--surface-0", "--surface-rail", "--surface-1", "--surface-2", "--surface-3"];
  const noHover = all.filter((x) => x !== "--surface-3");
  const need: [string, string[], number][] = [
    ["--fg", all, 4.5],
    ["--fg-2", all, 4.5],
    ["--fg-3", noHover, 4.5],
    ["--fg-4", all, 3],
    ["--line-strong", all, 3],
    ["--accent", all, 3],
    ["--ok", all, 3],
    ["--warn", all, 3],
    ["--danger", all, 3],
    ["--info", all, 3],
    ["--protected", all, 3],
  ];
  const low: string[] = [];
  for (const [fg, bgs, min] of need) {
    for (const bg of bgs) {
      const r = contrast(resolve(fg), resolve(bg));
      if (r < min) low.push(`${fg} on ${bg}: ${r.toFixed(2)} < ${min}`);
    }
  }
  for (const [fg, bg] of [["--accent-fg", "--accent"], ["--primary-fg", "--primary"]]) {
    const r = contrast(resolve(fg), resolve(bg));
    if (r < 4.5) low.push(`${fg} on ${bg}: ${r.toFixed(2)} < 4.5`);
  }
  assert.deepEqual(low, []);
  assert.match(read("app/styles/dodd-rail.css"), /:hover\s*{[^}]*\bcolor:\s*var\(--dodd-color-text\)/, "a hovered menu entry's text is the primary one");
});

console.log(`\ntheme selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
