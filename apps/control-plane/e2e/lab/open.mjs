// Opens a page of the dashboard in one of its states: a made-up workspace, a dashboard on it whose clock stands still, and a browser page
// that is only handed out once it shows what the state promises. Used by ../lab.mjs and ../specs/40-lab.spec.mjs; the states are in states/.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { eventually, settle } from "../lib/page.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP = path.resolve(HERE, "..", "..");
export const DIST = ".next-e2e";
/** The time in every state. It has passed on every computer, so no file can be from after it by accident. */
export const NOW = Date.parse("2026-12-22T14:00:00Z");
const PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const phone = { isMobile: true, hasTouch: true, userAgent: PHONE };
/** For a browser that draws the same page the same way each time: it paints whole pieces, one after the other, without the graphics card. */
export const STEADY = ["--disable-gpu", "--disable-partial-raster", "--num-raster-threads=1", "--disable-checker-imaging", "--disable-threaded-animation", "--disable-threaded-scrolling", "--run-all-compositor-stages-before-draw", "--disable-skia-runtime-opts", "--force-color-profile=srgb"];
/** The widths of the acceptance list (section 1, b), each as the device that has it. */
export const SIZES = {
  1920: { viewport: { width: 1920, height: 1080 } }, 2560: { viewport: { width: 2560, height: 1440 } },
  1280: { viewport: { width: 1280, height: 800 }, hasTouch: true }, 800: { viewport: { width: 800, height: 1280 }, hasTouch: true },
  390: { viewport: { width: 390, height: 844 }, ...phone }, 360: { viewport: { width: 360, height: 780 }, ...phone },
};

/** Is the state there at this width? `only`, of a page or a state: "phone" is what has the tab bar at the bottom, "wide" what has the menu. */
export const isAt = (page, spec, width) => { const only = spec.only ?? page.only; return !only || (only === "phone") === (width <= 760); };

/** Runs `write`, which must not wait for anything, with the clock at NOW: the fixtures count their times from it. */
export function atNow(write) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...args) { super(...(args.length ? args : [NOW])); }
    static now() { return NOW; }
  };
  try { return write(); } finally { globalThis.Date = Real; }
}

/** What makes a program run on the made-up computer (computer.cjs). */
const COMPUTER = path.join(HERE, "computer.cjs");
const LAB_NOW = new Date(NOW).toISOString();

/** What a state's functions get to change the workspace with. Paths are inside it. */
const tools = (root) => {
  const ws = path.join(root, "ws");
  const at = (rel) => path.join(ws, rel);
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  };
  return {
    root, ws, put,
    /** Takes a file or folder away and leaves something that can't be read in its place: a file for a folder, a folder for a file. */
    block: (rel) => {
      const folder = fs.existsSync(at(rel)) ? fs.statSync(at(rel)).isDirectory() : !path.extname(rel);
      fs.rmSync(at(rel), { recursive: true, force: true });
      if (folder) put(rel, ""); else fs.mkdirSync(at(rel), { recursive: true });
    },
    remove: (rel) => fs.rmSync(at(rel), { recursive: true, force: true }),
    /** Runs a fixture that is a program of its own, on the made-up computer: its first argument is the workspace. */
    run: (fixture, ...args) => {
      const home = path.join(root, "home");
      const { status, stderr } = spawnSync(process.execPath, ["--require", COMPUTER, "--import", "tsx", path.join(APP, "e2e", "fixtures", fixture), ws, ...args], {
        cwd: APP, encoding: "utf8", windowsHide: true, env: { ...process.env, HOME: home, USERPROFILE: home, DODD_LAB_NOW: LAB_NOW, DODD_LAB_IDS: "1" },
      });
      if (status !== 0) throw new Error(`${fixture} could not write the workspace: ${stderr}`);
    },
  };
};

/** A file written just now would be from the future for a dashboard whose clock stands at NOW. */
function age(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath, entry.name);
    if (entry.isFile() && fs.statSync(file).mtimeMs > NOW) fs.utimesSync(file, NOW / 1000, NOW / 1000);
  }
}

/**
 * What may be written while a page opens: only caches, by their path and with the reason. Each can be deleted at any time and the page stays
 * the same, which 40-lab.spec.mjs shows. Every other file that changes is a fault of the page.
 */
