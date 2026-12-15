// Write the built-in content model as YAML (a starting point for a workspace
// content.yaml).
//
//   node --conditions=react-server --import tsx scripts/dump-content-model.ts > content.yaml

import yaml from "js-yaml";
import { DEFAULT_CONTENT_MODEL } from "../lib/content-model-defaults";

const header = `# Content model for this workspace: how files under content/ become Library
# items, what each kind is called, how the capture dialog creates them, the
# mission statuses, and the Stale watch thresholds. This file replaces the
# built-in defaults (apps/control-plane/lib/content-model-defaults.ts) as a whole.
# If it is invalid the dashboard falls back to the defaults and shows the error.
#
# classify: ordered rules, first match wins. Pattern segments: literal, * (one
#   segment), {name} (one segment, captured as a field), ** (any number).
#   A rule either emits a kind or skips (skip: true). Paths are logical:
#   ops-runs/..., missions/..., modules/<module>/jobs/<job>/..., packs/<pack>/modules/...
# Check a change against the built-in behavior with
#   apps/control-plane/scripts/content-model-parity.ts

`;

process.stdout.write(header + yaml.dump(DEFAULT_CONTENT_MODEL, { lineWidth: -1, noRefs: true }));
