// A module written for the old TeamCity support still loads: the retired reader,
// renderer and tile are reported as removed (one error line), and the module's
// other sources and tiles are kept.

import assert from "node:assert/strict";

import { resolveInboundSources } from "../lib/inbound-registry";
import { resolveOverviewTiles } from "../lib/overview-registry";

const sources = resolveInboundSources([
  { module: "old", decl: { id: "tc", label: "TC", reader: "teamcity-builds", cache: "ci/teamcity.json", renderer: "ci-tree" } },
  { module: "old", decl: { id: "tc2", label: "TC2", reader: "rows-file", cache: "ci/other.json", renderer: "ci-tree" } },
  { module: "old", decl: { id: "gh", label: "GH", reader: "gh-search", renderer: "github" } },
]);
assert.deepEqual(sources.sources.map((s) => s.id), ["gh"], "the other source is kept");
assert.equal(sources.problems.length, 2);
assert.match(sources.problems[0].message, /reader 'teamcity-builds' was removed/);
assert.match(sources.problems[1].message, /renderer 'ci-tree' was removed/);

const tiles = resolveOverviewTiles(
  [
    { module: "old", decl: { id: "ci", tile: "ci-health", title: "CI", cache: "ci/teamcity.json" } },
    { module: "old", decl: { id: "t", tile: "tickets", title: "Tickets", source: "gh" } },
  ],
  ["gh"],
);
assert.deepEqual(tiles.tiles.map((t) => t.key), ["old:t"], "the other tile is kept");
assert.equal(tiles.problems.length, 1);
assert.match(tiles.problems[0].message, /tile 'ci-health' was removed/);

const unknown = resolveOverviewTiles([{ module: "old", decl: { id: "x", tile: "nope", title: "X" } }], []);
assert.match(unknown.problems[0].message, /unknown tile 'nope'/, "a never-shipped name still says unknown");

console.log("registry removed names: ok");