export const CACHES = {
  ".dodd/cache/kept/": "what the lists need of each document; written by the dashboard after its start, for no page (lib/data/kept.ts)",
  ".dodd/cache/sessions-index/": "the search index over the sessions, built when Sessions asks for it (lib/data/session-index.ts)",
  ".dodd/lessons/index.json": "the lessons as they were parsed, kept until a lesson changes (packages/lessons/src/store.mjs)",
};
/** A cache that is a file is written beside its place first, as `<file>.<process>.<time>.tmp`. */
const isCache = (rel) => Object.keys(CACHES).some((cache) => (cache.endsWith("/") ? rel.startsWith(cache) : rel === cache || (rel.startsWith(`${cache}.`) && /^\d+\.\d+\.tmp$/.test(rel.slice(cache.length + 1)))));
/** All there is in a folder. A folder in it that goes away meanwhile ends the reading, so it begins again a moment later. Windows has its own words for it. */
export function allIn(dir, tries = 5) {
  try { return fs.readdirSync(dir, { withFileTypes: true, recursive: true }); } catch (e) {
    if (!["ENOENT", "EPERM", "EBUSY"].includes(e.code) || tries <= 1) throw e;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    return allIn(dir, tries - 1);
  }
}
/** Every other file of the workspace with its time and size. */
const filesOf = (ws) => new Map(allIn(ws).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name))
  .map((file) => [path.relative(ws, file).replaceAll("\\", "/"), file]).filter(([rel]) => !isCache(rel))
  .flatMap(([rel, file]) => { const stat = fs.statSync(file, { throwIfNoEntry: false }); return stat ? [[rel, `${stat.mtimeMs} ${stat.size}`]] : []; }));
const changedIn = (before, after) => [...new Set([...before.keys(), ...after.keys()])].filter((rel) => before.get(rel) !== after.get(rel));

/** Writes the workspace of a state into `root`. The same bytes every time. */
export function writeState(page, spec, root) {
  const kit = tools(root);
  fs.mkdirSync(kit.ws, { recursive: true });
  const env = atNow(() => {
    const made = (spec.write ?? page.write)(kit);
    if (made) kit.made = made;
    spec.change?.(kit);
    return made?.env;
  });
  age(root);
  return { kit, env };
}

