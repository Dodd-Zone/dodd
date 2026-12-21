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
  {
    const touched: string[] = [];
    const realpathNative = fs.realpathSync.native;
    const statSync = fs.statSync;
    const readdirSync = fs.readdirSync;
    const note = (p: unknown) => touched.push(String(p));
    // Off Windows a leading backslash is an ordinary file name, so only forward slashes count.
    const network = process.platform === "win32" ? /^[\\/]{2}/ : /^\/\//;
    const hostile = (p: unknown) => network.test(String(p)) || String(p).startsWith(outside);
    Object.assign(fs.realpathSync, { native: ((p: fs.PathLike, ...rest: unknown[]) => {
      if (hostile(p)) {
        note(p);
        throw Object.assign(new Error("blocked by the selftest"), { code: "ENOENT" });
      }
      return (realpathNative as (...a: unknown[]) => string)(p, ...rest);
    }) as typeof fs.realpathSync.native });
    Object.assign(fs, {
      statSync: (p: unknown, ...rest: unknown[]) => {
        if (hostile(p)) note(p);
        return (statSync as (...a: unknown[]) => unknown)(p, ...rest);
      },
      readdirSync: (p: unknown, ...rest: unknown[]) => {
        if (hostile(p)) note(p);
        return (readdirSync as (...a: unknown[]) => unknown)(p, ...rest);
      },
    });
    try {
      const unc = ["\\\\203.0.113.1\\share", "//203.0.113.1/share/x", "\\\\?\\UNC\\203.0.113.1\\share", "\\\\.\\C:\\", path.join(ws, "..", "..", "..", "elsewhere"), path.join(outside, "private.txt")];
      for (const p of unc) {
        const l = await list(p);
        check(`a hostile path is refused (403/404) and never looked at: ${JSON.stringify(p)}`, l.status === 403 || l.status === 404, String(l.status));
      }
      const k = (await call({ op: "stat", paths: unc })).body.kinds as Record<string, string>;
      // Off Windows a backslash is a file name, so those relative names are under the working folder.
      const mustBeOutside = unc.filter((p) => process.platform === "win32" || !p.includes("\\"));
      check("stat answers outside for every hostile path", mustBeOutside.every((p) => k[p] === "outside"), JSON.stringify(k));
      check("no hostile path reached realpath, stat or readdir", touched.length === 0, touched.join(" | "));
    } finally {
      Object.assign(fs.realpathSync, { native: realpathNative });
      Object.assign(fs, { statSync, readdirSync });
    }
  }

  // reveal stays limited to the workspace and its memory folder
  r = await call({ op: "reveal", path: path.join(outside, "private.txt") });
  check("reveal: a file elsewhere is refused", r.status === 400);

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
