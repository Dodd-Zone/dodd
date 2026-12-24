// @selftest react-server
// The feedback routes and their store (app/api/feedback, packages/tasks/src/feedback.ts), on a made-up
// workspace. The agent's tool is in services/mcp/src/feedback.selftest.ts.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

let passed = 0;
async function check(name: string, run: () => unknown) {
  await run();
  passed++;
  console.log(`[feedback selftest] OK   ${name}`);
}

async function main() {
  const root = fs.mkdtempSync(join(tmpdir(), "dodd-feedback-"));
  process.env.DODD_HOME = root;
  for (const key of ["DODD_WORKSPACE", "DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES"]) delete process.env[key];
  fs.mkdirSync(join(root, "content"), { recursive: true });
  const stateDir = join(root, ".dodd");
  const folder = join(stateDir, "feedback");
  try {
    const list = await import("../app/api/feedback/route");
    const one = await import("../app/api/feedback/[id]/route");
    const picture = await import("../app/api/feedback/[id]/image/route");
    const store = await import("@dodd/tasks/feedback");

    const base = "http://localhost:38472/api/feedback";
    const page = { host: "localhost:38472", origin: "http://localhost:38472", "sec-fetch-site": "same-origin", "content-type": "application/json" };
    const post = (url: string, body: unknown, headers: Record<string, string> = page) => new Request(url, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
    const at = (id: string) => ({ params: Promise.resolve({ id }) });
    const send = async (body: unknown, headers?: Record<string, string>) => {
      const res = await list.POST(post(base, body, headers));
      return { status: res.status, body: await res.json() };
    };
    const decide = async (id: string, body: unknown, headers?: Record<string, string>) => {
      const res = await one.POST(post(`${base}/${id}`, body, headers), at(id));
      return { status: res.status, body: await res.json() };
    };
    const found = async (query = "") => (await (await list.GET(new Request(base + query))).json()) as { reports: any[]; total: number; all: number; unread: any[] };
    /** Every file of the workspace, by its path. */
    const files = () => (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => fs.statSync(join(root, f)).isFile());
    const stored = () => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("made-up picture")]);
    const image = (bytes: Buffer) => ({ type: "image/png", data: bytes.toString("base64") });

    await check("an empty workspace: no reports, nothing unread", async () => {
      assert.deepEqual(await found(), { reports: [], total: 0, all: 0, unread: [] });
    });

    const details = "  Version 1.2.3\r\n\tTypeError: <b>x</b>   made-up-marker-7f3a \u{1F600}\n\n";
    const happened = `First line\r\n<script>alert(1)</script> ${"é".repeat(5000 - 40)}`.padEnd(5000, ".");
    let full: any, short: any;
    await check("a full report and a short one: stored, listed and read back character for character", async () => {
      const a = await send({ kind: "looks-wrong", happened, expected: "It fits.\r\n", page: "Tasks", record: "/tasks?task=AA-1", details, image: image(png) });
      assert.equal(a.status, 201, JSON.stringify(a.body));
      const b = await send({ kind: "idea", happened: "Only this", expected: "", details: "" });
      assert.equal(b.status, 201);
      full = (await (await one.GET(new Request(`${base}/${a.body.id}`), at(a.body.id))).json()) as any;
      short = b.body;
      assert.deepEqual([full.happened, full.expected, full.details, full.record], [happened, "It fits.\r\n", details, "/tasks?task=AA-1"]);
      assert.deepEqual([full.state, full.by.who, full.delivery.state, full.image], ["kept", "me", "kept", { type: "image/png", bytes: png.length }]);
      assert.deepEqual([short.expected, short.details, short.image, short.page], [null, null, null, null]);
      assert.match(full.id, /^F-[0-9a-f]{12}$/);
      assert.deepEqual((await found()).reports.map((r) => r.id), [short.id, full.id]);
      assert.deepEqual([(await found("?kind=idea&who=me&status=kept")).total, (await found("?q=tasks")).total, (await found("?who=agent")).total, (await found("?who=agent")).all], [1, 1, 0, 2]);
      assert.equal((await list.GET(new Request(`${base}?status=sent`))).status, 400);
    });

    await check("the details are in exactly one file of the workspace", () => {
      const holding = files().filter((f) => fs.readFileSync(join(root, f), "utf8").includes("made-up-marker-7f3a"));
      assert.deepEqual(holding.map((f) => f.replaceAll("\\", "/")), [`.dodd/feedback/${full.id}/report.json`]);
    });

    await check("the picture comes back as it was, with a policy that lets nothing in it run", async () => {
      const res = await picture.GET(new Request(`${base}/${full.id}/image`), at(full.id));
      assert.deepEqual([res.status, res.headers.get("content-type"), res.headers.get("x-content-type-options"), res.headers.get("content-security-policy")], [200, "image/png", "nosniff", "sandbox; default-src 'none'"]);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), png);
      for (const id of [short.id, "F-000000000000", "../x"]) assert.equal((await picture.GET(new Request(base), at(id))).status, 404);
      assert.equal((await one.GET(new Request(base), at("../x"))).status, 404);
    });

    await check("every refusal says why and leaves nothing on the disk", async () => {
      const before = files();
      const ok = { kind: "idea", happened: "x" };
      const refused: [unknown, RegExp][] = [
        [{ ...ok, image: image(Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)])) }, /larger than 5 MB/],
        [{ ...ok, image: image(Buffer.from("just a text file named shot.png")) }, /PNG, JPEG or WebP/],
        [{ ...ok, image: image(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')) }, /PNG, JPEG or WebP/],
        [{ ...ok, image: { data: "not base64!" } }, /PNG, JPEG or WebP/],
        [{ ...ok, image: {} }, /data is missing/],
        [{ ...ok, kind: "praise" }, /kind is one of/],
        [{ ...ok, happened: " \n " }, /Write what happened/],
        [{ ...ok, happened: "x".repeat(5001) }, /longer than 5000/],
        [{ ...ok, details: 7 }, /must be text/],
        ...["https://example.com/a", "//example.com/a", "/\\example.com", "/\t/example.com", "javascript:alert(1)", "tasks"].map((record): [unknown, RegExp] => [{ ...ok, record }, /address of the dashboard/]),
      ];
      for (const [body, reason] of refused) {
        const res = await send(body);
        assert.equal(res.status, 400, `${reason}`);
        assert.match(res.body.error, reason);
      }
      assert.equal((await send("{not json")).status, 400);
      const huge = await send(ok, { ...page, "content-length": String(9 * 1024 * 1024) });
      assert.deepEqual([huge.status, /at most 5 MB/.test(huge.body.error)], [413, true]);
      assert.deepEqual(files(), before);
    });

    await check("a write from anything but the dashboard's page is refused", async () => {
      const before = files();
      const callers: Record<string, string>[] = [
        { host: page.host },
        { host: page.host, origin: page.origin },
        { ...page, origin: "http://example.com" },
        { ...page, "sec-fetch-site": "cross-site" },
      ];
      for (const headers of callers) {
        assert.equal((await send({ kind: "idea", happened: "x", image: image(png) }, headers)).status, 403);
        assert.equal((await decide(short.id, { action: "keep", expected: short.digest }, headers)).status, 403);
      }
      assert.deepEqual(files(), before);
    });

    const agent = (happened: string) => store.addFeedback(stateDir, store.parseNewFeedback({ kind: "missing", happened }), { who: "agent", label: "claude", session: null });
    await check("a disk that is full or can't be written: a plain error and no half report", async () => {
      const waiting = agent("Waits while the disk is full");
      const before = files(), real = fs.writeSync;
      fs.writeSync = (() => { throw Object.assign(new Error(`ENOSPC: no space left, write '${root}'`), { code: "ENOSPC" }); }) as typeof fs.writeSync;
      syncBuiltinESMExports();
      try {
        const res = await send({ kind: "idea", happened: "x", details: "d", image: image(png) });
        assert.equal(res.status, 500);
        assert.equal(res.body.error, "The report couldn't be saved: the disk is full. Nothing was changed.");
        const { inWords } = await import("../lib/data/read-error");
        assert.deepEqual(["It failed (EACCES). Try.", "It failed (EBUSY).", "It failed (EWEIRD).", "It failed (ERR_SQLITE_ERROR).", "It failed (no code)."].map(inWords), ["It failed: Dodd isn't allowed to write there. Try.", "It failed: another program uses the file.", "It failed.", "It failed.", "It failed (no code)."]);
        assert.ok(!res.body.error.includes(root));
        assert.equal((await decide(waiting.id, { action: "keep", expected: store.feedbackDigest(waiting) })).status, 500);
        assert.deepEqual(store.getFeedback(stateDir, waiting.id), waiting);
      } finally {
        fs.writeSync = real;
        syncBuiltinESMExports();
      }
      assert.deepEqual(files(), before);
      assert.deepEqual(stored().sort(), [full.id, short.id, waiting.id].sort());
      store.decideFeedback(stateDir, waiting.id, "reject", store.feedbackDigest(waiting));
      // A file where the folder belongs: nothing can be written into it.
      fs.renameSync(folder, `${folder}-aside`);
      fs.writeFileSync(folder, "in the way");
      try {
        const res = await send({ kind: "idea", happened: "x" });
        assert.deepEqual([res.status, res.body.error.includes(root)], [500, false]);
        assert.deepEqual((await found()).unread, [{ source: "feedback", reason: "the folder can't be read" }]);
      } finally {
        fs.rmSync(folder);
        fs.renameSync(`${folder}-aside`, folder);
      }
    });

    await check("an agent's report waits, is kept or rejected as it was shown, and the owner's can't be rejected", async () => {
      const first = agent("An agent saw this"), second = agent("And this");
      const waiting = (await found("?who=agent&status=waiting")).reports;
      assert.deepEqual(waiting.map((r) => r.id).sort(), [first.id, second.id].sort());
      const shown = waiting.find((r) => r.id === first.id).digest;
      assert.deepEqual([(await decide(first.id, { action: "keep" })).status, (await decide(first.id, { action: "delete", expected: shown })).status], [400, 400]);
      const stale = await decide(first.id, { action: "keep", expected: "0".repeat(64) });
      assert.deepEqual([stale.status, stale.body.reason], [409, "changed"]);
      const kept = await decide(first.id, { action: "keep", expected: shown });
      assert.deepEqual([kept.status, kept.body.state, typeof kept.body.keptAt], [200, "kept", "string"]);
      const again = await decide(first.id, { action: "reject", expected: shown });
      assert.deepEqual([again.status, again.body.reason, again.body.at], [409, "decided", kept.body.keptAt]);
      const other = waiting.find((r) => r.id === second.id).digest;
      assert.deepEqual((await decide(second.id, { action: "reject", expected: other })).body, { id: second.id, deleted: true });
      assert.ok(!stored().includes(second.id));
      const gone = await decide(second.id, { action: "reject", expected: other });
      assert.deepEqual([gone.status, gone.body.reason], [409, "changed"]);
      const mine = await decide(short.id, { action: "reject", expected: short.digest });
      assert.equal(mine.status, 400);
      assert.ok(stored().includes(short.id));
    });

    await check("a damaged report is named and the others stay; what a stopped write left is removed", async () => {
      const bad = "F-aaaaaaaaaaaa", left = join(folder, ".tmp-F-bbbbbbbbbbbb");
      fs.mkdirSync(join(folder, bad), { recursive: true });
      fs.writeFileSync(join(folder, bad, "report.json"), '{"details": "made-up-secret', "utf8");
      fs.mkdirSync(left);
      const res = await found();
      assert.equal(res.all, 3);
      assert.deepEqual(res.unread.map((u) => [u.source, u.reason]), [[`feedback/${bad}`, "it is damaged or from a newer Dodd"]]);
      const direct = await one.GET(new Request(base), at(bad));
      assert.deepEqual([direct.status, (await direct.text()).includes("made-up-secret")], [500, false]);
      assert.equal((await send({ kind: "idea", happened: "after" })).status, 201);
      assert.ok(!fs.existsSync(left));
    });

    const report = (id: string) => join(folder, id, "report.json");
    const clear = () => fs.rmSync(folder, { recursive: true, force: true });

    await check("an address that could lead to another site is refused, and the resolved one is kept", async () => {
      for (const record of ["/..//example.com", "/.//example.com", "/%2e%2e//example.com", "/a/..//example.com", "/api/tasks", "/x/../api/tasks", "/tasks\u200b", "/tasks\u202e", "/tasks list"]) {
        const res = await send({ kind: "idea", happened: "x", record });
        assert.equal(res.status, 400, `${JSON.stringify(record)}: ${res.body.record}`);
      }
      const res = await send({ kind: "idea", happened: "x", record: "/projects/../tasks?task=AA-1&q=é#notes" });
      assert.equal(res.body.record, "/tasks?task=AA-1&q=%C3%A9#notes");
    });

    await check("a report needs something to see; its title and page name carry nothing hidden", async () => {
      for (const happened of ["\u200b\u200b", " \n\u3164\n\u2800 ", "\u202e\u200d"]) {
        assert.equal((await send({ kind: "idea", happened })).status, 400, JSON.stringify(happened));
      }
      const happened = "\u200b\n\u202e \nThe\u202e list\tis empty\r\nSecond line";
      const res = await send({ kind: "idea", happened, page: "Ta\u202esks\nand\u200b more" });
      assert.deepEqual([res.body.happened, res.body.title, res.body.page], [happened, "The list is empty", "Tasks and more"]);
      assert.equal((await send({ kind: "idea", happened: "x", page: "\u200b\u3164" })).body.page, null);
    });

    await check("what a stopped write left of a report is removed when it is decided, and after an hour by the list", async () => {
      clear();
      const waiting = agent("Half written once");
      const copy = (name: string, hours: number) => {
        const file = join(folder, waiting.id, name);
        fs.writeFileSync(file, "made-up-secret-copy");
        fs.utimesSync(file, new Date(Date.now() - hours * 3600_000), new Date(Date.now() - hours * 3600_000));
        return file;
      };
      const old = copy("report.json.1.1.tmp", 2), fresh = copy("report.json.2.2.tmp", 0);
      const aside = join(folder, ".tmp-F-cccccccccccc");
      fs.mkdirSync(aside);
      fs.utimesSync(aside, new Date(Date.now() - 7200_000), new Date(Date.now() - 7200_000));
      assert.equal((await found()).all, 1);
      assert.deepEqual([fs.existsSync(old), fs.existsSync(fresh), fs.existsSync(aside)], [false, true, false]);
      // A decision removes it, also one that is refused.
      assert.equal((await decide(waiting.id, { action: "keep", expected: "0".repeat(64) })).status, 409);
      assert.equal(fs.existsSync(fresh), false);
    });

    await check("a folder that can't be deleted neither denies a rejection nor stops later saves", async () => {
      clear();
      const waiting = agent("Held open");
      const real = fs.rmSync;
      fs.rmSync = ((target: fs.PathLike, options?: fs.RmOptions) => {
        if (String(target).includes(".tmp-")) throw Object.assign(new Error("EBUSY: resource busy"), { code: "EBUSY" });
        real(target, options);
      }) as typeof fs.rmSync;
      syncBuiltinESMExports();
      try {
        const res = await decide(waiting.id, { action: "reject", expected: store.feedbackDigest(waiting) });
        assert.deepEqual([res.status, res.body], [200, { id: waiting.id, deleted: true }]);
        assert.equal((await found()).all, 0);
        assert.equal((await send({ kind: "idea", happened: "Saved all the same" })).status, 201);
      } finally {
        fs.rmSync = real;
        syncBuiltinESMExports();
      }
      assert.equal(stored().filter((n) => n.startsWith(".tmp-")).length, 1);
      assert.equal((await send({ kind: "idea", happened: "Cleaned now" })).status, 201);
      assert.equal(stored().filter((n) => n.startsWith(".tmp-")).length, 0);
    });

    await check("Keep keeps fields it doesn't know, also inside by and image", async () => {
      clear();
      const waiting = agent("From a later Dodd");
      const raw = JSON.parse(fs.readFileSync(report(waiting.id), "utf8"));
      Object.assign(raw, { extra: 1, by: { ...raw.by, model: "m" }, image: { type: "image/png", bytes: 1, width: 2 } });
      fs.writeFileSync(report(waiting.id), JSON.stringify(raw));
      const shown = (await found()).reports[0];
      assert.equal((await decide(waiting.id, { action: "keep", expected: shown.digest })).status, 200);
      const kept = JSON.parse(fs.readFileSync(report(waiting.id), "utf8"));
      assert.deepEqual([kept.extra, kept.by.model, kept.image.width, kept.state], [1, "m", 2, "kept"]);
    });

    await check("a report that can't be read is named and can be rejected as it is, an empty folder too", async () => {
      clear();
      const newer = "F-111111111111", damaged = "F-222222222222", empty = "F-333333333333";
      for (const id of [newer, damaged, empty]) fs.mkdirSync(join(folder, id), { recursive: true });
      fs.writeFileSync(report(newer), JSON.stringify({ schema: 2, id: newer }));
      fs.writeFileSync(report(damaged), "{");
      const { unread } = await found();
      const of = (id: string) => unread.find((u) => u.id === id);
      assert.deepEqual([of(newer).reason, of(damaged).reason, of(empty).reason], ["it was made by a newer Dodd", "it is damaged or from a newer Dodd", "it is damaged or from a newer Dodd"]);
      assert.equal(of(newer).digest, createHash("sha256").update(fs.readFileSync(report(newer))).digest("hex"));
      assert.equal((await one.GET(new Request(base), at(empty))).status, 500);
      assert.equal((await decide(damaged, { action: "keep", expected: of(damaged).digest })).status, 400);
      const shownBefore = of(damaged).digest;
      fs.writeFileSync(report(damaged), "{{");
      const stale = await decide(damaged, { action: "reject", expected: shownBefore });
      assert.deepEqual([stale.status, stale.body.reason], [409, "changed"]);
      for (const id of [newer, damaged, empty]) {
        const digest = (await found()).unread.find((u) => u.id === id).digest;
        const res = await decide(id, { action: "reject", expected: digest });
        assert.deepEqual([res.status, res.body], [200, { id, deleted: true, note: "Its text couldn't be shown." }]);
      }
      assert.deepEqual([stored(), (await found()).unread], [[], []]);
    });

    await check("a whole report that can't be read for a moment gets no digest and is never deleted", async () => {
      clear();
      const picture = { type: "image/png" as const, data: png };
      const waiting = store.addFeedback(stateDir, store.parseNewFeedback({ kind: "missing", happened: "Held for a moment" }), { who: "agent", label: "claude", session: null }, picture);
      const real = { lstatSync: fs.lstatSync, existsSync: fs.existsSync, readFileSync: fs.readFileSync };
      const whole = real.readFileSync(report(waiting.id));
      const inReport = (p: unknown) => String(p).endsWith(join(waiting.id, "report.json"));
      const failing = (code: string) => Object.assign(new Error(`${code}: stand-in`), { code });
      /** Access refused: existsSync then says "not there", as the real one does. */
      const refused = (matches: (p: unknown) => boolean) => () => {
        fs.lstatSync = ((p: fs.PathLike, ...rest: []) => { if (matches(p)) throw failing("EACCES"); return real.lstatSync(p, ...rest); }) as typeof fs.lstatSync;
        fs.existsSync = (p) => !matches(p) && real.existsSync(p);
      };
      /** Only the first read of an operation fails, as when another program holds the file for a moment. */
      let reads = 0;
      const once = (code: string) => () => {
        reads = 0;
        fs.readFileSync = ((p: fs.PathOrFileDescriptor, ...rest: []) => { if (inReport(p) && reads++ % 2 === 0) throw failing(code); return real.readFileSync(p, ...rest); }) as typeof fs.readFileSync;
      };
      const under = async <T>(fault: () => void, run: () => Promise<T>) => {
        fault();
        syncBuiltinESMExports();
        try {
          return await run();
        } finally {
          Object.assign(fs, real);
          syncBuiltinESMExports();
        }
      };
      const faults = {
        "a report in a folder without access": refused(inReport),
        "a store folder that can't be entered": refused((p) => String(p).includes(waiting.id)),
        "EACCES from the read": once("EACCES"),
        "EBUSY from the read": once("EBUSY"),
      };
      for (const [name, fault] of Object.entries(faults)) {
        const listed = await under(fault, () => found());
        assert.deepEqual([listed.all, listed.unread], [0, [{ source: `feedback/${waiting.id}`, reason: "it can't be read", id: waiting.id }]], name);
        assert.equal((await under(fault, () => one.GET(new Request(base), at(waiting.id)))).status, 500, name);
        for (const expected of [createHash("sha256").update(whole).digest("hex"), createHash("sha256").update("").digest("hex")]) {
          const res = await under(fault, () => decide(waiting.id, { action: "reject", expected }));
          assert.equal(res.status, 500, name);
          assert.match(res.body.error, /Nothing was done/, name);
        }
        assert.deepEqual(fs.readdirSync(join(folder, waiting.id)).sort(), ["image.png", "report.json"], name);
      }
      assert.deepEqual(store.getFeedback(stateDir, waiting.id), waiting);
      assert.deepEqual((await found()).reports.map((r) => r.id), [waiting.id]);
    });

    console.log(`[feedback selftest] ${passed} passed`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