/** What a page's answer says to the script in the browser: rows of "id:value", in as many pieces as the server liked. */
const rowsOf = (html) => [...html.matchAll(/self\.__next_f\.push\((\[1,"(?:[^"\\]|\\.)*"\])\)<\/script>/g)].map((m) => JSON.parse(m[1])[1]).join("").split("\n");
const ofMenu = (row) => row.includes('"unreadReports"');
/** The answer up to `end`, with the counts of the menu: they are read beside the page, ready a moment before it or a moment after it. */
function before(html, end) {
  let head = html.slice(0, end);
  while (rowsOf(head).at(-1)) head = head.slice(0, head.lastIndexOf("<script")); // half a row
  const counts = rowsOf(head).some(ofMenu) ? undefined : rowsOf(html).find(ofMenu);
  return counts ? `${head}<script nonce="${/nonce="([^"]+)"/.exec(html)?.[1]}">self.__next_f.push(${JSON.stringify([1, `${counts}\n`]).replaceAll("<", "\\u003c")})</script>` : head;
}

/**
 * Stands before a dashboard and lets everything through, but keeps a page's answer from the piece on that holds `words`: the page is still
 * loading, for as long as somebody looks. With `cut` the connection ends there instead.
 */
export async function holding(base, words, cut) {
  const server = http.createServer((request, response) => {
    const isPage = request.headers["sec-fetch-dest"] === "document";
    const headers = { ...request.headers, ...(isPage ? { "accept-encoding": "identity" } : {}) };
    // The address goes in as a path: written behind `base`, one like "*@elsewhere/" would name another host.
    const ask = http.request(base, { path: request.url, method: request.method, headers }, (answer) => {
      response.writeHead(answer.statusCode, answer.headers);
      if (!isPage) return answer.pipe(response);
      let text = "";
      answer.setEncoding("utf8");
      answer.on("data", (piece) => { text += piece; });
      answer.on("end", () => {
        const found = text.indexOf(words);
        if (found < 0) return response.end(text);
        response.write(before(text, Math.max(text.lastIndexOf("<script", found), text.lastIndexOf("<div hidden", found))));
        if (cut) response.end();
      });
    });
    ask.on("error", () => response.destroy());
    request.pipe(ask);
    response.on("close", () => ask.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, stop: () => { server.closeAllConnections(); server.close(); } };
}

/** From now on what a refresh reads is lost on its way from the line on that holds `words`. */
const loseRefresh = (page, words) => page.route((url) => url.searchParams.has("_rsc"), async (route) => {
  try {
    const response = await route.fetch();
    const lines = (await response.text()).split("\n");
    await route.fulfill({ response, body: lines.filter((line) => !line.includes(words)).join("\n") });
  } catch { // the page was closed while it read a link ahead; an error here would end the whole command
    await route.abort().catch(() => {});
  }
});

const find = (page, what) => (typeof what === "function" ? what(page) : page.getByText(what)).filter({ visible: true }).first();

/** What the page shows, for the message about a state that was not reached: a miss that comes once in many runs can't be looked at again. */
const itSays = async (page) => `It says: ${(await page.locator("main").first().innerText({ timeout: 1000 }).catch(() => "nothing that can be read")).replace(/\s+/g, " ").slice(0, 300)}`;

/** Fails unless the page shows everything the state promises, and nothing it rules out. */
async function expectShown(page, { expect, never = [] }) {
  for (const what of [expect].flat()) {
    await find(page, what).waitFor({ timeout: 10_000 }).catch(async () => {
      throw new Error(`the page does not show ${typeof what === "function" ? what : JSON.stringify(what instanceof RegExp ? String(what) : what)}. ${await itSays(page)}`);
    });
  }
  for (const what of [never].flat()) if (await find(page, what).count()) throw new Error(`the page shows ${JSON.stringify(what)}`);
}

/** Does the page show this state now? For a look at a page that is known to be in another one. */
export async function shows(page, { expect, never = [] }) {
  for (const what of [expect].flat()) if (!(await find(page, what).count())) return false;
  for (const what of [never].flat()) if (await find(page, what).count()) return false;
  return true;
}

/** A page that is held never says that it has loaded: it is ready when React has taken it over and nothing in it changes for half a second. */
const still = async (page) => {
  await page.waitForFunction(() => Object.keys(document.querySelector("nav a[href]") ?? {}).some((key) => key.startsWith("__reactFiber")));
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (let same = 0, last = ""; same < 10; ) {
      const now = document.body.innerHTML;
      same = now === last ? same + 1 : 0;
      last = now;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
};

/** A page that shows where the workspace is shows a made-up place: the real one has another name each time, and the user of this computer in it. */
const madeUpPlace = (page, root) => page.evaluate((places) => {
  const change = (text) => places.reduce((all, place) => all.replaceAll(place, "/made-up"), text);
  const nodes = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    if (node.parentElement?.closest("script, style")) continue;
    if (node.nodeType === Node.TEXT_NODE) { if (change(node.data) !== node.data) node.data = change(node.data); } else {
      for (const name of ["title", "data-tip", "aria-label", "aria-description", "aria-valuetext", "placeholder", "alt"]) { const text = node.getAttribute(name); if (text && change(text) !== text) node.setAttribute(name, change(text)); }
    }
  }
}, [root, root.replaceAll("\\", "/")]);

/**
 * The window as high as all there is to scroll, so that a picture shows the whole page. Under an open dialog or menu it stays as it is, and
 * where a panel takes the whole screen of a phone, only what is in the panel counts. What scrolls as much in a higher window, a sheet with a
 * height of its own, doesn't count either. True if there is more than fits in a picture.
 */
async function unroll(page) {
  const start = page.viewportSize();
  let last = start.height;
  for (let i = 0; i < 20; i++) {
    const { width, height } = page.viewportSize();
    const { more, inVain } = await page.evaluate((grown) => {
      if (document.querySelector("dialog[open], :popover-open")) return { more: 0 };
      const covers = (e) => getComputedStyle(e).position === "fixed" && e.offsetWidth >= innerWidth && e.offsetHeight >= innerHeight && e.innerText.trim();
      let top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      while (top && !covers(top)) top = top.parentElement;
      top ??= document.documentElement;
      const rest = (e) => e.scrollHeight - e.clientHeight;
      const lab = (window.labRests ??= { last: new Map(), stays: new Set(), began: [top, ...top.querySelectorAll("*")].filter((e) => e.scrollTop).map((e) => [e, e.scrollTop]) });
      const most = Math.max(0, ...lab.last.values());
      let inVain = false;
      if (grown) for (const [e, was] of lab.last) if (was >= 1 && rest(e) >= was) { lab.stays.add(e); inVain ||= was === most; }
      lab.last = new Map([top, ...top.querySelectorAll("*:not(textarea, pre)")]
        .filter((e) => !lab.stays.has(e) && (e === document.documentElement || /auto|scroll/.test(getComputedStyle(e).overflowY))).map((e) => [e, rest(e)]));
      return { more: Math.max(0, ...lab.last.values()), inVain };
    }, height > last);
    last = height;
    if (inVain) { await page.setViewportSize(start); last = start.height; continue; } // from the beginning, without what stays
    if (more < 1) {
      // A higher window moved what scrolls: what still does stands where it stood.
      await page.evaluate(() => { for (const [e, y] of window.labRests?.began ?? []) e.scrollTop = y; });
      return false;
    }
    if (height >= MOST) return true;
    await page.setViewportSize({ width, height: Math.min(MOST, height + more) });
  }
  return true;
}
/** The highest picture. The first 50 rows of a list and what is below them fit on a phone. */
export const MOST = 9000;

/**
 * Makes the workspace of a state and starts its dashboard. `open(width)` gives a page that shows the state, in a window of that size, and
 * throws when it doesn't come to that; `open(width, other)` shows another state on the same files; `picture(width)` gives the PNG, `cut` names the widths whose page is higher, and
 * `errors` what broke in the browser. `written()` names what was written while the page opened, up to the state's `act`: requests that are no
 * GET or HEAD, and files of the workspace. Call `close` at the end. A state whose `act` changes files (`once: true`) can be opened a single time.
 */
export async function openState({ row, page: shared }, name, spec, browser) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-lab-")));
  const stops = [() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })];
  let closing;
  const close = () => (closing ??= (async () => { for (const stop of stops.reverse()) await stop(); })());
  try {
    const { kit, env } = writeState(shared, spec, root);
    const home = path.join(root, "home");
    const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((key) => [key, path.join(home, key.toLowerCase())]));
    for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
    const dashboard = await startDashboard({
      app: APP,
      env: dashboardEnv({ home: kit.ws, dist: DIST, extra: {
        DODD_WIDGET: "0", TZ: "UTC", HOME: home, USERPROFILE: home, ...homes, ...env, ...spec.env,
        DODD_LAB_NOW: LAB_NOW, NODE_OPTIONS: `--require ${JSON.stringify(COMPUTER.replaceAll("\\", "/"))}`,
      } }),
    });
    stops.push(() => dashboard.stop());
    let { base } = dashboard;
    if (spec.hold ?? spec.cut) {
      const proxy = await holding(base, spec.hold ?? spec.cut, Boolean(spec.cut));
      stops.push(proxy.stop);
      ({ base } = proxy);
    }
    const url = `${base}${spec.url ?? shared.url}`;
    const cut = [];
    const errors = [];
    const writes = new Set();
    let look = () => {};

    const open = async (width, as = spec) => {
      const { viewport, ...size } = SIZES[width];
      const ctx = await browser.newContext({ ...size, viewport: { ...viewport, height: spec.height ?? viewport.height }, baseURL: base, colorScheme: "dark", reducedMotion: "reduce", timezoneId: "UTC", locale: "en-GB" });
      stops.push(() => ctx.close().catch(() => {}));
      await ctx.clock.setFixedTime(NOW);
      const page = await ctx.newPage();
      page.setDefaultTimeout(15_000);
      const problems = [];
      page.on("pageerror", (e) => { if (e.message !== spec.breaks) { problems.push(e.message); errors.push(e.message); } });
      // The page hears of a changed file only from then on. The time runs from here, so it holds the opening of the page too.
      const listens = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/events"), { timeout: 60_000 });
      listens.catch(() => {}); // most states don't ask
      look(); // what the page before this one wrote late
      const files = filesOf(kit.ws);
      const asks = (r) => { if (!["GET", "HEAD"].includes(r.method())) writes.add(`${r.method()} ${new URL(r.url()).pathname}`); };
      page.on("request", asks);
      look = () => { for (const rel of changedIn(files, filesOf(kit.ws))) writes.add(rel); };
      try {
        await as.before?.(page);
        await page.goto(as === spec ? url : `${base}${as.url ?? shared.url}`, { waitUntil: spec.hold ? "commit" : "load", timeout: 45_000 });
        if (!spec.hold) await settle(page);
        if (as.act) { look(); look = () => {}; page.off("request", asks); }
        try {
          await as.act?.({ ...kit, page, ctx, atNow, eventually, listening: () => listens, loseRefresh: (words) => loseRefresh(page, words) });
        } catch (e) { throw new Error(`${e.message.split("\n")[0]} ${await itSays(page)}`); }
        await expectShown(page, as);
        await (spec.hold ? still(page) : settle(page));
        look();
        await madeUpPlace(page, root);
      } catch (e) {
        throw new Error(`${row} ${as === spec ? name : as.url} at ${width}px: ${e.message.split("\n")[0]}${problems.length ? ` (in the browser: ${problems[0]})` : ""}`);
      }
      return page;
    };
    /** The state is looked at before and after, so what is in the picture is the state. */
    const picture = async (width) => {
      const page = await open(width);
      if (!spec.height && await unroll(page)) cut.push(width);
      await page.mouse.move(0, 0);
      // Longer than a step may take: on GitHub three pictures weren't there after 15 seconds, while another state was open beside them.
      const png = await page.screenshot({ animations: "disabled", caret: "hide", timeout: 60_000 });
      await expectShown(page, spec).catch((e) => { throw new Error(`${row} ${name} at ${width}px, after its picture: ${e.message}`); });
      await page.context().close();
      return png;
    };
    return { url, kit, open, picture, cut, errors, written: () => { look(); return [...writes]; }, close };
  } catch (e) {
    await close();
    throw e;
  }
}
