// @selftest react-server
// POST /api/fs (the path picker) lists only the workspace, the org folder around it, the
// core and the repos beside the org folder, never any folder on the machine (S-24 of the
// security review: through a remote-access gateway that was remote folder browsing).
//
//   pnpm --filter @dodd/control-plane selftest

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = "") {
  total += 1;
  if (cond) pass += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

// base/Lab/<org>/<ws> is the workspace; base/Lab holds the repos beside the org folder.
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-fs-")));
const lab = path.join(base, "Lab");
const org = path.join(lab, "org");
const ws = path.join(org, "ws");
const repo = path.join(lab, "repoA");
const plain = path.join(lab, "plain");
const outside = path.join(base, "elsewhere");
const mk = (p: string) => fs.mkdirSync(p, { recursive: true });
[path.join(ws, "content"), path.join(repo, ".git"), path.join(repo, "src"), path.join(plain, "deep"), outside].forEach(mk);
fs.writeFileSync(path.join(outside, "private.txt"), "x");
fs.writeFileSync(path.join(repo, "README.md"), "x");
fs.writeFileSync(path.join(plain, "deep", "a.txt"), "x");
process.env.DODD_HOME = ws;
delete process.env.DODD_FS_ROOTS;

async function main() {
  const { POST } = await import("../app/api/fs/route");
  const call = async (body: unknown) => {
    const res = await POST(new Request("http://127.0.0.1/api/fs", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  const list = (p?: string) => call({ op: "list", path: p });

  let r = await list();
  const placePaths = (r.body.places as { path: string }[]).map((p) => p.path);
  check("list without a path starts at the workspace", r.status === 200 && r.body.path === ws, JSON.stringify(r.body).slice(0, 200));
  check("places do not offer home, drives or /", !placePaths.some((p) => p === os.homedir() || /^[A-Za-z]:\$/.test(p) || p === "/"), placePaths.join(" | "));
  check("places offer the repos folder", placePaths.includes(lab), placePaths.join(" | "));

  check("the workspace lists", (await list(ws)).status === 200);
  check("a folder in the workspace lists", (await list(path.join(ws, "content"))).status === 200);
  check("the org folder lists", (await list(org)).status === 200);
  r = await list(lab);
  check("the repos folder lists", r.status === 200);
  check("a git repo beside the org folder lists", (await list(repo)).status === 200);
  check("a folder inside that repo lists", (await list(path.join(repo, "src"))).status === 200);
  check("a non-repo folder beside the org folder is refused", (await list(plain)).status === 403);
  check("a folder inside a non-repo folder is refused", (await list(path.join(plain, "deep"))).status === 403);
  r = await list(outside);
  check("a folder elsewhere on the machine is 403", r.status === 403, String(r.status));
  check("the refusal lists nothing", !("entries" in r.body));
  check("the temp root (a parent of the repos folder) is 403", (await list(base)).status === 403);
  check("the home folder is 403", (await list(os.homedir())).status === 403);
  check("the file system root is 403", (await list(path.parse(base).root)).status === 403);
  check("traversal out of the workspace is 403", (await list(path.join(ws, "..", "..", "..", "elsewhere"))).status === 403);
  check("traversal with ../ segments inside the workspace still lists", (await list(path.join(ws, "content", ".."))).status === 200);
  check("a missing folder inside the workspace is 404", (await list(path.join(ws, "nope"))).status === 404);
  r = await list(path.join(lab, "repoA", "..", "plain"));
  check("traversal from a repo to a sibling non-repo is 403", r.status === 403, String(r.status));
  r = await list(ws);
  check("the workspace's parent is offered", r.body.parent === org, String(r.body.parent));
  r = await list(lab);
  check("the repos folder has no parent to climb to", r.body.parent === null, String(r.body.parent));

  // Links and junctions that lead out, and ones that stay in.
  let linked = false;
  try {
    fs.symlinkSync(outside, path.join(ws, "content", "out-link"), "junction");
    fs.symlinkSync(path.join(ws, "content"), path.join(ws, "in-link"), "junction");
    fs.symlinkSync(plain, path.join(repo, "to-plain"), "junction");
    linked = true;
  } catch {
    console.log("SKIP link checks: could not create a junction here");
  }
  if (linked) {
    check("a link out of the workspace is refused (403)", (await list(path.join(ws, "content", "out-link"))).status === 403);
    check("a path through that link is refused (403)", (await list(path.join(ws, "content", "out-link", "."))).status === 403);
    check("a link that stays inside lists", (await list(path.join(ws, "in-link"))).status === 200);
    check("a link from a repo to a non-repo folder is refused (403)", (await list(path.join(repo, "to-plain"))).status === 403);
    const k = (await call({ op: "stat", paths: [path.join(ws, "content", "out-link", "private.txt")] })).body.kinds;
    check("stat through a link out is not looked at", Object.values(k)[0] === "outside", JSON.stringify(k));
  }

  // stat
  const paths = [ws, path.join(ws, "nope"), path.join(repo, "README.md"), path.join(outside, "private.txt"), path.join(outside, "absent.txt"), path.join(plain, "deep", "a.txt")];
  const kinds = (await call({ op: "stat", paths })).body.kinds as Record<string, string>;
  check("stat: a workspace folder is dir", kinds[paths[0]] === "dir");
  check("stat: a missing workspace path is missing", kinds[paths[1]] === "missing");
  check("stat: a file in a repo is file", kinds[paths[2]] === "file");
  check("stat: an existing file elsewhere is outside", kinds[paths[3]] === "outside");
  check("stat: a missing path elsewhere is also outside (no existence oracle)", kinds[paths[4]] === "outside");
  check("stat: a file in a non-repo folder is outside", kinds[paths[5]] === "outside");

  // A request must never make the host open a network or device path, and a path outside
  // every root by its text must never reach realpath. Spy on the file system calls: a hostile
  // path that reaches one is a failure, whatever the call would have answered.
  const fsBrowse = await import("../lib/data/fs-browse");
  const isNetworkOrDevicePath = (p: string): boolean => (fsBrowse as { isNetworkOrDevicePath?: (p: string) => boolean }).isNetworkOrDevicePath?.(p) ?? false;
  for (const bad of ["\\\\203.0.113.1\\share", "\\\\203.0.113.1\\share\\x", "//203.0.113.1/share", "\\\\?\\UNC\\203.0.113.1\\share", "\\\\.\\C:\\", "\\\\?\\C:\\Windows", "\\??\\C:\\Windows", "/\\203.0.113.1\\share"]) {
    check(`isNetworkOrDevicePath refuses ${JSON.stringify(bad)}`, isNetworkOrDevicePath(bad));
  }
  for (const good of [ws, "C:\\Users\\x", "/home/x", "relative/dir", "\\one", ""]) {
    check(`isNetworkOrDevicePath keeps ${JSON.stringify(good)}`, !isNetworkOrDevicePath(good));
  }
  // Off Windows a leading backslash is an ordinary file name, so only forward slashes count.
  const network = process.platform === "win32" ? /^[\\/]{2}/ : /^\/\//;
  /** Run `body` with the calls that ask the file system about a path spied on; returns the hostile paths it touched. */
  async function spied(isHostile: (p: string) => boolean, body: () => Promise<void>): Promise<string[]> {
    const touched: string[] = [];
    const realpathNative = fs.realpathSync.native;
    const original = { statSync: fs.statSync, readdirSync: fs.readdirSync, existsSync: fs.existsSync };
    const note = (p: unknown) => {
      if (isHostile(String(p))) touched.push(String(p));
    };
    Object.assign(fs.realpathSync, { native: ((p: fs.PathLike, ...rest: unknown[]) => {
      if (isHostile(String(p))) {
        note(p);
        throw Object.assign(new Error("blocked by the selftest"), { code: "ENOENT" });
      }
      return (realpathNative as (...a: unknown[]) => string)(p, ...rest);
    }) as typeof fs.realpathSync.native });
    Object.assign(fs, {
      statSync: (p: unknown, ...rest: unknown[]) => {
        note(p);
        return (original.statSync as (...a: unknown[]) => unknown)(p, ...rest);
      },
      readdirSync: (p: unknown, ...rest: unknown[]) => {
        note(p);
        return (original.readdirSync as (...a: unknown[]) => unknown)(p, ...rest);
      },
      existsSync: (p: unknown) => {
        note(p);
        return (original.existsSync as (p: unknown) => boolean)(p);
      },
    });
    try {
      await body();
    } finally {
      Object.assign(fs.realpathSync, { native: realpathNative });
      Object.assign(fs, original);
    }
    return touched;
  }
  {
    const unc = ["\\\\203.0.113.1\\share", "//203.0.113.1/share/x", "\\\\?\\UNC\\203.0.113.1\\share", "\\\\.\\C:\\", path.join(ws, "..", "..", "..", "elsewhere"), path.join(outside, "private.txt")];
    const touched = await spied((p) => network.test(p) || p.startsWith(outside), async () => {
      for (const p of unc) {
        const l = await list(p);
        check(`a hostile path is refused (403/404) and never looked at: ${JSON.stringify(p)}`, l.status === 403 || l.status === 404, String(l.status));
      }
      const k = (await call({ op: "stat", paths: unc })).body.kinds as Record<string, string>;
      // Off Windows a backslash is a file name, so those relative names are under the working folder.
      const mustBeOutside = unc.filter((p) => process.platform === "win32" || !p.includes("\\"));
      check("stat answers outside for every hostile path", mustBeOutside.every((p) => k[p] === "outside"), JSON.stringify(k));
    });
    check("no hostile path reached realpath, stat or readdir", touched.length === 0, touched.join(" | "));
  }

  // A network entry in DODD_FS_ROOTS is ignored: not offered, and not asked about (existsSync included).
  {
    const entries = ["//203.0.113.9/share2", ...(process.platform === "win32" ? ["\\\\203.0.113.9\\share", "\\\\?\\UNC\\203.0.113.9\\share3"] : [])];
    process.env.DODD_FS_ROOTS = [...entries, outside].join(path.delimiter);
    let offered: string[] = [];
    const touched = await spied((p) => entries.some((e) => p === e || p.startsWith(e.replace(/[\\/]+$/, "") + path.sep)) || network.test(p), async () => {
      for (let i = 0; i < 3; i++) offered = ((await list(ws)).body.places as { path: string }[]).map((x) => x.path);
      await list(entries[0]);
    });
    check("a network DODD_FS_ROOTS entry is never stat'ed, listed or opened", touched.length === 0, touched.join(" | "));
    check("a network DODD_FS_ROOTS entry is not offered, a local one beside it still is", offered.includes(outside) && !offered.some((x) => entries.includes(x)), offered.join(" | "));
    delete process.env.DODD_FS_ROOTS;
  }

  // A link inside a root that points at a network path is neither followed nor listed, whether
  // its target is written as a UNC path or through the device namespace (`\\?\GLOBALROOT\Device\Mup`,
  // which readlink returns as `\??\...`).
  const netTargets = process.platform === "win32"
    ? ["\\\\203.0.113.9\\share", "\\\\?\\GLOBALROOT\\Device\\Mup\\203.0.113.9\\s"]
    : ["//203.0.113.9/share"];
  for (const netTarget of netTargets) {
    const netLink = path.join(ws, "content", "net-link");
    let made = false;
    try {
      fs.symlinkSync(netTarget, netLink, "dir");
      made = true;
    } catch (e) {
      console.log(`SKIP network-link checks for ${netTarget}: could not create a link here (${(e as NodeJS.ErrnoException).code})`);
    }
    if (made) {
      let entries: string[] = [];
      const touched = await spied((p) => p.startsWith(netLink) || network.test(p), async () => {
        const inside = await list(path.join(ws, "content"));
        entries = ((inside.body.entries ?? []) as { name: string }[]).map((x) => x.name);
        check(`a folder holding a link to a network path still lists (${netTarget})`, inside.status === 200, String(inside.status));
        check(`a path through the link is refused (403) (${netTarget})`, (await list(netLink)).status === 403);
        check(`a path below the link is refused (403) (${netTarget})`, (await list(path.join(netLink, "deeper"))).status === 403);
        const k = (await call({ op: "stat", paths: [netLink, path.join(netLink, "x.txt")] })).body.kinds as Record<string, string>;
        check(`stat does not look through the link (${netTarget})`, Object.values(k).every((v) => v === "outside"), JSON.stringify(k));
      });
      check(`the link to a network path is not offered as an entry (${netTarget})`, !entries.includes("net-link"), entries.join(" | "));
      check(`the link to a network path was never stat'ed, opened or listed (${netTarget})`, touched.length === 0, touched.join(" | "));
      fs.rmSync(netLink, { recursive: true, force: true });
    }
  }

  // A sibling folder whose name only folds onto a root's name (the Kelvin sign for "k") is a
  // different folder on Windows, and is not inside that root.
  {
    const root = path.join(base, "rootk");
    const kelvin = path.join(base, "root\u212A");
    mk(root);
    let distinct = false;
    try {
      mk(kelvin);
      distinct = fs.readdirSync(base).includes("root\u212A") && fs.readdirSync(base).includes("rootk");
    } catch {
      distinct = false;
    }
    if (!distinct) {
      console.log("SKIP case-fold checks: this file system does not keep the two names apart");
    } else {
      fs.writeFileSync(path.join(kelvin, "secret.txt"), "x");
      process.env.DODD_FS_ROOTS = root;
      check("the configured root itself lists", (await list(root)).status === 200);
      check("a Unicode case variant of the root's name is 403", (await list(kelvin)).status === 403);
      check("... also one level down", (await list(path.join(kelvin, "secret.txt"))).status === 403);
      const k = (await call({ op: "stat", paths: [path.join(kelvin, "secret.txt")] })).body.kinds as Record<string, string>;
      check("stat calls the case variant outside", Object.values(k)[0] === "outside", JSON.stringify(k));
      delete process.env.DODD_FS_ROOTS;
    }
  }


  // nothing on this computer is opened from here
  r = await call({ op: "reveal", path: path.join(ws, "content") });
  check("only list and stat are answered", r.status === 400 && /list.*stat/.test(String(r.body.error)), JSON.stringify(r.body));

  // DODD_FS_ROOTS adds a folder
  process.env.DODD_FS_ROOTS = outside;
  check("DODD_FS_ROOTS makes an extra folder listable", (await list(outside)).status === 200);
  check("... and appears among the places", ((await list(ws)).body.places as { path: string }[]).some((p) => p.path === outside));
  delete process.env.DODD_FS_ROOTS;
  check("... and only while it is set", (await list(outside)).status === 403);

  // Pulse also enumerates a configurable root. An unreadable plugin must not
  // hide the skills discovered under its siblings.
  const { frameworkSignals } = await import("../lib/data/framework-signals");
  const plugins = path.join(base, "plugins");
  process.env.DODD_FRAMEWORK_PLUGINS_DIR = plugins;
  for (const name of ["System Volume Information", "$Recycle.Bin", "_DevDrive-Check", "blocked", "visible"]) {
    mk(path.join(plugins, name, "skills", "example"));
  }
  const read = fs.readdirSync;
  try {
    Object.assign(fs, { readdirSync: new Proxy(read, { apply(target, self, args) {
      if (args[0] === path.join(plugins, "blocked", "skills")) throw Object.assign(new Error("denied"), { code: "EACCES" });
      return Reflect.apply(target, self, args);
    } }) });
    const signals = frameworkSignals();
    check("Pulse excludes volume metadata from plugin counts", signals.pluginCount === 2);
    check("Pulse keeps readable skill counts on access denial", signals.skillCount === 1);
  } finally {
    Object.assign(fs, { readdirSync: read });
    delete process.env.DODD_FRAMEWORK_PLUGINS_DIR;
  }

  fs.rmSync(base, { recursive: true, force: true });
  console.log(`\n${pass}/${total} checks passed`);
  process.exit(pass === total ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
