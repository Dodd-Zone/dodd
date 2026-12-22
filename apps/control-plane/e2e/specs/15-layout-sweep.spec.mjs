// Case 15, layout.sweep: every route at 390, 768, 1024 and 1440 (the viewports run side by side).
// On each: nothing is clipped, and after scrolling to the end nothing near the bottom is covered by a
// bar, sheet or the tab bar. A route that is clipped today is a known failure for the viewports it
// breaks at (the rest of the sweep stays required); every other failure is collected and reported at
// once, so one run shows them all.
import assert from "node:assert/strict";
import { expectNotClipped, expectReachable } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

const ROUTES = [
  "/", "/tasks", "/tasks?view=week", "/tasks?view=board", "/tasks?view=list", "/tasks/settings", "/inbox", "/review", "/review/activation", "/missions",
  "/roadmaps", "/roadmaps/2026-q4-atlas-recovery", "/library", "/library/lessons", "/library/proposals", "/projects", "/projects/ATLAS", "/projects/ATLAS?tab=settings",
  "/inbound", "/sessions", "/system", "/system?tab=versions", "/system?tab=versions&pack=fx-notes-pack", "/does-not-exist",
];
// Today's answer options are case 5 (B04) and a System job row's run dots are case 7 (B25): the sweep leaves them to those.
const IGNORE = { "/": ".td-pi-acts", "/system": ".runs" };
// Clipping that exists today: bug id, route, the viewports where it shows.
const KNOWN_CLIPS = [
  { id: "B05", route: "/system?tab=versions&pack=fx-notes-pack", on: ["phone", "tablet", "laptop"], title: "the checkout folder is clipped" },
  { id: "B23", route: "/", on: ["tablet"], title: "task titles are squeezed to a few words in the Today rows" },
];

flow("layout.sweep", { kinds: ["phone", "tablet", "laptop", "desktop"], parallel: true, timeout: 300_000 }, async ({ page, kind, go, bug }) => {
  const failures = [];
  for (const route of ROUTES) {
    const res = await go(route);
    if (res.status() >= 500) failures.push(`${route}: answers ${res.status()}`);
    const known = KNOWN_CLIPS.find((k) => k.route === route);
    const ignore = IGNORE[route] ?? "";
    if (known && known.on.includes(kind)) await bug(known.id, `${route}: ${known.title}`, () => expectNotClipped(page, { ignore }), { on: known.on, reason: known.reason ?? /clipped: / });
    else await expectNotClipped(page, { ignore }).catch((e) => failures.push(`${route}: ${e.message}`));
    await expectReachable(page).catch((e) => failures.push(`${route}: ${e.message}`));
  }
  assert.deepEqual(failures, [], `${failures.length} route(s) fail:\n  ${failures.join("\n  ")}`);
});
